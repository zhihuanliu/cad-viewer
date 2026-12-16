/** 初始化开源 CAD 界面,将 DSH 附件引用交给 CAD 文档管理器。 */
import '../../cad-simple-viewer/src/i18n/index.ts'
import './locale.ts'
import './viewer.css'
import 'element-plus/theme-chalk/dark/css-vars.css'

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
  acdbHostApplicationServices,
  AcGeBox2d,
  AcGePoint2d
} from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'
import ElementPlus from 'element-plus'
import { createApp, h, ref, shallowRef } from 'vue'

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
import DocumentBar from './DocumentBar.vue'
import { canEditDrawing, defaultLayer } from './manual.ts'
import { ManualEditor } from './manual.ts'
import { manualText as layerText } from './manual-labels.ts'
import { CadPickConfirmation } from './pick.ts'
import { CadPreviewSession, toBase64 } from './preview.ts'
import { referenceBounds } from './task.ts'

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
    typeof value.requestId !== 'number'
  )
    return false
  const data = value as Record<string, unknown>
  const strings = (v: unknown) =>
    Array.isArray(v) && v.every(id => typeof id === 'string')
  const groups =
    Array.isArray(data.changes) &&
    data.changes.every(
      g => g && typeof g.groupId === 'string' && Array.isArray(g.ops)
    )
  switch (value.type) {
    case 'cad.task-state':
      return (
        data.taskId === null ||
        (typeof data.taskId === 'string' &&
          typeof data.attachmentId === 'string' &&
          typeof data.drawingId === 'string' &&
          Number.isInteger(data.baselineVersion))
      )
    case 'cad.locate-ref':
      return (
        typeof data.attachmentId === 'string' &&
        !!data.selection &&
        typeof data.selection === 'object'
      )
    case 'cad.preview-open':
      return (
        groups &&
        (data.acceptedGroupIds === undefined ||
          strings(data.acceptedGroupIds)) &&
        typeof data.drawingId === 'string' &&
        Number.isInteger(data.baselineVersion) &&
        typeof data.fileName === 'string' &&
        typeof data.candidateId === 'string'
      )
    case 'cad.preview-close':
      return true
    case 'cad.preview-apply':
      return groups && strings(data.acceptedGroupIds)
    case 'cad.preview-export':
      return (
        typeof data.taskId === 'string' &&
        typeof data.candidateId === 'string' &&
        typeof data.fileName === 'string' &&
        typeof data.summary === 'string' &&
        strings(data.acceptedChangeIds)
      )
  }
  if (!('attachmentId' in value) || typeof value.attachmentId !== 'string')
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
const documentBar = shallowRef<{ manageLayers(): void }>()
const controller = shallowRef<ManualEditor>()
const theme = ref<'dark' | 'light'>('dark')
let manual: ManualEditor | undefined
let download: AbortController | undefined
const documents = new Map<string, AcApDocument>()
const attachmentIds = new WeakMap<AcApDocument, string>()
let revision = 0
// 当前绑定改图任务时的目标文档身份与底稿版本（由侧栏同步）。
let taskBinding: Extract<
  FrameRequest,
  { taskId: string; attachmentId: string }
> | null = null
// 结构化改图预览的工作副本会话（隔离文档，不覆盖活动文档）。
let previewSession: CadPreviewSession | null = null

/** 当前文档是否就是任务绑定的目标图纸。 */
function taskIsBound() {
  const document = AcApDocManager.instance.curDocument
  return (
    !!taskBinding?.taskId &&
    Boolean(document) &&
    attachmentIds.get(document) === taskBinding.attachmentId
  )
}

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
    if (attachmentId && documents.get(attachmentId) === doc)
      documents.delete(attachmentId)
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
    onPurpose: (purpose, kind) =>
      reply({ type: 'cad.pick-purpose', purpose, kind }),
    taskActive: taskIsBound,
    available: () =>
      Boolean(sessionId && !opening && attachmentIds.has(manager.curDocument))
  })
}

/** 定位任务引用：把选区缩放到画布中央并选中相关图元。 */
function locateReference(
  manager: AcApDocManager,
  message: Extract<FrameRequest, { type: 'cad.locate-ref' }>
) {
  const { requestId, attachmentId, selection } = message
  const document = manager.curDocument
  if (attachmentIds.get(document) !== attachmentId) {
    reply({ type: 'cad.ref-located', requestId, ok: false, reason: 'drawing' })
    return
  }
  const view = manager.curView
  const layoutId = view.activeLayoutBtrId
  if (!layoutId || layoutId !== view.modelSpaceBtrId) {
    reply({ type: 'cad.ref-located', requestId, ok: false, reason: 'paper' })
    return
  }
  const blockTable = document.database.tables.blockTable
  const box = referenceBounds(selection, blockTable)
  if (!box) {
    reply({ type: 'cad.ref-located', requestId, ok: false, reason: 'bounds' })
    return
  }
  if (Array.isArray(selection?.objectIds) && selection.objectIds.length) {
    const ids = selection.objectIds.filter(
      id => blockTable.getEntityById(id)?.ownerId === layoutId
    )
    if (ids.length) {
      view.selectionSet.clear()
      view.selectionSet.add(ids)
    }
  }
  view.zoomTo(
    new AcGeBox2d(
      new AcGePoint2d(box.min.x, box.min.y),
      new AcGePoint2d(box.max.x, box.max.y)
    ),
    1.15
  )
  publishContext()
  reply({ type: 'cad.ref-located', requestId, ok: true })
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
      const {
        attachmentId,
        name,
        requestId,
        bytes: suppliedBytes,
        manualEditing,
        path
      } = pending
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
          const fingerprint =
            manualEditing && path && crypto.subtle
              ? crypto.subtle
                  .digest('SHA-256', bytes)
                  .then(hash =>
                    Array.from(new Uint8Array(hash), b =>
                      b.toString(16).padStart(2, '0')
                    ).join('')
                  )
                  .catch(() => undefined)
              : undefined
          if (
            !(await manager.openDocument(name, bytes, { ...options, mode }))
          ) {
            throw new Error('CAD document could not be opened')
          }
          if (fingerprint)
            manual?.fingerprints.set(manager.curDocument, fingerprint)
          documents.set(attachmentId, manager.curDocument)
          attachmentIds.set(manager.curDocument, attachmentId)
        }
        if (manualEditing) manual?.remember(attachmentId, name, path)
        manual?.render()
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
  if (sessionId)
    manual = new ManualEditor(
      manager,
      sessionId,
      attachmentIds,
      (doc, v, restoredFrom) => {
        const previous = attachmentIds.get(doc)
        if (previous && documents.get(previous) === doc)
          documents.delete(previous)
        // Discard restores the same document identity; it is not a new delivery.
        const restoredId = restoredFrom && attachmentIds.get(restoredFrom)
        const id = restoredId ?? 'version:' + v.drawingId + ':' + v.version
        documents.set(id, doc)
        attachmentIds.set(doc, id)
        if (restoredFrom && restoredId) {
          const fingerprint = manual?.fingerprints.get(restoredFrom)
          if (fingerprint) manual?.fingerprints.set(doc, fingerprint)
          publishContext()
          return
        }
        manual?.remember(id, v.name)
        reply({
          type: 'cad.manual-saved',
          drawingId: v.drawingId,
          name: v.name,
          version: v.version
        })
        publishContext()
      }
    )
  controller.value = manual
  manager.events.documentActivated.addEventListener(() => manual?.render())
  let mutations = Promise.resolve()
  async function handle(event: MessageEvent) {
    if (event.origin !== origin || event.source !== window.parent) return
    const message: unknown = event.data
    if (
      event.data?.type === 'cad.theme' &&
      ['light', 'dark'].includes(event.data.theme)
    ) {
      theme.value = event.data.theme
      document.documentElement.classList.toggle('dark', theme.value === 'dark')
      for (const key of [
        'bg-base',
        'label-primary',
        'label-secondary',
        'border-l2',
        'accent-primary'
      ]) {
        const value = event.data.colors?.[key]
        if (typeof value === 'string' && CSS.supports('color', value))
          document.documentElement.style.setProperty(
            '--dsw-alias-' + key,
            value
          )
      }
      return
    }
    if (!sessionId || !isFrameRequest(message)) return
    if (
      (message.type === 'cad.open' || message.type === 'cad.preview-open') &&
      manual &&
      !(await manual.leave())
    ) {
      reply({
        type:
          message.type === 'cad.open'
            ? 'cad.open-failed'
            : 'cad.preview-failed',
        requestId: message.requestId
      })
      return
    }
    if (message.type === 'cad.context-request') {
      sendSnapshot(manager, message)
      return
    }
    if (sessionId && message?.type === 'cad.task-state') {
      taskBinding = message.taskId ? message : null
      confirmation?.sync()
      if (message.requestId) {
        reply({
          type: 'cad.task-bound',
          requestId: message.requestId,
          taskId: taskBinding?.taskId ?? null
        })
      }
      return
    }
    if (sessionId && message?.type === 'cad.locate-ref') {
      locateReference(manager, message)
      return
    }
    if (sessionId && message?.type === 'cad.preview-open') {
      await (async () => {
        try {
          if (!previewSession) {
            previewSession = new CadPreviewSession({
              manager,
              documents,
              attachmentIds
            })
          }
          const attachmentId = await previewSession.open({
            drawingId: message.drawingId,
            baselineVersion: message.baselineVersion,
            fileName: message.fileName,
            candidateId: message.candidateId
          })
          // 缺省先演示完整方案：未指定已接受组时接受全部改动组。
          const acceptedGroupIds =
            message.acceptedGroupIds ??
            (message.changes ?? []).map(group => group.groupId)
          const state = await previewSession.apply(
            message.changes,
            acceptedGroupIds
          )
          reply({
            type: 'cad.preview-ready',
            requestId: message.requestId,
            attachmentId,
            state
          })
        } catch (error) {
          console.error('[et-dsh] preview open failed', error)
          reply({
            type: 'cad.preview-failed',
            requestId: message.requestId,
            reason: error instanceof Error ? error.message : 'open'
          })
        }
      })()
      return
    }
    if (sessionId && message?.type === 'cad.preview-close') {
      await (async () => {
        try {
          await previewSession?.close()
        } finally {
          reply({ type: 'cad.preview-closed', requestId: message.requestId })
        }
      })()
      return
    }
    if (
      sessionId &&
      message?.type === 'cad.preview-apply' &&
      previewSession?.active
    ) {
      const state = await previewSession.apply(
        message.changes,
        message.acceptedGroupIds
      )
      reply({
        type: 'cad.preview-applied',
        requestId: message.requestId,
        state
      })
      return
    }
    if (
      sessionId &&
      message?.type === 'cad.preview-export' &&
      previewSession?.active
    ) {
      await (async () => {
        try {
          if (
            !previewSession?.matchesSelection(
              message.candidateId,
              message.acceptedChangeIds
            )
          )
            throw new Error('Preview changed')
          const bytes = previewSession.exportBytes()
          const response = await fetch(
            `../tasks/${encodeURIComponent(message.taskId)}/adopt`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId,
                candidateId: message.candidateId,
                fileName: message.fileName,
                bytes: toBase64(bytes),
                summary: message.summary ?? '',
                acceptedChangeIds: message.acceptedChangeIds
              })
            }
          )
          const body = await response.json().catch(() => null)
          if (!response.ok) {
            throw new Error(body?.message ?? `adopt HTTP ${response.status}`)
          }
          reply({
            type: 'cad.preview-adopted',
            requestId: message.requestId,
            ...body.version
          })
        } catch (error) {
          console.error('[et-dsh] preview export failed', error)
          reply({
            type: 'cad.preview-failed',
            requestId: message.requestId,
            reason: error instanceof Error ? error.message : 'export'
          })
        }
      })()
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
    await openPending()
  }
  // 所有会改变活动文档的消息按到达顺序执行，避免预览与导出跨候选交错。
  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== window.parent) return
    const run = () => handle(event)
    mutations = mutations.then(run).catch(error => {
      console.error('[et-dsh]', error)
      reply({
        type: 'cad.preview-failed',
        requestId: event.data?.requestId,
        reason: error.message
      })
    })
  })
  reply({ type: 'cad.ready' })
  observeContext(manager)
}

createApp({
  render: () =>
    h(
      MlCadViewer,
      {
        // 使用绝对同源地址，让文字渲染 Worker 也能定位到插件路由。
        baseUrl: new URL('./cad-data/', window.location.href).href,
        mode,
        theme: theme.value,
        embeddedEditing: Boolean(controller.value?.state.draft),
        useMainThreadDraw: false,
        onCreate
      },
      {
        documentBar: () =>
          controller.value
            ? h(DocumentBar, { ref: documentBar, editor: controller.value })
            : null
      }
    )
})
  .provide('mlcad.embeddedRibbon', { canEditDrawing })
  .provide('mlcad.layerTarget', {
    get name() {
      return controller.value?.state.layer ?? ''
    },
    get automatic() {
      return layerText('auto') + ' (' + defaultLayer + ')'
    },
    get blocked() {
      return (
        !controller.value ||
        controller.value.state.busy ||
        !!controller.value.state.command
      )
    },
    choose(name: string) {
      controller.value?.choose(name)
    },
    manage() {
      documentBar.value?.manageLayers()
    }
  })
  .use(ElementPlus)
  .use(i18n)
  .mount('#app')
