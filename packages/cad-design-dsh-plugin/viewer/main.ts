/** 初始化开源 CAD 界面,将 DSH 附件引用交给 CAD 文档管理器。 */
import '../../cad-simple-viewer/src/i18n/index.ts'
import './viewer.css'
import 'element-plus/theme-chalk/dark/css-vars.css'

import { i18n } from '@mlightcad/cad-editor/locale'
import type { AcApDocument } from '@mlightcad/cad-simple-viewer'
import {
  AcApDocManager,
  AcEdOpenMode,
  getMarkupStore,
  listMarkupsForSession,
  MEASUREMENT_LAYER
} from '@mlightcad/cad-simple-viewer'
import {
  acdbHostApplicationServices,
  AcGeBox2d,
  AcGePoint2d
} from '@mlightcad/data-model'
import ElementPlus from 'element-plus'
import { computed, createApp, h, ref, shallowRef, watch } from 'vue'

import MlCadViewer from '../../cad-editor/src/component/MlCadViewer.vue'
import type {
  ContextRequest,
  FrameRequest,
  OpenDrawingRequest
} from '../frame-requests.js'
import { acapMaxSnapshotBytes } from '../host/limits.js'
import { acapConfigureEtCanvas } from './AcApEtCanvas.js'
import {
  MAX_OBJECT_IDS,
  selectedBounds,
  selectedObjectIds,
  selectedPoint
} from './context.ts'
import DocumentBar from './DocumentBar.vue'
import { acapIsFrameRequest } from './frame-guard.ts'
import { acuiFollowHostLocale, acuiManualText as manualText } from './locale.ts'
import { acapDrawingDigest, canEditDrawing, ManualEditor } from './manual.ts'
import { acapOpenDrawing } from './open.ts'
import { CadPickConfirmation } from './pick.ts'
import { CadPreviewSession } from './preview.ts'
import { acuiInstallQuotes, acuiQuoting } from './quotes.ts'
import DesignBar from './DesignBar.vue'
import { referenceBounds } from './task.ts'

declare const __ET_BROWSER_TEST__: boolean
const origin = window.location.origin
const sessionId = new URLSearchParams(window.location.search).get('session')
const { mode, baseUrl, useMainThreadDraw } = acapConfigureEtCanvas('editor')
const reply = (message: unknown) => window.parent.postMessage(message, origin)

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
let latestOpen: AbortController | undefined
let opening = false
const workbench = new URLSearchParams(location.search).get('workbench') === '1'
const reviewSource = ref<string>()
const controller = shallowRef<ManualEditor>()
const theme = ref<'dark' | 'light'>('dark')
let manual: ManualEditor | undefined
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
  quotes?.invalidate()
  const { attachmentId, paperSpace, bboxWcs, pointWcs, objectIds, tooMany } =
    readContext(AcApDocManager.instance)
  reviewSource.value = paperSpace ? undefined : attachmentId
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
    // History swaps move the attachment ID to another document.
    for (const [id, cached] of documents)
      if (cached === doc) documents.delete(id)
    previews.delete(doc)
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

// Only untouched previews are disposable. Editor and review sessions own their own lifetimes.
const previews = new Set<AcApDocument>()
const partialDrawing = ref(false)
async function keepRecentPreviews(manager: AcApDocManager) {
  const doc = manager.curDocument
  if (previews.delete(doc)) previews.add(doc)
  for (const parked of previews) {
    if (previews.size <= 3 || manager.commandManager.activeCommand) break
    if (parked === manager.curDocument || parked === manual?.state.draft?.doc)
      continue
    const session = manager.sessionFor(parked)
    const state = session?.viewState
    const history = parked.database.transactionManager
    if (
      !session ||
      !state ||
      parked.openMode !== AcEdOpenMode.Review ||
      session.overlays.size ||
      state.selectionIds.length ||
      state.loadingLayouts.size ||
      history.hasTransaction() ||
      history.canUndo() ||
      history.canRedo() ||
      listMarkupsForSession(session.id).length ||
      state.scene.htmlTransientManager.groupsOnLayer(MEASUREMENT_LAYER).length
    )
      continue
    await manager.closeDocument(parked)
  }
}

// Follow viewport changes only while the user is still looking at the
// original full drawing. Never replace saved detail views or paper layouts.
const fullViews = new WeakMap<
  AcApDocument,
  {
    bounds: AcGeBox2d
    zoom: number
    x: number
    y: number
  }
>()
function rememberFullView(manager: AcApDocManager) {
  const v = manager.curView
  if (!v.isPlanView() || v.activeLayoutBtrId !== v.modelSpaceBtrId) return
  const bounds = v.getDrawingExtents()
  if (!bounds || !v.width || !v.height) return
  const a = v.worldToScreen(bounds.min)
  const b = v.worldToScreen(bounds.max)
  const size = Math.max(
    Math.abs(b.x - a.x) / v.width,
    Math.abs(b.y - a.y) / v.height
  )
  if (
    Math.abs(a.x + b.x - v.width) > 1 ||
    Math.abs(a.y + b.y - v.height) > 1 ||
    Math.abs(size - 1 / 1.1) > 0.001
  )
    return
  fullViews.set(manager.curDocument, {
    bounds,
    zoom: v.internalCamera.zoom,
    x: v.center.x,
    y: v.center.y
  })
}

function resizeFullView(manager: AcApDocManager) {
  const doc = manager.curDocument
  const saved = fullViews.get(doc)
  if (!saved || !previews.has(doc)) return
  const v = manager.curView
  if (!v.width || !v.height) return
  if (
    doc.openMode !== AcEdOpenMode.Review ||
    manual?.state.editing ||
    manual?.state.reviewing ||
    manager.commandManager.activeCommand ||
    previewSession?.active ||
    !v.isPlanView() ||
    v.activeLayoutBtrId !== v.modelSpaceBtrId ||
    v.internalCamera.zoom !== saved.zoom ||
    Math.abs(v.center.x - saved.x) * saved.zoom > 0.5 ||
    Math.abs(v.center.y - saved.y) * saved.zoom > 0.5
  ) {
    fullViews.delete(doc)
    return
  }
  v.zoomTo(saved.bounds, 1.1)
  saved.zoom = v.internalCamera.zoom
  saved.x = v.center.x
  saved.y = v.center.y
}

// Reactivation restores an existing scene without emitting initialSceneReady.
// Wait until the restored view has painted before the host can capture it.
async function waitForRestoredView(
  manager: AcApDocManager,
  doc: AcApDocument,
  signal: AbortSignal
) {
  const view = manager.curView
  const failures = view.sceneRenderFailureCount
  const deadline = performance.now() + 5000
  while (view.isDirty) {
    signal.throwIfAborted()
    if (performance.now() >= deadline) return false
    await new Promise(resolve => setTimeout(resolve, 16))
  }
  return (
    manager.curDocument === doc && view.sceneRenderFailureCount === failures
  )
}

async function openDrawing(request: OpenDrawingRequest, signal: AbortSignal) {
  const { attachmentId, name, requestId, manualEditing, path } = request
  const manager = AcApDocManager.instance
  opening = true
  const leaving = manual?.state.draft ? manual : undefined
  if (leaving) leaving.state.busy = true
  if (manual && manualEditing) manual.state.openingName = name
  publishContext()
  try {
    const doc = documents.get(attachmentId)
    if (!doc || !(await manager.activateDocument(doc))) {
      let bytes = request.bytes
      if (!bytes) {
        const response = await fetch(
          `../attachment/${encodeURIComponent(sessionId!)}/${encodeURIComponent(attachmentId)}`,
          { signal }
        )
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        bytes = await response.arrayBuffer()
      }
      const options = await manager.resolveOpenDocumentDefaults()
      signal.throwIfAborted()
      const fingerprint = acapDrawingDigest(new Uint8Array(bytes)).catch(
        () => undefined
      )
      // Opening may transfer the input buffer to a worker.
      const quoteFile =
        manualEditing &&
        /\.dxf$/i.test(name) &&
        bytes.byteLength <= acapMaxSnapshotBytes
          ? new Blob([bytes])
          : undefined
      // The viewer owns progress from openDocument through initial rendering.
      reply({ type: 'cad.rendering', openRequestId: requestId })
      if (
        !(await acapOpenDrawing(manager, name, bytes, { ...options, mode }))
      ) {
        throw new Error('CAD document could not be opened')
      }
      manual?.quoteSources.set(manager.curDocument, fingerprint)
      manual?.rememberQuoteFile(manager.curDocument, quoteFile)
      if (manualEditing && path)
        manual?.fingerprints.set(manager.curDocument, fingerprint)
      documents.set(attachmentId, manager.curDocument)
      attachmentIds.set(manager.curDocument, attachmentId)
      previews.add(manager.curDocument)
      rememberFullView(manager)
    } else if (!(await waitForRestoredView(manager, doc, signal))) {
      throw new Error('Restored view was not rendered')
    }
    signal.throwIfAborted()
    if (leaving) {
      await leaving.finishNavigation()
      leaving.state.busy = false
    }
    if (manualEditing) manual?.remember(attachmentId, name, path)
    manual?.render()
    if (manual) manual.state.openingName = ''
    await keepRecentPreviews(manager)
    signal.throwIfAborted()
    reply({ type: 'cad.opened', requestId })
    if (manualEditing && manual) {
      const editor = manual
      await editor.run(() => editor.offerRecovery(attachmentId))
    }
  } catch (error) {
    const draft = leaving?.state.draft
    if (draft && manager.curDocument !== draft.doc)
      await manager.activateDocument(draft.doc)
    if (signal.aborted) reply({ type: 'cad.open-cancelled', requestId })
    else {
      console.error('[et-dsh]', error)
      reply({ type: 'cad.open-failed', requestId })
    }
  } finally {
    if (leaving) leaving.state.busy = false
    if (manual) manual.state.openingName = ''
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
  manager.curView.events.viewResize.addEventListener(() =>
    resizeFullView(manager)
  )
  controller.value = manual
  if (manual)
    watch(
      () => manual?.state.draft?.doc,
      (doc, previous) => {
        if (doc) previews.delete(doc)
        // A quote may temporarily turn a pure preview into a tracked draft.
        // Return the surviving saved session to the normal eviction checks.
        else if (previous && attachmentIds.has(previous)) previews.add(previous)
      },
      { flush: 'sync' }
    )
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
  const incomplete = new WeakSet<AcApDocument>()
  manager.events.initialSceneReady.addEventListener(event => {
    if (event.partialGeometry || event.recoveredPartialContent)
      incomplete.add(event.doc)
    else incomplete.delete(event.doc)
    if (event.doc === manager.curDocument)
      partialDrawing.value = incomplete.has(event.doc)
  })
  manager.events.documentActivated.addEventListener(({ doc }) => {
    partialDrawing.value = incomplete.has(doc)
    resizeFullView(manager)
    const id = attachmentIds.get(doc)
    if (id) documents.set(id, doc)
    manual?.render()
  })
  let mutations = Promise.resolve()
  async function handle(event: MessageEvent, signal?: AbortSignal) {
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
    if (message.type === 'cad.open' && signal?.aborted) {
      reply({ type: 'cad.open-cancelled', requestId: message.requestId })
      return
    }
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
      await openDrawing(message, signal!)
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
    // Cancel stale downloads on arrival, before they can block the serial mutation queue.
    let signal: AbortSignal | undefined
    if (event.data?.type === 'cad.open' && acapIsFrameRequest(event.data)) {
      latestOpen?.abort()
      latestOpen = new AbortController()
      signal = latestOpen.signal
    }
    const run = () => handle(event, signal)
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
  if (__ET_BROWSER_TEST__) Object.assign(window, { __etTestManager: manager })
  window.addEventListener('message', event=>{
    if(event.source === window.parent && event.origin===origin && event.data?.type==='cad.return-chat' && manual){
      const editor=manual
      void editor.prepareDeparture('chat').then(()=>reply({type:'cad.navigate',target:'chat'})).catch(error=>{editor.state.status=error.message})
    }
  })
  reply({ type: 'cad.ready' })
  observeContext(manager)
}

acuiFollowHostLocale()
createApp({
  render: () => [
    workbench && controller.value && sessionId
      ? h(DesignBar, {
          editor: controller.value,
          source: reviewSource.value,
          partial: partialDrawing.value
        })
      : null,
    h(
      MlCadViewer,
      {
        // 使用绝对同源地址，让文字渲染 Worker 也能定位到插件路由。
        baseUrl,
        mode,
        theme: theme.value,
        embeddedEditing: Boolean(
          controller.value?.state.editing &&
          !controller.value.blocked &&
          !controller.value.state.reviewing
        ),
        useMainThreadDraw,
        onCreate
      },
      {
        documentBar: () => [
          partialDrawing.value
            ? h(
                'div',
                { role: 'alert', class: 'et-partial-drawing' },
                manualText('incomplete')
              )
            : null,
          controller.value
            ? h(DocumentBar, {
                editor: controller.value,
                quoting: acuiQuoting.value,
                onToggleQuote: () => quotes?.toggle()
              })
            : null
        ]
      }
    )
  ]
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
