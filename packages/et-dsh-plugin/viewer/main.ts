/** 初始化开源 CAD 界面,将 DSH 附件引用交给 CAD 文档管理器。 */
import '../../cad-simple-viewer/src/i18n/index.ts'
import './locale.ts'
import './viewer.css'

import { i18n } from '@mlightcad/cad-editor/locale'
import type { AcApDocument } from '@mlightcad/cad-simple-viewer'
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
import type {
  ContextRequest,
  FrameRequest,
  OpenDrawingRequest
} from '../frame-requests.js'
import {
  MAX_OBJECT_IDS,
  selectedBounds,
  selectedObjectIds,
  selectedPoint
} from './context.ts'
import { CadPickConfirmation } from './pick.ts'

const origin = window.location.origin
const sessionId = new URLSearchParams(window.location.search).get('session')
const mode = AcEdOpenMode.Review
const reply = (message: unknown) => window.parent.postMessage(message, origin)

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

/** 交给侧栏的当前文档上下文。 */
interface CadContext {
  attachmentId?: string
  paperSpace?: boolean
  bboxWcs?: number[]
  pointWcs?: number[]
  objectIds?: string[]
  tooMany?: boolean
}

/** 核对消息字段，避免把不完整的请求送进 CAD 命令。 */
function isFrameRequest(value: unknown): value is FrameRequest {
  if (
    !value ||
    typeof value !== 'object' ||
    !('type' in value) ||
    !('requestId' in value) ||
    typeof value.requestId !== 'number' ||
    !('attachmentId' in value) ||
    typeof value.attachmentId !== 'string'
  )
    return false
  if (value.type === 'cad.context-request')
    return (
      'revision' in value &&
      typeof value.revision === 'number' &&
      'kind' in value &&
      typeof value.kind === 'string'
    )
  return (
    value.type === 'cad.open' &&
    'name' in value &&
    typeof value.name === 'string' &&
    /\.(dwg|dxf)$/i.test(value.name) &&
    (!('bytes' in value) ||
      value.bytes === undefined ||
      value.bytes instanceof ArrayBuffer)
  )
}

let pending: OpenDrawingRequest | undefined
let opening = false
let download: AbortController | undefined
const documents = new Map<string, AcApDocument>()
const attachmentIds = new WeakMap<AcApDocument, string>()
let revision = 0

function readContext(manager: AcApDocManager): CadContext {
  const document = manager.curDocument
  const attachmentId = attachmentIds.get(document)
  const view = manager.curView
  if (!attachmentId || opening) return {}
  const layoutId = view.activeLayoutBtrId
  if (!layoutId || layoutId !== view.modelSpaceBtrId) {
    return { attachmentId, paperSpace: true }
  }
  const store = getMarkupStore()
  const record = store.get(store.selectedId as string)
  const bboxWcs = selectedBounds(record, layoutId)
  const pointWcs = selectedPoint(record, layoutId)
  const ids = view.selectionSet.ids as string[]
  const tooMany = ids.length > MAX_OBJECT_IDS
  const objectIds = tooMany
    ? []
    : selectedObjectIds(ids, document.database.tables.blockTable, layoutId)
  return { attachmentId, bboxWcs, pointWcs, objectIds, tooMany }
}

function publishContext() {
  const { attachmentId, paperSpace, bboxWcs, pointWcs, objectIds, tooMany } =
    readContext(AcApDocManager.instance)
  confirmation?.sync()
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
function observeContext(manager: AcApDocManager) {
  let unbind: (() => void) | undefined
  function bind() {
    unbind?.()
    confirmation?.destroy()
    confirmation = createPickConfirmation(manager)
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
    confirmation?.hide()
  })
  acdbHostApplicationServices().layoutManager.events.layoutSwitched.addEventListener(
    publishContext
  )
  bind()
}

/** 确认浮条绑定当前视图的画布,文档激活时随视图更换。 */
let confirmation: CadPickConfirmation | undefined
function createPickConfirmation(manager: AcApDocManager) {
  return new CadPickConfirmation(manager.curView, {
    onConfirm: kind => reply({ type: 'cad.pick-confirm', kind }),
    available: () =>
      Boolean(sessionId && !opening && attachmentIds.has(manager.curDocument))
  })
}

/** 在收到明确请求后按当前文档重新取值,避免用侧栏缓存的选集写草稿。 */
function sendSnapshot(manager: AcApDocManager, request: ContextRequest) {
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
    confirmation?.clearSelection()
}

/**
 * 顺序打开图纸。切换附件时取消旧下载,已经开始的 CAD 解析则等它结束,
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
              `../attachment/${encodeURIComponent(sessionId!)}/${encodeURIComponent(attachmentId)}`,
              { signal: download.signal }
            )
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            bytes = await response.arrayBuffer()
            download = undefined
          }
          if (pending) continue
          // 附件 URL 末段是 ID,格式识别需要原始文件名。
          const options = await manager.resolveOpenDocumentDefaults()
          if (!(await manager.openDocument(name, bytes, options))) {
            throw new Error('CAD document could not be opened')
          }
          documents.set(attachmentId, manager.curDocument)
          attachmentIds.set(manager.curDocument, attachmentId)
        }
        reply({ type: 'cad.opened', requestId })
      } catch (error) {
        if ((error as Error).name !== 'AbortError') {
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
    const message: unknown = event.data
    if (!sessionId || !isFrameRequest(message)) return
    if (message.type === 'cad.context-request') {
      sendSnapshot(manager, message)
      return
    }
    pending = message
    download?.abort()
    void openPending()
  })
  reply({ type: 'cad.ready' })
  observeContext(manager)
}

createApp({
  render: () =>
    h(MlCadViewer, {
      // 使用绝对同源地址，让文字渲染 Worker 也能定位到插件路由。
      baseUrl: new URL('./cad-data/', window.location.href).href,
      mode,
      useMainThreadDraw: false,
      onCreate
    })
})
  .use(ElementPlus)
  .use(i18n)
  .mount('#app')
