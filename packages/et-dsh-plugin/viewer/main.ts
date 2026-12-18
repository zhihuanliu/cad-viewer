/** 初始化开源 CAD 界面,将 DSH 附件引用交给 CAD 文档管理器。 */
import '../../cad-simple-viewer/src/i18n/index.ts'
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
import { computed, createApp, h, ref, shallowRef, watch } from 'vue'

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
import { acapIsFrameRequest } from './frame-guard.ts'
import { acuiFollowHostLocale, acuiManualText as manualText } from './locale.ts'
import { canEditDrawing, ManualEditor } from './manual.ts'
import { CadPickConfirmation } from './pick.ts'
import { CadPreviewSession } from './preview.ts'
import { acuiInstallQuotes, acuiQuoting } from './quotes.ts'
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

let quotes: ReturnType<typeof acuiInstallQuotes> | undefined
let pending: OpenDrawingRequest | undefined
let opening = false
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
    taskBinding.snapshotId === manual?.state.snapshotId &&
    Boolean(document) &&
    attachmentIds.get(document) === taskBinding.attachmentId
  )
}

function readContext(manager: AcApDocManager): CadContext {
  const document = manager.curDocument
  const attachmentId = attachmentIds.get(document)
  const view = manager.curView
  if (
    !attachmentId ||
    opening ||
    manual?.state.reviewing ||
    previewSession?.active
  )
    return {}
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

function drawingMetadata() {
  const doc = AcApDocManager.instance.curDocument
  if (!doc) return {}
  const draft = manual?.state.draft
  const versionId = attachmentIds
    .get(doc)
    ?.match(/^version:(d-[a-f0-9]{20}):(\d+)$/)
  return {
    snapshotId: manual?.state.snapshotId,
    units: doc.database.insunits,
    currentLayer: doc.database.clayer,
    drawingId: draft?.drawingId ?? versionId?.[1],
    version: draft?.version ?? (versionId ? Number(versionId[2]) : undefined)
  }
}
function publishContext() {
  const { attachmentId, paperSpace, bboxWcs, pointWcs, objectIds, tooMany } =
    readContext(AcApDocManager.instance)
  confirmation?.sync()
  reply({
    type: 'cad.context-state',
    reviewReady:
      !!manual &&
      !manual.blocked &&
      !manual.state.command &&
      !manual.state.busy &&
      !manual.state.reviewing,
    revision: ++revision,
    attachmentId,
    paperSpace,
    ...drawingMetadata(),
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
    onTask: async kind => {
      const editor = manual
      if (!editor) return
      try {
        const selection = readContext(manager)
        const data = await editor.share()
        publishContext()
        reply({
          type: 'cad.panel',
          name: 'ai',
          ...data,
          kind,
          ...selection
        })
      } catch (err) {
        editor.state.status =
          err instanceof Error && err.message === manualText('snapshotLimit')
            ? err.message
            : manualText(editor.state.backupFailed ? 'backupFailed' : 'stale')
      }
    },
    onPurpose: (purpose, kind) =>
      reply({ type: 'cad.pick-purpose', purpose, kind }),
    taskActive: taskIsBound,
    editing: () => !!manual?.state.editing,
    available: () =>
      Boolean(
        sessionId &&
        !acuiQuoting.value &&
        !opening &&
        !previewSession?.active &&
        !manual?.state.busy &&
        !manual?.state.reviewing &&
        attachmentIds.has(manager.curDocument)
      )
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
  const a = view.screenToWorld({ x: 0, y: 0 })
  const b = view.screenToWorld({ x: 16, y: 0 })
  const span = Math.hypot(a.x - b.x, a.y - b.y)
  const box = referenceBounds(
    selection,
    blockTable,
    Number.isFinite(span) && span > 0 ? span : 1
  )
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
async function sendSnapshot(manager: AcApDocManager, request: ContextRequest) {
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
  const reference =
    snapshot && request.readOnly && manual
      ? await manual.readReference(selection).catch(() => undefined)
      : undefined
  reply(
    snapshot &&
      request.revision === revision &&
      (!request.readOnly || reference)
      ? {
          type: 'cad.context-snapshot',
          requestId,
          revision,
          attachmentId,
          ...drawingMetadata(),
          ...reference,
          ...selection
        }
      : { type: 'cad.context-stale', requestId }
  )
  if (snapshot && !manual?.state.editing && confirmation?.pendingKind === kind)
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
          const fingerprint = crypto.subtle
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
          if (fingerprint) {
            manual?.quoteSources.set(manager.curDocument, fingerprint)
            if (manualEditing && path)
              manual?.fingerprints.set(manager.curDocument, fingerprint)
          }
          documents.set(attachmentId, manager.curDocument)
          attachmentIds.set(manager.curDocument, attachmentId)
        }
        if (manualEditing) manual?.remember(attachmentId, name, path)
        manual?.render()
        reply({ type: 'cad.opened', requestId })
        if (manualEditing && manual) {
          const editor = manual
          await editor.run(() => editor.offerRecovery(attachmentId))
        }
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
      (doc, v, restoredFrom, opened) => {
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
          type: opened ? 'cad.version-opened' : 'cad.manual-saved',
          drawingId: v.drawingId,
          name: v.name,
          version: v.version
        })
        publishContext()
      }
    )
  controller.value = manual
  if (manual)
    quotes = acuiInstallQuotes(
      manager,
      manual,
      () =>
        opening || previewSession?.active || manual?.state.reviewing
          ? undefined
          : attachmentIds.get(manager.curDocument),
      reply,
      () => confirmation?.sync()
    )
  if (manual)
    watch(
      () => [
        manual?.state.snapshotId,
        manual?.state.reviewing,
        manual?.state.dirty,
        manual?.state.draft,
        manual?.blocked,
        manual?.state.command,
        manual?.state.busy
      ],
      publishContext
    )
  manager.events.documentActivated.addEventListener(({ doc }) => {
    const id = attachmentIds.get(doc)
    if (id) documents.set(id, doc)
    manual?.render()
  })
  let mutations = Promise.resolve()
  async function handle(event: MessageEvent) {
    if (event.origin !== origin || event.source !== window.parent) return
    const message: unknown = event.data
    if (event.data?.type === 'cad.quote-list') {
      if (Array.isArray(event.data.list))
        quotes?.update(event.data.list, event.data.sent === true)
      return
    }
    if (event.data?.type === 'cad.quote-hover') {
      void quotes?.hover(event.data.quote)
      return
    }
    if (
      event.data?.type === 'cad.quote-failed' ||
      event.data?.type === 'cad.quote-conflict'
    ) {
      quotes?.fail(event.data.quoteId, event.data.type === 'cad.quote-conflict')
      return
    }
    if (event.data?.type === 'cad.quote-focus') {
      const ok = await quotes?.locate(event.data.quote).catch(() => false)
      if (!ok && manual) manual.state.status = manualText('stale')
      reply({ type: 'cad.ref-located', ok })
      return
    }
    if (
      event.data?.type === 'cad.sending' &&
      manual &&
      typeof event.data.sending === 'boolean' &&
      event.data.snapshotId === manual.state.snapshotId
    ) {
      manual.state.sending = event.data.sending
      return
    }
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
    if (!sessionId || !acapIsFrameRequest(message)) return
    if (
      message.type === 'cad.open' ||
      message.type === 'cad.preview-close' ||
      message.type === 'cad.preview-open'
    )
      await closePreview()
    if (
      message.type === 'cad.open' &&
      manual?.state.draft &&
      attachmentIds.get(manager.curDocument) === message.attachmentId
    ) {
      reply({ type: 'cad.opened', requestId: message.requestId })
      publishContext()
      return
    }
    if (message.type === 'cad.open' && manual && !(await manual.leave())) {
      publishContext()
      reply({
        type: 'cad.open-cancelled',
        requestId: message.requestId
      })
      return
    }
    if (message.type === 'cad.context-request') {
      await sendSnapshot(manager, message)
      return
    }
    if (message.type === 'cad.task-state') {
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
    if (message.type === 'cad.locate-ref') {
      locateReference(manager, message)
      return
    }
    if (message.type === 'cad.preview-close') {
      reply({ type: 'cad.preview-closed', requestId: message.requestId })
      return
    }
    if (message.type === 'cad.open') {
      pending = message
      download?.abort()
      await openPending()
      return
    }
    if (
      message.type === 'cad.replace' ||
      message.type === 'cad.preview-export'
    ) {
      const editor = manual
      const draft = editor?.state.draft
      if (
        !editor ||
        editor.blocked ||
        !draft ||
        editor.state.busy ||
        editor.state.command
      )
        throw Error(manualText('edit'))
      const url = '../tasks/' + encodeURIComponent(message.taskId)
      if (
        message.type === 'cad.preview-export' &&
        !previewSession?.matchesSelection(
          message.candidateId,
          message.acceptedChangeIds
        )
      )
        throw Error(manualText('stale'))
      editor.state.confirming = true
      const reviewToken = Array.from(
        crypto.getRandomValues(new Uint8Array(32)),
        n => n.toString(16).padStart(2, '0')
      ).join('')
      let release: string | undefined = reviewToken
      try {
        const response = await fetch(url + '/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            candidateId: message.candidateId,
            reviewToken,
            acceptedChangeIds:
              message.type === 'cad.replace' ? [] : message.acceptedChangeIds
          })
        })
        if (!response.ok)
          throw Error(manualText(response.status === 409 ? 'stale' : 'failed'))
        const result = await response.json()
        release = result.token
        const matches = () =>
          editor.state.draft === draft &&
          draft.drawingId === result.drawingId &&
          draft.version === result.version &&
          editor.state.snapshotId === result.snapshotId
        if (!matches()) throw Error(manualText('stale'))
        if (message.type === 'cad.replace') {
          const file = await fetch(
            url +
              '/candidates/' +
              encodeURIComponent(message.candidateId) +
              '/file?session=' +
              encodeURIComponent(sessionId)
          )
          if (!file.ok || result.groups !== null)
            throw Error(manualText('failed'))
          const bytes = await file.arrayBuffer()
          if (!matches()) throw Error(manualText('stale'))
          editor.state.confirming = false
          await editor.replace(bytes, result.summary)
        } else {
          if (
            !previewSession?.matchesSelection(
              message.candidateId,
              message.acceptedChangeIds
            ) ||
            !previewSession.confirms(result.groups)
          )
            throw Error(manualText('stale'))
          await closePreview()
          if (!matches()) throw Error(manualText('stale'))
          if (!result.token) editor.commit(result.groups, result.summary)
          else {
            await editor.confirm(
              result.groups,
              result.summary,
              result,
              message.candidateId,
              message.taskId
            )
            release = undefined
            if (!(await editor.reconcile()))
              throw Error(manualText('uncertain'))
          }
        }
      } finally {
        if (release && !editor.state.pendingReceipt) {
          await fetch(url + '/receipt', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              candidateId: message.candidateId,
              token: release,
              failed: true
            })
          }).catch(() => undefined)
        }
        editor.state.confirming = false
      }
      reply({ type: 'cad.preview-adopted', requestId: message.requestId })
      publishContext()
      return
    }
    if (message.type === 'cad.preview-open') {
      await manual?.refreshLock()
      const draft = manual?.state.draft
      if (
        !manual ||
        manual.blocked ||
        !draft ||
        manual.state.command ||
        manual.state.busy ||
        draft.drawingId !== message.drawingId ||
        draft.version !== message.baselineVersion ||
        manual.state.snapshotId !== message.snapshotId
      )
        throw Error(manualText('stale'))
      manual.state.reviewing = true
      previewSession = new CadPreviewSession({
        manager,
        documents,
        attachmentIds
      })
      const attachmentId = await previewSession.open(message)
      const state = await previewSession.apply(
        message.candidateId,
        message.acceptedGroupIds
      )
      reply({
        type: 'cad.preview-ready',
        requestId: message.requestId,
        attachmentId,
        state
      })
      return
    }
    if (!previewSession?.active) {
      reply({
        type: 'cad.preview-failed',
        requestId: message.requestId,
        reason: manualText('failed')
      })
      return
    }
    if (message.type === 'cad.preview-locate') {
      previewSession.locate()
      return
    }
    if (message.type === 'cad.preview-apply') {
      const state = await previewSession.apply(
        message.candidateId,
        message.acceptedGroupIds,
        message.before
      )
      reply({
        type: 'cad.preview-applied',
        requestId: message.requestId,
        state
      })
      return
    }
  }
  async function closePreview() {
    if (!previewSession) return
    await previewSession.close()
    previewSession = null
    if (manual) {
      const draft = manual.state.draft
      if (draft) await manager.activateDocument(draft.doc)
      manual.state.reviewing = false
      publishContext()
    }
  }
  // 所有会改变活动文档的消息按到达顺序执行，避免预览与导出跨候选交错。
  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== window.parent) return
    const run = () => handle(event)
    mutations = mutations.then(run).catch(async error => {
      await closePreview()
      console.error('[et-dsh]', error)
      reply({
        type:
          event.data?.type === 'cad.open'
            ? 'cad.open-failed'
            : 'cad.preview-failed',
        requestId: event.data?.requestId,
        reason: error instanceof Error ? error.message : manualText('failed')
      })
    })
  })
  reply({ type: 'cad.ready' })
  observeContext(manager)
}

acuiFollowHostLocale()
createApp({
  render: () =>
    h(
      MlCadViewer,
      {
        // 使用绝对同源地址，让文字渲染 Worker 也能定位到插件路由。
        baseUrl: new URL('./cad-data/', window.location.href).href,
        mode,
        theme: theme.value,
        embeddedEditing: Boolean(
          controller.value?.state.editing &&
          !controller.value.blocked &&
          !controller.value.state.reviewing
        ),
        useMainThreadDraw: false,
        onCreate
      },
      {
        documentBar: () =>
          controller.value
            ? h(DocumentBar, {
                editor: controller.value,
                quoting: acuiQuoting.value,
                onToggleQuote: () => quotes?.toggle()
              })
            : null
      }
    )
})
  .provide('mlcad.embeddedRibbon', {
    canEditDrawing,
    hasHistoryStep: (direction: string) =>
      !!controller.value?.state.editing &&
      !!controller.value.boundary(direction)
  })
  .provide(
    'mlcad.readOnlyLayers',
    computed(
      () =>
        !controller.value?.state.editing ||
        controller.value.blocked ||
        controller.value.state.reviewing ||
        controller.value.state.busy
    )
  )
  .use(ElementPlus)
  .use(i18n)
  .mount('#app')
