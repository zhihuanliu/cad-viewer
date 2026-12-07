/** 初始化开源 CAD 界面，将 DSH 附件引用交给 CAD 文档管理器。 */
import '../../cad-simple-viewer/src/i18n/index.ts'
import './locale.js'
import './viewer.css'

import { i18n } from '@mlightcad/cad-editor/locale'
import {
  AcApDocManager,
  AcApSettingManager,
  AcEdOpenMode,
  getMarkupStore
} from '@mlightcad/cad-simple-viewer'
import {
  AcDbDatabaseConverterManager,
  AcDbFileType,
  acdbHostApplicationServices
} from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'
import ElementPlus from 'element-plus'
import { createApp, h } from 'vue'

import MlCadViewer from '../../cad-editor/src/component/MlCadViewer.vue'
import {
  MAX_OBJECT_IDS,
  selectedBounds,
  selectedObjectIds,
  selectedPoint
} from './context.js'
import { CadPickConfirmation } from './pick.js'

const origin = window.location.origin
const sessionId = new URLSearchParams(window.location.search).get('session')
const mode = AcEdOpenMode.Review
const reply = message => window.parent.postMessage(message, origin)

AcApSettingManager.configure({ storageKey: 'mlightcad.settings.et-dsh' })
AcDbDatabaseConverterManager.instance.register(
  AcDbFileType.DWG,
  new AcDbLibreDwgConverter({
    convertByEntityType: false,
    useWorker: true,
    parserWorkerUrl: new URL(
      './assets/libredwg-parser-worker.js',
      location.href
    ).href
  })
)

let pending
let opening = false
let download
const documents = new Map()
const attachmentIds = new WeakMap()
let revision = 0

function readContext(manager) {
  const document = manager.curDocument
  const attachmentId = attachmentIds.get(document)
  const view = manager.curView
  if (!attachmentId || opening) return {}
  const layoutId = view.activeLayoutBtrId
  if (!layoutId || layoutId !== view.modelSpaceBtrId) {
    return { attachmentId, paperSpace: true }
  }
  const store = getMarkupStore()
  const record = store.get(store.selectedId)
  const bboxWcs = selectedBounds(record, layoutId)
  const pointWcs = selectedPoint(record, layoutId)
  const ids = view.selectionSet.ids
  const tooMany = ids.length > MAX_OBJECT_IDS
  const objectIds = tooMany
    ? []
    : selectedObjectIds(ids, document.database.tables.blockTable, layoutId)
  return { attachmentId, bboxWcs, pointWcs, objectIds, tooMany }
}

function publishContext() {
  const { attachmentId, paperSpace, bboxWcs, pointWcs, objectIds, tooMany } =
    readContext(AcApDocManager.instance)
  reply({
    type: 'cad.context-state',
    revision: ++revision,
    attachmentId,
    paperSpace,
    hasBounds: Boolean(bboxWcs),
    hasPoint: Boolean(pointWcs),
    entityCount: objectIds?.length ?? 0,
    tooMany
  })
}

/** 视图、图层空间或选择发生变化时更新侧栏中的可添加状态。 */
function observeContext(manager) {
  let unbind
  function bind() {
    unbind?.()
    const events = manager.curView.selectionSet.events
    events.selectionAdded.addEventListener(publishContext)
    events.selectionRemoved.addEventListener(publishContext)
    const unsubscribe = getMarkupStore().subscribe(publishContext)
    unbind = () => {
      unsubscribe()
      events.selectionAdded.removeEventListener(publishContext)
      events.selectionRemoved.removeEventListener(publishContext)
    }
    publishContext()
  }
  manager.events.documentActivated.addEventListener(bind)
  manager.events.documentToBeDestroyed.addEventListener(({ doc }) => {
    const attachmentId = attachmentIds.get(doc)
    if (attachmentId) documents.delete(attachmentId)
    attachmentIds.delete(doc)
    publishContext()
    confirmation?.setArmed(false)
  })
  acdbHostApplicationServices().layoutManager.events.layoutSwitched.addEventListener(
    publishContext
  )
  bind()
}

/** 画布内“选取 → 确认 → 加入聊天”交互的浮层，惰性创建一次。 */
let confirmation
function createPickConfirmation(manager) {
  if (confirmation) return
  confirmation = new CadPickConfirmation(manager.curView, {
    onConfirm: kind => reply({ type: 'cad.pick-confirm', kind }),
    onCancel: () => reply({ type: 'cad.pick-cancel' })
  })
}

/** 在收到明确请求后按当前文档重新取值，避免用侧栏缓存的选集写草稿。 */
function sendSnapshot(manager, request) {
  const { requestId, kind } = request
  const { attachmentId, bboxWcs, pointWcs, objectIds } = readContext(manager)
  const selection =
    kind === 'rectangle'
      ? bboxWcs && { bboxWcs }
      : kind === 'point'
        ? pointWcs && { pointWcs }
        : kind === 'entities' && objectIds?.length && { objectIds }
  const snapshot =
    request.revision === revision &&
    request.attachmentId === attachmentId &&
    !manager.commandManager.activeCommand &&
    selection
  reply(
    snapshot
      ? {
          type: 'cad.context-snapshot',
          requestId,
          revision,
          attachmentId,
          ...selection
        }
      : { type: 'cad.context-stale', requestId }
  )
  if (snapshot && confirmation?.pendingKind === kind)
    confirmation.clearSelection()
}

/**
 * 顺序打开图纸。切换附件时取消旧下载，已经开始的 CAD 解析则等它结束，
 * 因为同一个文档管理器在解析期间会切换当前视图。
 */
async function openPending() {
  if (opening) return
  opening = true
  publishContext()
  const manager = AcApDocManager.instance
  try {
    while (pending) {
      const { attachmentId, name, requestId, bytes: suppliedBytes } = pending
      pending = undefined
      const doc = documents.get(attachmentId)
      try {
        if (!doc || !(await manager.activateDocument(doc))) {
          let bytes = suppliedBytes
          if (!bytes) {
            download = new AbortController()
            const response = await fetch(
              `/et-dsh/attachment/${encodeURIComponent(sessionId)}/${encodeURIComponent(attachmentId)}`,
              { signal: download.signal }
            )
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            bytes = await response.arrayBuffer()
            download = undefined
          }
          if (pending) continue
          // 附件 URL 末段是 ID，格式识别需要原始文件名。
          const options = await manager.resolveOpenDocumentDefaults()
          if (!(await manager.openDocument(name, bytes, options))) {
            throw new Error('CAD document could not be opened')
          }
          documents.set(attachmentId, manager.curDocument)
          attachmentIds.set(manager.curDocument, attachmentId)
        }
        reply({ type: 'cad.opened', requestId })
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.error('[et-dsh]', error)
          reply({ type: 'cad.open-failed', requestId })
        }
      } finally {
        download = undefined
      }
    }
  } finally {
    opening = false
    publishContext()
  }
}

function onCreate() {
  const manager = AcApDocManager.instance
  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== window.parent) return
    const message = event.data
    if (sessionId && message?.type === 'cad.context-request') {
      sendSnapshot(manager, message)
      return
    }
    if (sessionId && message?.type === 'cad.pick-arm') {
      createPickConfirmation(manager)
      confirmation.setArmed(Boolean(message.armed))
      return
    }
    if (
      !sessionId ||
      message?.type !== 'cad.open' ||
      typeof message.attachmentId !== 'string' ||
      typeof message.name !== 'string' ||
      (message.bytes !== undefined &&
        !(message.bytes instanceof ArrayBuffer)) ||
      !/\.(dwg|dxf)$/i.test(message.name)
    )
      return
    pending = message
    download?.abort()
    void openPending()
  })
  reply({ type: 'cad.ready' })
  observeContext(manager)
  createPickConfirmation(manager)
}

createApp({
  render: () =>
    h(MlCadViewer, {
      baseUrl: 'https://cdn.jsdelivr.net/gh/mlightcad/cad-data@main/',
      mode,
      useMainThreadDraw: false,
      onCreate
    })
})
  .use(ElementPlus)
  .use(i18n)
  .mount('#app')
