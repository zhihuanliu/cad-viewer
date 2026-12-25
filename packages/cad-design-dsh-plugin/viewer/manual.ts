/** 图纸会话跨预览与编辑模式保留，候选预览使用隔离文档。 */
import {
  AcApDocManager,
  type AcApDocument,
  acapNotifyUndoStackChanged,
  AcEdOpenMode,
  eventBus,
  getMarkupHistory,
  getSessionUndo
} from '@mlightcad/cad-simple-viewer'
import type { AcDbEntity, AcDbObjectId } from '@mlightcad/data-model'
import { shallowReactive } from 'vue'

import { createDocManagerSession } from '../../cad-agent-core/src/session/createDocManagerSession.js'
import { acapGeometryInfo, acapMatchesGeometry } from '../geometry-info.ts'
import { acapMaxSnapshotBytes } from '../host/limits.js'
import {
  AcApDraftRecovery,
  type AcApPendingReceipt
} from './AcApDraftRecovery.ts'
import {
  acapCommitProposal,
  acapWritableLayer,
  type ChangeGroup,
  exportDxfBytes
} from './changes.ts'
import { MAX_OBJECT_IDS } from './context.ts'
import {
  acuiManualText as t,
  acuiWorkspaceText as workspaceText
} from './locale.ts'
import { acapOpenDrawing } from './open.ts'
import { toBase64 } from './preview.ts'

/** Hash the displayed source even on intranet HTTP hosts without SubtleCrypto. */
export async function acapDrawingDigest(bytes: Uint8Array) {
  const source =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes)
  if (!crypto.subtle)
    return new Promise<string>((resolve, reject) => {
      const worker = new Worker('./draft-file.js')
      worker.onmessage = e => {
        worker.terminate()
        if (e.data.attachmentId) resolve(e.data.attachmentId.slice(7))
        else reject(Error(t('failed')))
      }
      worker.onerror = () => {
        worker.terminate()
        reject(Error(t('failed')))
      }
      worker.postMessage(new Blob([source]))
    })
  const hash = await crypto.subtle.digest('SHA-256', source)
  return Array.from(new Uint8Array(hash), b =>
    b.toString(16).padStart(2, '0')
  ).join('')
}
async function snapshotPayload(bytes: Uint8Array) {
  if (
    bytes.byteLength >= 1024 * 1024 &&
    window.location?.pathname?.startsWith('/dsh/et-dsh/') &&
    typeof CompressionStream === 'function'
  ) {
    try {
      const source =
        bytes.buffer instanceof ArrayBuffer
          ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : new Uint8Array(bytes)
      const stream = new Blob([source])
        .stream()
        .pipeThrough(new CompressionStream('gzip'))
      const compressed = await new Response(stream).arrayBuffer()
      if (compressed.byteLength < bytes.byteLength)
        return { snapshotGzip: toBase64(compressed) }
    } catch {
      // A browser without working gzip support can still send the original snapshot.
    }
  }
  return { snapshotBytes: toBase64(bytes) }
}
function newRevision() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n =>
    n.toString(16).padStart(2, '0')
  ).join('')
}
type ExitChoice = 'save' | 'discard' | 'keep' | 'cancel'

interface Version {
  quoteState?: {
    locked: boolean
    taskId?: string
    revision?: string
    version: number
  }
  sha256?: string
  drawingId: string
  version: number
  name: string
}
interface Draft extends Version {
  doc: AcApDocument
  baselineLayer: string
}
// File lifecycle and nested editors must not replace the host-owned document.
const managedCommands = new Set([
  'close',
  'open',
  'qnew',
  'quit',
  'readingmode',
  'bedit',
  '-bedit',
  'refedit',
  '-refedit'
])
export const canEditDrawing = (name: string) =>
  !managedCommands.has(name.toLowerCase())

async function request(url: string, body?: unknown) {
  const response = await fetch(
    url,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }
      : { cache: 'no-store' }
  )
  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    if (response.status === 403) throw Error(t('forbidden'))
    if (response.status === 409) {
      if (problem?.message === 'Filename already exists')
        throw Error(workspaceText('exists'))
      if (problem?.message === 'Unknown workspace file version')
        throw Error(t('sourceChanged'))
      const current = problem?.details?.currentVersion
      throw Error(
        t('conflict') + (Number.isInteger(current) ? ' (V' + current + ')' : '')
      )
    }
    throw Error(t('failed') + ' (HTTP ' + response.status + ')')
  }
  return response
}

/** 每个 iframe 只管理一个活动草稿；文档切换前由调用方等待 leave。 */
export class ManualEditor {
  readonly state = shallowReactive({
    draft: undefined as Draft | undefined,
    title: '',
    openingName: '',
    version: 1,
    latestVersion: 0,
    sourceDrawingId: '',
    busy: false,
    backupFailed: false,
    pendingReceipt: undefined as AcApPendingReceipt | undefined,
    recoveryVersion: 0,
    confirmRecovery: undefined as
      | ((restore: boolean | undefined) => void)
      | undefined,
    confirmExit: undefined as ((choice: ExitChoice) => void) | undefined,
    position: 0,
    operations: [] as Array<{
      time: number
      label: string
      ai: boolean
      swap?: { before: AcApDocument; after: AcApDocument }
    }>,
    editing: false,
    reviewing: false,
    locked: false,
    offline: false,
    sending: false,
    own: false,
    confirming: false,
    snapshotId: undefined as string | undefined,
    dirty: false,
    command: '',
    status: '',
    history: [] as Array<{
      version: number
      fileName: string
      origin: 'upload' | 'manual' | 'restore' | 'ai'
      summary: string
      restoredFrom?: number | null
      adoptedAt: string
    }>
  })
  private recovery: AcApDraftRecovery
  private tracked = false
  private recovering = false
  private sync = Promise.resolve()
  private syncing = 0
  private polling?: Promise<void>
  private hash?: string
  private live = createDocManagerSession()
  /** An attachment can still show V1 after the workspace has advanced. */
  get behind() {
    return (
      this.state.version > 0 && this.state.latestVersion > this.state.version
    )
  }
  get conflict() {
    return !!this.state.draft && this.behind
  }
  get blocked() {
    const s = this.state
    return (
      !!s.pendingReceipt || s.locked || s.offline || s.sending || s.confirming
    )
  }
  /** A lock or failed revision prevents edits but still allows read-only quotes. */
  get quoteBlocked() {
    const s = this.state
    return (
      !!s.pendingReceipt ||
      s.sending ||
      s.confirming ||
      s.reviewing ||
      !!s.command
    )
  }
  private backupId?: string
  private token?: { key: string; id: string; bytes: Uint8Array; hash: string }
  private confirmed?: string
  private savedPosition = 0
  private exporting = false
  private exportBytes(doc: AcApDocument) {
    this.exporting = true
    try {
      return exportDxfBytes(doc.database)
    } finally {
      this.exporting = false
    }
  }
  // At most one backup is reused, and only for the same document and revision.
  private cachedBackup?: {
    doc: WeakRef<AcApDocument>
    revision: string
    bytes: Uint8Array
    hash: string
  }
  private applying = false
  private mutated = false
  private updateAfterCommand = false
  private detach?: () => void
  readonly fingerprints = new WeakMap<
    AcApDocument,
    Promise<string | undefined>
  >()
  private sources = new Map<string, { name: string; path?: string }>()
  constructor(
    readonly manager: AcApDocManager,
    private sessionId: string,
    private ids: WeakMap<AcApDocument, string>,
    private changed: (
      doc: AcApDocument,
      v: Version,
      restoredFrom?: AcApDocument,
      opened?: boolean
    ) => void
  ) {
    this.recovery = new AcApDraftRecovery(sessionId, () => {
      if (this.state.snapshotId) this.state.status = t('backupFailed')
    })
    const updates =
      typeof BroadcastChannel === 'function'
        ? new BroadcastChannel('et-cad-state')
        : undefined
    updates?.addEventListener('message', () => void this.poll())
    const timer = window.setInterval(() => void this.poll(), 1000)
    this.broadcast = () => updates?.postMessage(null)
    window.addEventListener('pagehide', event => {
      if (!event.persisted) {
        window.clearInterval(timer)
        updates?.close()
      }
    })
    window.addEventListener('offline', () => {
      this.state.offline = true
      this.backup()
    })
    window.addEventListener('online', () => void this.poll())
    window.addEventListener('pageshow', () => void this.poll())
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.state.draft) {
        this.state.offline = true
        void this.poll()
      }
      if (document.hidden) this.backup()
    })
    window.addEventListener('beforeunload', e => {
      if (this.state.dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    })
  }
  private broadcast: () => void
  private poll() {
    return (this.polling ??= this.readState().finally(() => {
      this.polling = undefined
    }))
  }
  // The task and lock are polled separately. A pending proposal can arrive first.
  async refreshLock() {
    await this.polling
    await this.poll()
  }
  private async readState() {
    const s = this.state,
      d = s.draft
    if (this.syncing || s.confirming || this.recovering) return
    if (!d) {
      const doc = this.manager.curDocument
      const id = this.ids.get(doc)
      const source = id && this.sources.get(id)
      if (!id || !source) return
      const current = () =>
        !s.draft && this.manager.curDocument === doc && this.ids.get(doc) === id
      try {
        const data = await (
          await request('../drawings/source-state', {
            sessionId: this.sessionId,
            versionDrawingId: /^version:(d-[a-f0-9]{20}):/.exec(id)?.[1],
            source: source.path ? { path: source.path } : { attachmentId: id }
          })
        ).json()
        if (!current()) return
        s.latestVersion = data.version ?? 0
        s.sourceDrawingId = data.drawingId ?? ''
        s.locked = data.locked
        s.own = !!data.taskId
        s.offline = false
      } catch {
        if (current()) s.offline = true
      }
      return
    }
    if (s.pendingReceipt && !(await this.reconcile())) return
    const rev = s.snapshotId
    const { drawingId, version } = d
    // Save As can reuse this draft object and the same version number.
    const current = () =>
      s.draft === d &&
      d.drawingId === drawingId &&
      d.version === version &&
      s.snapshotId === rev &&
      !s.confirming &&
      !this.syncing &&
      !this.recovering
    try {
      const data = await (
        await request(
          '../drawings/' +
            drawingId +
            '/state?session=' +
            encodeURIComponent(this.sessionId)
        )
      ).json()
      if (!current() || data.version < s.latestVersion) return
      s.latestVersion = data.version
      if (s.locked !== data.locked) this.broadcast()
      s.locked = data.locked
      s.own = Boolean(data.taskId)
      s.offline =
        !this.recovering &&
        data.version === d.version &&
        (data.revision ?? undefined) !== (this.tracked ? rev : undefined)
      if (!s.offline && data.version === d.version && this.tracked)
        this.confirmed = rev
      if (s.offline && !s.backupFailed) s.status = t('stale')
      if (!s.offline && s.status === t('stale')) s.status = ''
      if (
        (data.locked || this.conflict) &&
        s.command &&
        !this.readCommand(s.command) &&
        !['undo', 'redo'].includes(s.command)
      )
        await this.manager.commandManager.cancelActive()
      if (
        data.capture &&
        data.taskId &&
        rev &&
        this.hash &&
        !s.command &&
        !s.reviewing
      ) {
        const task = (
          await (
            await request(
              '../tasks/' +
                data.taskId +
                '?session=' +
                encodeURIComponent(this.sessionId)
            )
          ).json()
        ).task
        const selection = this.manager.curView.selectionSet
        const ids = task.refs
          .filter((r: { purpose: string }) => r.purpose === 'target')
          .flatMap(
            (r: { selection: { objectIds?: string[] } }) =>
              r.selection.objectIds ?? []
          )
        const matches = () =>
          !s.offline &&
          s.locked &&
          !s.reviewing &&
          current() &&
          this.live.getDocument() === d.doc &&
          this.live.getView() === this.manager.curView &&
          task.snapshotId === rev &&
          this.hash === task.snapshotHash &&
          ids.length &&
          ids.length === selection.ids.length &&
          ids.every((id: string) => selection.ids.includes(id))
        if (matches()) {
          const image = await this.live.capturePreview?.({
            selection: true,
            longSide: 768
          })
          if (image?.ok && matches())
            await request('../drawings/' + d.drawingId + '/capture', {
              sessionId: this.sessionId,
              capture: data.capture,
              png: image.dataUrl
            })
        }
      }
    } catch {
      if (current()) {
        s.offline = true
        this.backup()
      }
    }
  }
  private readCommand(name: string) {
    return [
      'zoom',
      'pan',
      'dist',
      'distance',
      'area',
      'measuregeom',
      'measuredistance',
      'measurecontinuous',
      'measurearea',
      'measureangle',
      'measurearc',
      'measurepoint',
      'list',
      'id',
      'properties'
    ].includes(name.toLowerCase())
  }
  private update() {
    const d = this.state.draft
    if (
      !this.tracked ||
      !d ||
      this.conflict ||
      this.state.confirming ||
      this.state.pendingReceipt ||
      this.recovering
    )
      return
    const revision = this.state.snapshotId
    const baseVersion = d.version
    this.syncing++
    this.sync = this.sync
      .then(async () => {
        if (
          revision &&
          (d !== this.state.draft ||
            revision !== this.state.snapshotId ||
            !(await this.backup()))
        )
          return
        if (
          revision !== this.state.snapshotId ||
          d !== this.state.draft ||
          baseVersion !== d.version
        )
          return
        await request('../drawings/' + d.drawingId + '/revision', {
          sessionId: this.sessionId,
          baseVersion,
          previousRevision: this.confirmed ?? null,
          draftRevision: revision ?? null
        })
        this.confirmed = revision
        this.broadcast()
      })
      .catch(() => {
        if (this.state.draft !== d || d.version !== baseVersion) return
        this.state.offline = true
        this.state.status = t('stale')
        this.backup()
      })
      .finally(() => {
        this.syncing--
      })
  }
  private readonly quote = shallowReactive<{
    cache?: {
      doc: AcApDocument
      key: string
      readOnly: boolean
      taskId: string
      fingerprint: string
      drawingId: string
      version: number
    }
  }>({})
  /** A model mutation invalidates even unsaved quotes on the same baseline. */
  quoteKey() {
    const s = this.state
    return JSON.stringify([
      this.ids.get(this.manager.curDocument),
      s.snapshotId,
      s.position,
      s.operations.length,
      s.dirty
    ])
  }
  get readOnlyQuote() {
    return (
      !!this.quote.cache?.readOnly &&
      this.quote.cache.doc === this.manager.curDocument &&
      this.quote.cache.key === this.quoteKey()
    )
  }
  readonly quoteSources = new WeakMap<
    AcApDocument,
    Promise<string | undefined>
  >()
  private quoteFile?: { doc: WeakRef<AcApDocument>; file: Blob }
  /** Keep only the most recently opened DXF for local recovery on first quote. */
  rememberQuoteFile(doc: AcApDocument, file?: Blob) {
    this.quoteFile = file ? { doc: new WeakRef(doc), file } : undefined
  }
  /** The current view already owns this verified snapshot. */
  hasQuoteSnapshot(q: import('../host/quotes.ts').AcApQuote) {
    const cached = this.quote.cache
    return (
      cached?.doc === this.manager.curDocument &&
      cached.key === this.quoteKey() &&
      cached.taskId === q.taskId &&
      cached.fingerprint === q.fingerprint &&
      cached.drawingId === q.source.drawingId &&
      cached.version === q.source.version
    )
  }
  /** Verify task ownership before navigating to a quote from the transcript. */
  async matchesQuote(q: import('../host/quotes.ts').AcApQuote) {
    if (!/^t-[a-f0-9]{12}$/.test(q.taskId)) return false
    const doc = this.manager.curDocument,
      key = this.quoteKey()
    const { task } = await (
      await request(
        '../tasks/' +
          q.taskId +
          '?session=' +
          encodeURIComponent(this.sessionId)
      )
    ).json()
    if (
      !task?.snapshotHash ||
      task.sessionId !== this.sessionId ||
      task.snapshotHash !== q.fingerprint ||
      task.drawingId !== q.source.drawingId ||
      task.baselineVersion !== q.source.version
    )
      return false
    const same = this.hasQuoteSnapshot(q)
    const hash = await this.quoteSources.get(doc)
    const original =
      !this.state.dirty &&
      !!hash &&
      (q.fingerprint === hash || q.sourceHash === hash)
    return Boolean(
      (same ||
        original ||
        q.fingerprint === (await acapDrawingDigest(this.exportBytes(doc)))) &&
      doc === this.manager.curDocument &&
      key === this.quoteKey()
    )
  }
  /** Track the live draft for proposals. Keep a read-only fallback for preview-only drawings. */
  async prepareQuote(onSnapshot: (previousKey: string) => void) {
    const doc = this.manager.curDocument
    if (
      this.quote.cache?.doc === doc &&
      this.quote.cache.key === this.quoteKey()
    )
      return
    if (this.blocked || this.behind) return
    const data = await this.share('quote', onSnapshot)
    const key = this.quoteKey()
    const { task } = await (
      await request('../tasks', {
        ...data,
        sessionId: this.sessionId,
        baselineVersion: data.version,
        refs: []
      })
    ).json()
    if (
      this.blocked ||
      this.behind ||
      doc !== this.manager.curDocument ||
      key !== this.quoteKey()
    )
      throw Error(t('stale'))
    this.quote.cache = {
      doc,
      key,
      readOnly: false,
      taskId: task.taskId,
      fingerprint: task.snapshotHash,
      drawingId: data.drawingId,
      version: data.version
    }
    window.parent.postMessage(
      { type: 'cad.quote-task', task, attachmentId: this.ids.get(doc) },
      window.location.origin
    )
  }
  private sourceFingerprint(doc: AcApDocument) {
    // An attachment can acquire a workspace path after it has already opened.
    return this.fingerprints.get(doc) ?? this.quoteSources.get(doc)
  }
  private async referenceVersion(doc: AcApDocument) {
    const draft = this.state.draft
    if (draft && draft.doc !== doc) throw Error(t('stale'))
    const v = draft ?? (await this.resolveSource(true))
    const id = this.ids.get(doc)
    let version = v.version
    if (!draft && id && !id.startsWith('version:')) {
      if (this.sources.get(id)?.path) {
        if (!v.sha256 || v.sha256 !== (await this.sourceFingerprint(doc)))
          throw Error(t('sourceChanged'))
      } else version = 1
    }
    return { drawingId: v.drawingId, version }
  }
  /** Protect the draft before the host replaces this panel. Never implicitly save a version. */
  async prepareDeparture(target: 'review' | 'chat') {
    const s=this.state
    const doc=this.manager.curDocument
    const revision=s.snapshotId
    if(s.command || s.busy || s.reviewing || s.confirming || s.sending) throw Error(t('stale'))
    if(s.dirty && !(await this.backup()))throw Error(t('backupFailed'))
    if(target==='review' && (s.dirty || !doc || this.blocked))throw Error(t('stale'))
    const result=target==='review'?await this.referenceVersion(doc):undefined
    if(doc!==this.manager.curDocument || s.snapshotId!==revision || s.command || s.busy || s.reviewing)throw Error(t('stale'))
    return result
  }
  async conversationSnapshot(checkOverlap = false) {
    const doc = this.manager.curDocument,
      key = this.quoteKey()
    if (
      !checkOverlap &&
      this.quote.cache?.doc === doc &&
      this.quote.cache.key === key &&
      (this.quote.cache.readOnly || (!this.blocked && !this.behind))
    )
      return this.quote.cache
    const { drawingId, version } = await this.referenceVersion(doc)
    if (
      doc !== this.manager.curDocument ||
      key !== this.quoteKey() ||
      doc.database.transactionManager.hasTransaction()
    )
      throw Error(t('stale'))
    const bytes = this.exportBytes(doc),
      snapshotId = newRevision()
    if (bytes.byteLength > acapMaxSnapshotBytes) throw Error(t('snapshotLimit'))
    const fingerprint = await acapDrawingDigest(bytes)
    const data = await (
      await request('../tasks', {
        sessionId: this.sessionId,
        drawingId,
        baselineVersion: version,
        readOnly: true,
        checkOverlap,
        snapshotId,
        draftRevision: snapshotId,
        ...(await snapshotPayload(bytes)),
        refs: []
      })
    ).json()
    if (doc !== this.manager.curDocument || key !== this.quoteKey())
      throw Error(t('stale'))
    if (!this.state.draft) this.state.version = version
    const snapshot = {
      readOnly: true,
      doc,
      key,
      taskId: data.task.taskId as string,
      fingerprint,
      drawingId,
      version
    }
    // Inspection must not replace the editable quote cached for design mode.
    if (!checkOverlap) this.quote.cache = snapshot
    return snapshot
  }
  async readReference(selection: unknown) {
    this.quote.cache = undefined
    const doc = this.manager.curDocument
    const { drawingId, version } = await this.referenceVersion(doc)
    if (
      this.manager.curDocument !== doc ||
      this.state.command ||
      doc.database.transactionManager.hasTransaction()
    )
      throw Error(t('stale'))
    const bytes = this.exportBytes(doc)
    if (bytes.byteLength > acapMaxSnapshotBytes) throw Error(t('snapshotLimit'))
    const snapshotId = newRevision()
    const data = await (
      await request('../tasks', {
        sessionId: this.sessionId,
        drawingId,
        baselineVersion: version,
        readOnly: true,
        snapshotId,
        draftRevision: snapshotId,
        ...(await snapshotPayload(bytes)),
        refs: [{ purpose: 'reference', selection }]
      })
    ).json()
    return {
      taskId: data.task.taskId as string,
      drawingId,
      version
    }
  }
  async share(
    scope: 'selection' | 'whole' | 'quote' = 'selection',
    onQuoteSnapshot?: (previousKey: string) => void
  ) {
    const s = this.state
    if (
      this.blocked ||
      this.behind ||
      s.command ||
      this.manager.commandManager.activeCommand ||
      s.reviewing ||
      s.busy
    )
      throw Error(t('stale'))
    const doc = this.manager.curDocument
    const ids =
      scope === 'quote' ? [] : [...this.manager.curView.selectionSet.ids]
    if (
      (scope === 'selection' && ids.length > MAX_OBJECT_IDS) ||
      this.manager.curView.activeLayoutBtrId !==
        this.manager.curView.modelSpaceBtrId
    )
      throw Error(t('stale'))
    const original =
      scope === 'quote' && !s.draft && this.quoteFile?.doc.deref() === doc
        ? this.quoteFile.file
        : undefined
    if (!s.draft) await this.enter(false, true)
    const draft = s.draft
    if (
      !draft ||
      draft.doc !== doc ||
      this.manager.curDocument !== doc ||
      this.blocked ||
      this.conflict ||
      doc.database.transactionManager.hasTransaction()
    )
      throw Error(t('stale'))
    if (ids.length && !this.manager.curView.selectionSet.ids.length)
      this.manager.curView.selectionSet.add(ids)
    s.busy = true
    try {
      await this.sync
      const previous = s.snapshotId
      const rev =
        !this.tracked || !previous || this.hash ? newRevision() : previous
      const cached =
        this.cachedBackup?.doc.deref() === doc &&
        this.cachedBackup.revision === previous
          ? this.cachedBackup
          : undefined
      // Only a pristine preview with a matching immutable baseline may skip export.
      const snapshotSourceHash =
        original &&
        !s.dirty &&
        !previous &&
        !s.operations.length &&
        draft.quoteState &&
        draft.sha256 &&
        draft.sha256 === (await this.quoteSources.get(doc))
          ? draft.sha256
          : undefined
      const bytes =
        snapshotSourceHash && original
          ? new Uint8Array(await original.arrayBuffer())
          : (cached?.bytes ?? this.exportBytes(doc))
      if (bytes.byteLength > acapMaxSnapshotBytes)
        throw Error(t('snapshotLimit'))
      const hash =
        snapshotSourceHash ?? cached?.hash ?? (await acapDrawingDigest(bytes))
      const matches = () =>
        !this.blocked &&
        !this.conflict &&
        this.manager.curDocument === doc &&
        s.draft === draft &&
        !s.command
      if (!matches() || previous !== s.snapshotId) throw Error(t('stale'))
      try {
        await this.recovery.write(this.ids.get(doc)!, draft, bytes, {
          snapshotId: rev,
          hash,
          tracked: true,
          dirty: s.dirty,
          previous: this.confirmed ?? null
        })
      } catch {
        s.backupFailed = true
        throw Error(t('backupFailed'))
      }
      if (!matches() || previous !== s.snapshotId) throw Error(t('stale'))
      s.backupFailed = false
      const previousKey = this.quoteKey()
      s.snapshotId = rev
      onQuoteSnapshot?.(previousKey)
      this.tracked = true
      this.backupId = rev
      this.cachedBackup = { doc: new WeakRef(doc), revision: rev, bytes, hash }
      if (this.quoteFile?.doc.deref() === doc) this.quoteFile = undefined
      this.hash = hash
      if (this.confirmed !== rev) this.update()
      const payload = snapshotSourceHash
        ? { snapshotSourceHash }
        : await snapshotPayload(bytes)
      await this.sync
      if (!matches() || rev !== s.snapshotId || this.confirmed !== rev)
        throw Error(t('stale'))
      s.status = ''
      return {
        ...(scope === 'whole' ? { wholeDrawing: true } : {}),
        ...(scope === 'selection' && ids.length
          ? { kind: 'entities', objectIds: ids }
          : {}),
        ...payload,
        snapshotId: rev,
        draftRevision: rev,
        drawingId: draft.drawingId,
        version: draft.version,
        units: doc.database.insunits,
        currentLayer: doc.database.clayer
      }
    } finally {
      s.busy = false
    }
  }
  private async backup(): Promise<boolean> {
    const s = this.state
    const { draft, snapshotId, command } = s
    if (!draft || !snapshotId) {
      if (!s.dirty) s.backupFailed = false
      return !s.dirty
    }
    if (snapshotId === this.backupId && !s.backupFailed) return true
    const doc = draft.doc,
      version = draft.version
    if (command || doc.database.transactionManager.hasTransaction()) {
      this.recovery.schedule(() => this.backup())
      return false
    }
    const id = this.ids.get(doc)
    if (!id) return false
    const current = () =>
      s.draft === draft &&
      draft.doc === doc &&
      version === draft.version &&
      snapshotId === s.snapshotId
    try {
      const bytes = this.exportBytes(doc)
      const hash = await acapDrawingDigest(bytes)
      if (!current()) return false
      const receipt = s.pendingReceipt
      if (receipt) receipt.hash = hash
      await this.recovery.write(id, draft, bytes, {
        snapshotId,
        hash,
        tracked: this.tracked,
        dirty: s.dirty,
        previous: this.confirmed ?? null,
        aiCandidate: receipt?.candidateId,
        receipt
      })
      if (!current()) return false
      this.cachedBackup =
        bytes.byteLength <= acapMaxSnapshotBytes
          ? { doc: new WeakRef(doc), revision: snapshotId, bytes, hash }
          : undefined
      this.backupId = snapshotId
      s.backupFailed = false
      if (s.status === t('backupFailed')) s.status = ''
      return true
    } catch {
      if (current()) {
        s.backupFailed = true
        s.status = t('backupFailed')
      }
      return false
    }
  }
  async retryBackup() {
    if (await this.backup()) {
      if (this.tracked && this.confirmed !== this.state.snapshotId)
        this.update()
      await this.sync
      await this.refreshLock()
    }
  }
  download() {
    const doc = this.state.draft?.doc
    if (
      !doc ||
      this.state.command ||
      doc.database.transactionManager.hasTransaction()
    )
      return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([new Uint8Array(this.exportBytes(doc))])
    )
    link.download = this.state.title.replace(/\.(dwg|dxf)$/i, '') + '.dxf'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  }
  async offerRecovery(id: string) {
    await this.refreshLock()
    const { sourceDrawingId, latestVersion } = this.state
    const point = await this.recovery
      .find(id, sourceDrawingId, latestVersion)
      .catch(() => undefined)
    if (
      !point ||
      this.state.draft ||
      this.ids.get(this.manager.curDocument) !== id
    )
      return
    this.state.recoveryVersion = point.version
    const accept = await new Promise<boolean | undefined>(resolve => {
      this.state.confirmRecovery = resolve
    })
    this.state.confirmRecovery = undefined
    this.state.recoveryVersion = 0
    if (accept === undefined) return
    this.recovery.adopt(point)
    if (!accept) {
      if (
        point.tracked &&
        point.snapshotId &&
        (!latestVersion || point.version === latestVersion)
      )
        await request('../drawings/' + point.drawingId + '/revision', {
          sessionId: this.sessionId,
          baseVersion: point.version,
          previousRevision: point.snapshotId,
          draftRevision: null
        })
      await this.recovery.clear(point)
      return
    }
    if (
      (point.hash && (await acapDrawingDigest(point.bytes)) !== point.hash) ||
      (point.receipt &&
        (point.receipt.hash !== point.hash ||
          point.receipt.revision !== point.snapshotId))
    )
      throw Error(t('stale'))
    this.recovering = true
    try {
      await this.enter(false, false, point)
      const draft = this.state.draft!
      if (
        draft.drawingId !== point.drawingId ||
        draft.version !== point.version
      )
        throw Error(t('stale'))
      await this.replaceDocument(
        new Uint8Array(point.bytes).buffer,
        'draft.dxf',
        t('recover'),
        false
      )
      if (point.snapshotId && point.hash) {
        this.tracked = !!point.tracked
        this.state.pendingReceipt = point.receipt
        this.confirmed = point.snapshotId
        if (point.dirty === false) {
          this.savedPosition = this.state.position
          this.state.dirty = false
        }
        this.state.snapshotId = point.snapshotId
        this.hash = point.hash
        this.backupId = point.snapshotId
      }
    } finally {
      this.recovering = false
      await this.refreshLock()
      // A crash between IndexedDB commit and the revision request leaves the
      // host at the recorded predecessor. CAS prevents replacing a newer tab.
      if (
        point.tracked &&
        point.previous !== undefined &&
        !point.receipt &&
        this.state.offline &&
        this.state.snapshotId === point.snapshotId &&
        !this.state.locked
      ) {
        this.confirmed = point.previous ?? undefined
        this.update()
        await this.sync
        await this.refreshLock()
      }
    }
  }
  remember(id: string, name: string, path?: string) {
    this.sources.set(id, { name, path })
    this.previewId = undefined
    this.render()
  }
  private previewId?: string
  render() {
    const id = this.ids.get(this.manager.curDocument)
    if (!this.state.draft) {
      if (this.previewId === id && id) return
      this.previewId = id
      this.state.latestVersion = 0
      this.state.sourceDrawingId = ''
      this.state.status = ''
      this.state.title = id ? (this.sources.get(id)?.name ?? '') : ''
      this.state.version = Number(
        id?.match(/^version:[^:]+:(\d+)$/)?.[1] ??
          (id && this.sources.get(id)?.path ? 0 : 1)
      )
    }
  }
  async run(fn: () => Promise<void> | void) {
    if (this.state.busy) return
    this.state.busy = true
    this.state.status = ''
    try {
      await fn()
    } catch (error) {
      this.state.status = error instanceof Error ? error.message : t('failed')
    } finally {
      this.state.busy = false
    }
  }
  private async resolveSource(
    readOnly = false,
    quote = false
  ): Promise<Version> {
    const doc = this.manager.curDocument
    const id = this.ids.get(doc)!
    const source = this.sources.get(id)!
    const known = /^version:(d-[a-f0-9]{20}):(\d+)$/.exec(id)
    if (known && !readOnly && !quote) return this.latest(known[1])
    if (known)
      return {
        drawingId: known[1],
        version: Number(known[2]),
        name: source.name
      }
    const fingerprint = source.path ? this.sourceFingerprint(doc) : undefined
    const sourceHash = readOnly ? await fingerprint : undefined
    if (doc !== this.manager.curDocument) throw Error(t('stale'))
    const result = await (
      await request('../drawings/manual-start', {
        quote,
        readOnly,
        sourceHash,
        sessionId: this.sessionId,
        name: source.name,
        verifyContent: !!fingerprint,
        source: source.path ? { path: source.path } : { attachmentId: id }
      })
    ).json()
    if (
      result.version &&
      (result.currentVersion === result.version ||
        (sourceHash && result.sha256 === sourceHash))
    )
      return result
    return this.latest(result.drawingId)
  }
  private async latest(drawingId: string): Promise<Version> {
    const { drawing } = await (
      await request(
        '../drawings/' +
          drawingId +
          '?session=' +
          encodeURIComponent(this.sessionId)
      )
    ).json()
    const head = drawing.history.find(
      (item: Version) => item.version === drawing.currentVersion
    )
    if (!head) throw Error(t('failed'))
    return {
      drawingId,
      version: head.version,
      name: head.fileName
    }
  }
  async history() {
    const doc = this.manager.curDocument
    const v = this.state.draft ?? (await this.resolveSource())
    const result = await (
      await request(
        '../drawings/' +
          v.drawingId +
          '?session=' +
          encodeURIComponent(this.sessionId)
      )
    ).json()
    if (doc !== this.manager.curDocument) throw Error(t('stale'))
    this.state.history = result.drawing.history
    this.state.latestVersion = result.drawing.currentVersion
  }
  async restore(version: number) {
    const item = this.state.history.find(row => row.version === version)
    if (
      this.blocked ||
      this.conflict ||
      !item ||
      this.state.command ||
      this.state.reviewing
    )
      throw Error(t('failed'))
    if (!this.state.draft) await this.enter(false)
    const d = this.state.draft!
    const bytes = await (
      await request(this.fileUrl({ ...d, version }))
    ).arrayBuffer()
    await this.replaceDocument(
      bytes,
      item.fileName,
      workspaceText('restore') + ' · V' + version,
      false
    )
  }
  async available(name: string) {
    return (
      await (
        await request('../drawings/check-name', {
          sessionId: this.sessionId,
          name
        })
      ).json()
    ).available as boolean
  }
  private fileUrl(v: Version) {
    return (
      '../drawings/' +
      v.drawingId +
      '/versions/' +
      v.version +
      '?session=' +
      encodeURIComponent(this.sessionId)
    )
  }
  private setEditing(editing: boolean) {
    const doc = this.state.draft!.doc
    if (this.manager.curDocument !== doc) throw Error(t('failed'))
    doc.switchEditingMode(editing ? AcEdOpenMode.Write : AcEdOpenMode.Review)
    this.state.editing = editing
    this.manager.events.documentActivated.dispatch({ doc, mode: doc.openMode })
  }
  finish() {
    if (!this.state.draft || this.state.command || this.state.reviewing) return
    this.setEditing(false)
    this.backup()
  }
  async enter(
    editing = true,
    keepView = false,
    recovery?: { drawingId: string; version: number }
  ) {
    if (this.blocked && !this.recovering) throw Error(t('stale'))
    if (this.state.draft) {
      if (editing) await this.refreshLock()
      if (this.blocked) throw Error(t('stale'))
      if (!this.conflict) {
        this.setEditing(editing)
        return
      }
      if (this.state.dirty || keepView) throw Error(t('conflict'))
      await this.close()
    }
    const original = this.manager.curDocument
    let v = await this.resolveSource(false, keepView)
    if (recovery && recovery.drawingId !== v.drawingId) throw Error(t('stale'))
    if (recovery && recovery.version !== v.version) {
      const { drawing } = await (
        await request(
          '../drawings/' +
            v.drawingId +
            '?session=' +
            encodeURIComponent(this.sessionId)
        )
      ).json()
      const base = drawing.history.find(
        (item: Version) => item.version === recovery.version
      )
      if (!base) throw Error(t('stale'))
      v = { drawingId: v.drawingId, version: base.version, name: base.fileName }
    }
    if (this.manager.curDocument !== original) throw Error(t('stale'))
    const id = this.ids.get(original)!
    const source = this.sources.get(id)!
    if (!keepView) await this.manager.commandManager.cancelActive()
    const tm = original.database.transactionManager
    const matches =
      id === 'version:' + v.drawingId + ':' + v.version ||
      (source.path
        ? !!v.sha256 && v.sha256 === (await this.sourceFingerprint(original))
        : !id.startsWith('version:') && v.version === 1)
    if (this.manager.curDocument !== original) return
    const reuse =
      matches &&
      original.openMode === AcEdOpenMode.Review &&
      !tm.hasTransaction() &&
      !tm.canUndo() &&
      !tm.canRedo()
    if (!reuse) {
      if (keepView) throw Error(t('stale'))
      const bytes = await (await request(this.fileUrl(v))).arrayBuffer()
      const fingerprint = acapDrawingDigest(new Uint8Array(bytes)).catch(
        () => undefined
      )
      const options = await this.manager.resolveOpenDocumentDefaults()
      if (this.manager.curDocument !== original) return
      if (
        !(await acapOpenDrawing(this.manager, v.name, bytes, {
          ...options,
          mode: editing ? AcEdOpenMode.Write : AcEdOpenMode.Review
        }))
      )
        throw Error(t('failed'))
      this.quoteSources.set(this.manager.curDocument, fingerprint)
    }
    const doc = this.manager.curDocument
    if (!keepView) this.manager.curView.selectionSet.clear()
    const draft = {
      ...v,
      doc,
      baselineLayer: doc.database.clayer
    }
    Object.assign(this.state, {
      draft,
      title: v.name,
      version: v.version,
      latestVersion: v.version,
      sourceDrawingId: v.drawingId,
      dirty: false
    })
    if (!reuse) this.changed(doc, v, undefined, true)
    this.mutated = false
    this.savedPosition = 0
    this.state.operations = []
    this.state.position = 0
    this.token = undefined
    this.bind(draft)
    const state = v.quoteState
    if (keepView && state && state.version === v.version) {
      this.state.locked = state.locked
      this.state.own = !!state.taskId
      this.state.offline = state.revision != null
    } else await this.refreshLock()
    if (!keepView) this.setEditing(editing && !this.blocked && !this.conflict)
  }
  private bind(draft: Draft) {
    const { doc } = draft
    const state = this.state
    const db = doc.database
    doc.editPolicy = {
      get allowDirectEditing() {
        return (
          state.editing &&
          !state.reviewing &&
          !state.busy &&
          state.latestVersion <= state.version &&
          !state.locked &&
          !state.sending &&
          !state.offline &&
          !state.pendingReceipt &&
          !state.confirming
        )
      },
      allowCommand: name => {
        if (state.busy || state.reviewing) return false
        if (this.blocked) return this.readCommand(name)
        if (this.conflict && name !== 'undo' && name !== 'redo')
          return this.readCommand(name)
        const target = this.boundary(name)
        if (!target) return canEditDrawing(name)
        // Activation cancels the current command. Wait until the command dispatcher returns.
        setTimeout(() => {
          if (
            this.boundary(name) === target &&
            state.draft === draft &&
            !this.blocked &&
            !state.reviewing &&
            !state.command
          )
            void this.switchHistory(name, target)
        }, 0)
        return false
      },
      filterSelection: (ids: AcDbObjectId[]) =>
        !state.editing
          ? ids
          : ids.filter(id => {
              const entity = db.tables.blockTable.getEntityById(id)
              return entity && acapWritableLayer(db, entity.layer)
            }),
      prepareEntity: (entity: AcDbEntity) => {
        if (!acapWritableLayer(db, db.clayer)) throw Error(t('choose'))
        entity.layer = db.clayer
      }
    }
    const events = this.manager.editor.events
    const start = ({ command }: { command: { globalName: string } }) => {
      this.state.command = command.globalName.toLowerCase()
      this.state.status = ''
      this.mutated = false
    }
    const mark = () => {
      if (!this.exporting) this.cachedBackup = undefined
      if (
        (!state.editing &&
          state.command !== 'undo' &&
          state.command !== 'redo') ||
        state.reviewing ||
        this.exporting ||
        this.applying ||
        this.manager.curDocument !== doc ||
        this.mutated
      )
        return
      this.quote.cache = undefined
      this.mutated = true
    }
    // An outer undo mark can emit many entity events. Only publish once the
    // command/service has actually committed, never during abort or export.
    const committed = () => {
      if (
        !this.mutated ||
        this.applying ||
        this.manager.curDocument !== doc ||
        this.state.draft !== draft
      )
        return
      this.mutated = false
      this.record(state.command || 'direct')
    }
    const applied = ({
      database,
      direction
    }: {
      database: typeof db
      direction: 'undo' | 'redo'
    }) => {
      if (
        database !== db ||
        this.manager.curDocument !== doc ||
        state.draft !== draft ||
        state.reviewing ||
        this.applying ||
        this.exporting
      )
        return
      this.mutated = false
      this.record(direction)
    }
    const end = () => {
      this.state.command = ''
      this.mutated = false
      if (this.updateAfterCommand) {
        this.updateAfterCommand = false
        this.update()
      }
      this.render()
    }
    const dbEvents = doc.database.events
    const changes = [
      dbEvents.entityAppended,
      dbEvents.entityModified,
      dbEvents.entityErased,
      dbEvents.layerAppended,
      dbEvents.layerErased,
      dbEvents.layerModified,
      dbEvents.dictObjetSet,
      dbEvents.dictObjectErased
    ]
    for (const event of changes) event.addEventListener(mark)
    eventBus.on('session-db-edit-committed', committed)
    eventBus.on('session-db-history-applied', applied)
    events.commandWillStart.addEventListener(start)
    events.commandEnded.addEventListener(end)
    this.detach = () => {
      this.updateAfterCommand = false
      for (const event of changes) event.removeEventListener(mark)
      eventBus.off('session-db-edit-committed', committed)
      eventBus.off('session-db-history-applied', applied)
      events.commandWillStart.removeEventListener(start)
      events.commandEnded.removeEventListener(end)
      doc.editPolicy = undefined
    }
  }
  private retained = new Set<AcApDocument>()
  private useDocument(doc: AcApDocument) {
    const draft = this.state.draft!
    const old = draft.doc
    const id = this.ids.get(old)!
    this.detach?.()
    this.retained.add(old)
    this.retained.delete(doc)
    this.ids.delete(old)
    this.ids.set(doc, id)
    draft.doc = doc
    this.bind(draft)
    this.state.command = ''
    this.mutated = false
  }
  async replace(bytes: ArrayBuffer, label: string) {
    const draft = this.state.draft!
    const before = draft.doc
    if (
      this.blocked ||
      this.conflict ||
      !this.state.editing ||
      this.manager.curDocument !== before ||
      this.state.command ||
      this.state.busy ||
      [...before.database.tables.layerTable.newIterator()].some(
        layer => layer.isLocked
      )
    )
      throw Error(t('failed'))
    this.state.busy = true
    try {
      await this.replaceDocument(bytes, 'proposal.dxf', label, true)
    } finally {
      this.state.busy = false
    }
  }
  // Keep the previous document and its native undo records on the other side of the swap.
  private async replaceDocument(
    bytes: ArrayBuffer,
    name: string,
    label: string,
    ai: boolean
  ) {
    const before = this.state.draft!.doc
    if (
      this.manager.curDocument !== before ||
      before.database.transactionManager.hasTransaction()
    )
      throw Error(t('failed'))
    const options = await this.manager.resolveOpenDocumentDefaults()
    if (
      !(await acapOpenDrawing(this.manager, name, bytes, {
        ...options,
        mode: ai ? AcEdOpenMode.Write : AcEdOpenMode.Review
      }))
    )
      throw Error(t('failed'))
    const after = this.manager.curDocument
    this.useDocument(after)
    this.record(ai ? 'ai' : 'restore', label, { before, after })
    this.setEditing(ai)
    if (!ai && !this.recovering) await this.backup()
  }
  boundary(direction: string) {
    const s = this.state
    return direction === 'undo'
      ? s.operations[s.position - 1]?.swap?.before
      : direction === 'redo'
        ? s.operations[s.position]?.swap?.after
        : undefined
  }
  private async switchHistory(direction: string, doc: AcApDocument) {
    await this.run(async () => {
      if (!(await this.manager.activateDocument(doc))) throw Error(t('failed'))
      this.useDocument(doc)
      this.record(direction)
      this.setEditing(this.state.editing)
    })
  }
  private record(
    command: string,
    label?: string,
    swap?: { before: AcApDocument; after: AcApDocument }
  ) {
    const s = this.state
    if (command === 'undo') s.position = Math.max(0, s.position - 1)
    else if (command === 'redo')
      s.position = Math.min(s.operations.length, s.position + 1)
    else {
      if (s.position < this.savedPosition) this.savedPosition = -1
      s.operations = [
        ...s.operations.slice(0, s.position),
        {
          swap,
          time: Date.now(),
          ai: command === 'ai',
          label:
            label ??
            (command === 'direct'
              ? workspaceText('manual')
              : command.toUpperCase())
        }
      ]
      s.position++
    }
    this.hash = undefined
    this.quote.cache = undefined
    this.cachedBackup = undefined
    s.dirty = s.position !== this.savedPosition
    if (!s.dirty) {
      s.backupFailed = false
      if (s.status === t('backupFailed')) s.status = ''
    }
    s.snapshotId = s.dirty ? newRevision() : undefined
    if (s.command) this.updateAfterCommand = true
    else this.update()
    this.token = undefined
    if (this.recovering) return
    if (s.dirty) this.recovery.schedule(() => this.backup())
    else if (s.draft) void this.recovery.clear(s.draft)
  }
  async jump(target: number) {
    const s = this.state
    if (
      this.blocked ||
      s.busy ||
      s.command ||
      s.reviewing ||
      !s.draft ||
      target < 0 ||
      target > s.operations.length
    )
      return
    while (s.position !== target && !this.blocked && !s.busy && !s.reviewing) {
      const before = s.position
      const direction = target < before ? 'undo' : 'redo'
      const doc = this.boundary(direction)
      if (doc) await this.switchHistory(direction, doc)
      else await this.manager.executeCommandString(direction)
      if (before === s.position) break
    }
  }
  async confirm(
    groups: ChangeGroup[],
    summary: string,
    claim: {
      token: string
      hash: string
      expires: number
      diff: {
        before?: { id: string; type: string; layer: string; bounds?: number[] }
      }[]
    },
    candidateId: string,
    taskId: string
  ) {
    const s = this.state,
      d = s.draft!
    if (
      !s.confirming ||
      this.conflict ||
      !s.snapshotId ||
      s.pendingReceipt ||
      !claim.token ||
      s.offline ||
      s.locked ||
      s.sending ||
      this.hash !== claim.hash ||
      Date.now() >= claim.expires ||
      this.live.getDocument() !== d.doc ||
      this.manager.commandManager.activeCommand
    )
      throw Error(t('stale'))
    for (const { before } of claim.diff) {
      if (!before) continue
      const e = d.doc.database.tables.blockTable.getEntityById(before.id)
      if (!e || !acapMatchesGeometry(acapGeometryInfo(e), before))
        throw Error(t('stale'))
    }
    const previous = s.snapshotId
    this.setEditing(true)
    if (Date.now() >= claim.expires || s.snapshotId !== previous)
      throw Error(t('stale'))
    this.commit(groups, summary, true)
    s.pendingReceipt = {
      taskId,
      candidateId,
      token: claim.token,
      previous,
      beforeHash: claim.hash,
      groups: groups.map(g => g.groupId),
      revision: s.snapshotId
    }
    await this.backup()
  }
  async reconcile() {
    const s = this.state,
      p = s.pendingReceipt
    if (!p) return true
    if (p.revision !== s.snapshotId) return false
    const url = '../tasks/' + encodeURIComponent(p.taskId)
    try {
      const result = await (
        await request(url + '/receipt', { ...p, sessionId: this.sessionId })
      ).json()
      if (result.status !== 'applied') throw Error(t('uncertain'))
    } catch {
      const check = await request(
        url + '?session=' + encodeURIComponent(this.sessionId)
      )
        .then(r => r.json())
        .catch(() => undefined)
      if (
        !check?.task?.rounds.some(
          (r: {
            candidates: {
              candidateId: string
              receipt?: { revision: string }
            }[]
          }) =>
            r.candidates.some(
              c =>
                c.candidateId === p.candidateId &&
                c.receipt?.revision === p.revision
            )
        )
      ) {
        s.status = t('uncertain')
        return false
      }
    }
    if (p !== s.pendingReceipt || p.revision !== s.snapshotId) return false
    this.confirmed = p.revision
    s.pendingReceipt = undefined
    s.offline = false
    s.locked = false
    s.status = s.backupFailed ? t('backupFailed') : ''
    this.broadcast()
    return true
  }
  commit(groups: ChangeGroup[], summary: string, claimed = false) {
    const { draft, busy, command } = this.state
    if (
      (this.tracked && !claimed) ||
      this.conflict ||
      !this.state.confirming ||
      this.state.pendingReceipt ||
      this.state.locked ||
      this.state.sending ||
      this.state.offline ||
      !this.state.editing ||
      !draft ||
      busy ||
      command ||
      this.manager.curDocument !== draft.doc
    )
      throw Error(t('failed'))
    this.applying = true
    try {
      const label = summary || workspaceText('ai')
      // Only this synchronous proposal transaction bypasses the direct-edit policy.
      acapCommitProposal(draft.doc.database, groups, label)
      getSessionUndo().recordDb()
      acapNotifyUndoStackChanged()
      this.record('ai', label)
    } finally {
      this.applying = false
    }
  }
  async leave() {
    if (this.state.busy || this.state.confirming || this.state.command)
      return false
    const draft = this.state.draft
    if (!draft) return true
    const keep = async () => {
      await this.sync
      if (
        !(await this.backup()) ||
        this.state.command ||
        this.state.draft !== draft ||
        draft.doc.database.transactionManager.hasTransaction()
      )
        return false
      // Keep the backed-up draft intact until the destination has rendered.
      // If navigation fails, the same document and history remain editable.
      return true
    }
    if (!this.state.dirty && (this.blocked || (this.tracked && !!this.hash)))
      return keep()
    let kept = false
    await this.run(async () => {
      if (this.state.dirty) {
        const choice = await new Promise<ExitChoice>(resolve => {
          this.state.confirmExit = resolve
        })
        this.state.confirmExit = undefined
        if (choice === 'cancel') return
        if (choice === 'keep') {
          kept = await keep()
          return
        }
        if (this.blocked) return
        if (choice === 'save') {
          await this.save()
          if (this.state.dirty) return
        }
      }
      await this.close()
    })
    return kept || !this.state.draft
  }
  async finishNavigation() {
    const s = this.state
    const draft = s.draft
    if (!draft || this.manager.curDocument === draft.doc) return
    this.detach?.()
    this.detach = undefined
    // The attachment ID belongs to the saved drawing. Reusing a mutable
    // session under that ID would make "discard recovery" show its edits.
    if (s.dirty || s.operations.length) this.retained.add(draft.doc)
    else draft.doc.switchEditingMode(AcEdOpenMode.Review)
    this.reset()
    await this.releaseRetained()
  }
  private async clearHistory() {
    this.state.draft!.doc.database.transactionManager.clearUndoStack()
    getSessionUndo().clear()
    getMarkupHistory().clear()
    this.state.operations = []
    this.state.position = 0
    this.state.snapshotId = undefined
    this.state.dirty = false
    this.mutated = false
    this.token = undefined
    acapNotifyUndoStackChanged()
    await this.releaseRetained()
  }
  private async releaseRetained() {
    for (const old of this.retained) await this.manager.closeDocument(old)
    this.retained.clear()
  }
  private reset() {
    this.previewId = undefined
    this.cachedBackup = undefined
    this.quote.cache = undefined
    this.token = undefined
    this.tracked = false
    this.confirmed = undefined
    this.backupId = undefined
    this.hash = undefined
    Object.assign(this.state, {
      pendingReceipt: undefined,
      backupFailed: false,
      editing: false,
      offline: false,
      sending: false,
      locked: false,
      own: false,
      snapshotId: undefined,
      draft: undefined,
      latestVersion: 0,
      sourceDrawingId: '',
      status: '',
      history: [],
      dirty: false,
      operations: [],
      position: 0
    })
  }
  async discard() {
    if (this.blocked) return
    if (this.state.draft && this.state.dirty) await this.close()
  }
  private async close() {
    const draft = this.state.draft!
    const { doc } = draft
    const keep = !this.state.dirty
    const previous = this.state.snapshotId
    if (keep) {
      this.manager.curView.selectionSet.clear()
      doc.switchEditingMode(AcEdOpenMode.Review)
      if (doc.database.tables.layerTable.getAt(draft.baselineLayer))
        doc.database.clayer = draft.baselineLayer
    } else {
      const bytes = await (await request(this.fileUrl(draft))).arrayBuffer()
      const fingerprint = acapDrawingDigest(new Uint8Array(bytes)).catch(
        () => undefined
      )
      const options = await this.manager.resolveOpenDocumentDefaults()
      if (
        !(await acapOpenDrawing(this.manager, draft.name, bytes, {
          ...options,
          mode: AcEdOpenMode.Review
        }))
      )
        throw Error(t('failed'))
      this.quoteSources.set(this.manager.curDocument, fingerprint)
      this.changed(this.manager.curDocument, draft, doc)
    }
    this.detach?.()
    this.detach = undefined
    if (!keep || previous) {
      this.state.snapshotId = undefined
      await this.recovery.clear(draft)
    }
    await this.clearHistory()
    this.update()
    await this.sync
    if (!keep) await this.manager.closeDocument(doc)
    this.reset()
    if (keep)
      this.manager.events.documentActivated.dispatch({
        doc,
        mode: doc.openMode
      })
    this.render()
  }
  async save(copyName?: string, finish = false) {
    await this.sync
    if (this.blocked || this.state.reviewing || this.state.pendingReceipt)
      throw Error(t('stale'))
    if (!copyName && !this.state.dirty) return
    if (!copyName && this.conflict) throw Error(t('conflict'))
    const d = this.state.draft!
    if (
      this.state.command ||
      d.doc.database.transactionManager.hasTransaction() ||
      d.doc !== this.manager.curDocument
    )
      throw Error(t('failed'))
    const doc = d.doc,
      version = d.version,
      revision = this.state.snapshotId,
      position = this.state.position
    const key = JSON.stringify([d.drawingId, version, copyName, revision])
    const sameDoc = () =>
      this.state.draft === d &&
      d.doc === doc &&
      this.manager.curDocument === doc &&
      d.version === version
    if (this.token?.key !== key) {
      const bytes = this.exportBytes(doc)
      const hash = await acapDrawingDigest(bytes)
      if (!sameDoc() || this.state.snapshotId !== revision || this.blocked)
        throw Error(t('stale'))
      this.token = { key, id: newRevision(), hash, bytes }
    }
    const token = this.token
    const { bytes } = token
    const payload = await snapshotPayload(bytes)
    if (
      !sameDoc() ||
      this.token !== token ||
      this.state.snapshotId !== revision ||
      this.blocked
    )
      throw Error(t('stale'))
    const last = this.state.operations[this.state.position - 1]
    const data: Version = await (
      await request('../drawings/' + d.drawingId + '/manual-save', {
        sessionId: this.sessionId,
        baseVersion: d.version,
        draftRevision: this.tracked ? this.state.snapshotId : undefined,
        copyName,
        requestId: token.id,
        contentHash: token.hash,
        summary: last?.swap && !last.ai && !copyName ? last.label : undefined,
        ...(payload.snapshotGzip
          ? { bytesGzip: payload.snapshotGzip }
          : { bytes: payload.snapshotBytes })
      })
    ).json()
    if (
      !sameDoc() ||
      (!copyName &&
        (data.drawingId !== d.drawingId || data.version !== version + 1))
    )
      throw Error(t('stale'))
    const unchanged = () =>
      sameDoc() &&
      this.token === token &&
      revision === this.state.snapshotId &&
      position === this.state.position
    if (!unchanged()) {
      this.tracked = false
      this.confirmed = undefined
      this.hash = undefined
      if (!copyName) {
        Object.assign(d, { version: data.version, name: data.name })
        this.state.version = data.version
        this.state.latestVersion = data.version
        this.state.title = data.name
        this.savedPosition = position
        this.quoteSources.set(doc, Promise.resolve(token.hash))
        this.changed(doc, data)
      }
      this.state.dirty = true
      this.state.snapshotId ??= newRevision()
      this.backupId = undefined
      if ((await this.backup()) && !copyName)
        await this.recovery.clear({ ...d, version })
      throw Error(t('stale'))
    }
    if (copyName) {
      // Open the exact published DXF as a new native document with its own database.
      const options = await this.manager.resolveOpenDocumentDefaults()
      if (!unchanged()) throw Error(t('stale'))
      if (
        !(await acapOpenDrawing(
          this.manager,
          data.name,
          new Uint8Array(bytes).buffer,
          {
            ...options,
            mode: AcEdOpenMode.Review
          }
        ))
      )
        throw Error(t('failed'))
      this.detach?.()
      this.retained.add(d.doc)
      d.doc = this.manager.curDocument
      this.bind(d)
    }
    const oldBase = { drawingId: d.drawingId, version }
    this.state.snapshotId = undefined
    this.confirmed = undefined
    this.savedPosition = 0
    this.state.backupFailed = false
    Object.assign(d, {
      drawingId: data.drawingId,
      version: data.version,
      name: data.name,
      baselineLayer: d.doc.database.clayer
    })
    Object.assign(this.state, {
      dirty: false,
      title: data.name,
      version: data.version,
      latestVersion: data.version,
      sourceDrawingId: data.drawingId,
      status: '',
      history: []
    })
    this.tracked = false
    this.hash = undefined
    // Saving in place keeps the same CAD document but replaces its source bytes.
    this.quoteSources.set(d.doc, Promise.resolve(token.hash))
    this.changed(d.doc, data)
    await this.clearHistory()
    await this.recovery.clear(oldBase)
    this.broadcast()
    if (copyName || finish) this.finish()
  }
}
