/** 图纸会话跨预览与编辑模式保留，候选预览使用隔离文档。 */
import {
  AcApDocManager,
  type AcApDocument,
  acapNotifyUndoStackChanged,
  acapRunDatabaseEdit,
  AcEdOpenMode,
  getMarkupHistory,
  getSessionUndo
} from '@mlightcad/cad-simple-viewer'
import type { AcDbEntity, AcDbObjectId } from '@mlightcad/data-model'
import { shallowReactive } from 'vue'

import { AcApDraftRecovery } from './AcApDraftRecovery.ts'
import {
  acapCommitProposal,
  acapWritableLayer,
  type ChangeGroup,
  exportDxfBytes
} from './changes.ts'
import {
  acuiManualText as t,
  acuiWorkspaceText as workspaceText
} from './locale.ts'
import { toBase64 } from './preview.ts'

interface Version {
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
    if (response.status === 409) {
      if (problem?.message === 'Filename already exists')
        throw Error(workspaceText('exists'))
      const current = problem?.details?.currentVersion
      throw Error(
        t('conflict') + (Number.isInteger(current) ? ' (V' + current + ')' : '')
      )
    }
    throw Error(
      t('failed') +
        ' (HTTP ' +
        response.status +
        ')' +
        (typeof problem?.message === 'string' ? ' · ' + problem.message : '')
    )
  }
  return response
}

/** 每个 iframe 只管理一个活动草稿；文档切换前由调用方等待 leave。 */
export class ManualEditor {
  readonly state = shallowReactive({
    draft: undefined as Draft | undefined,
    title: '',
    version: 1,
    busy: false,
    confirmRecovery: undefined as
      | ((restore: boolean | undefined) => void)
      | undefined,
    confirmExit: undefined as
      | ((choice: 'save' | 'discard' | 'cancel') => void)
      | undefined,
    position: 0,
    operations: [] as Array<{
      time: number
      label: string
      ai: boolean
      swap?: { before: AcApDocument; after: AcApDocument }
    }>,
    editing: false,
    reviewing: false,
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
  private backupId?: string
  private token?: { key: string; id: string }
  private applying = false
  private mutated = false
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
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.backup()
    })
    window.addEventListener('beforeunload', e => {
      if (this.state.dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    })
  }
  private backup() {
    const { draft, snapshotId, command } = this.state
    if (!draft || !snapshotId || snapshotId === this.backupId) return
    if (command || draft.doc.database.transactionManager.hasTransaction()) {
      this.recovery.schedule(() => this.backup())
      return
    }
    const id = this.ids.get(draft.doc)
    if (!id) return
    try {
      this.recovery.write(id, draft, exportDxfBytes(draft.doc.database))
      this.backupId = snapshotId
    } catch {
      this.state.status = t('backupFailed')
    }
  }

  async offerRecovery(id: string) {
    const point = await this.recovery.find(id).catch(() => undefined)
    if (
      !point ||
      this.state.draft ||
      this.ids.get(this.manager.curDocument) !== id
    )
      return
    const accept = await new Promise<boolean | undefined>(resolve => {
      this.state.confirmRecovery = resolve
    })
    this.state.confirmRecovery = undefined
    if (accept === undefined) return
    if (!accept) {
      await this.recovery.clear(point)
      return
    }
    await this.enter(false)
    const draft = this.state.draft!
    if (draft.drawingId !== point.drawingId || draft.version !== point.version)
      throw Error(t('stale'))
    await this.replaceDocument(
      new Uint8Array(point.bytes).buffer,
      'draft.dxf',
      t('recover'),
      false
    )
  }
  remember(id: string, name: string, path?: string) {
    this.sources.set(id, { name, path })
    this.render()
  }
  render() {
    const id = this.ids.get(this.manager.curDocument)
    if (!this.state.draft) {
      this.state.title = id ? (this.sources.get(id)?.name ?? '') : ''
      this.state.version = Number(id?.match(/^version:[^:]+:(\d+)$/)?.[1] ?? 1)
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
  private async resolveSource(): Promise<Version> {
    const id = this.ids.get(this.manager.curDocument)!
    const source = this.sources.get(id)!
    const known = /^version:(d-[a-f0-9]{20}):(\d+)$/.exec(id)
    if (known)
      return {
        drawingId: known[1],
        version: Number(known[2]),
        name: source.name
      }
    const result = await (
      await request('../drawings/manual-start', {
        sessionId: this.sessionId,
        name: source.name,
        verifyContent: this.fingerprints.has(this.manager.curDocument),
        source: source.path ? { path: source.path } : { attachmentId: id }
      })
    ).json()
    if (result.currentVersion === result.version && result.version)
      return result
    // 兼容仍固定返回 V1 的旧宿主，读取实际版本及其文件格式。
    const { drawing } = await (
      await request(
        '../drawings/' +
          result.drawingId +
          '?session=' +
          encodeURIComponent(this.sessionId)
      )
    ).json()
    const head = drawing.history.find(
      (item: Version) => item.version === drawing.currentVersion
    )
    if (!head) throw Error(t('failed'))
    return {
      drawingId: result.drawingId,
      version: head.version,
      name: head.fileName
    }
  }
  async history() {
    const v = this.state.draft ?? (await this.resolveSource())
    const result = await (
      await request(
        '../drawings/' +
          v.drawingId +
          '?session=' +
          encodeURIComponent(this.sessionId)
      )
    ).json()
    this.state.history = result.drawing.history
  }
  async restore(version: number) {
    const item = this.state.history.find(row => row.version === version)
    if (!item || this.state.command || this.state.reviewing)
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
  async enter(editing = true) {
    if (this.state.draft) {
      this.setEditing(editing)
      return
    }
    const original = this.manager.curDocument
    const v = await this.resolveSource()
    const id = this.ids.get(original)!
    const source = this.sources.get(id)!
    await this.manager.commandManager.cancelActive()
    const tm = original.database.transactionManager
    const matches =
      id === 'version:' + v.drawingId + ':' + v.version ||
      (source.path
        ? !!v.sha256 && v.sha256 === (await this.fingerprints.get(original))
        : v.version === 1)
    if (this.manager.curDocument !== original) return
    const reuse =
      matches &&
      original.openMode === AcEdOpenMode.Review &&
      !tm.hasTransaction() &&
      !tm.canUndo() &&
      !tm.canRedo()
    if (!reuse) {
      const bytes = await (await request(this.fileUrl(v))).arrayBuffer()
      const options = await this.manager.resolveOpenDocumentDefaults()
      if (this.manager.curDocument !== original) return
      if (
        !(await this.manager.openDocument(v.name, bytes, {
          ...options,
          mode: editing ? AcEdOpenMode.Write : AcEdOpenMode.Review
        }))
      )
        throw Error(t('failed'))
    }
    const doc = this.manager.curDocument
    this.manager.curView.selectionSet.clear()
    const draft = {
      ...v,
      doc,
      baselineLayer: doc.database.clayer
    }
    Object.assign(this.state, {
      draft,
      title: v.name,
      version: v.version,
      dirty: false
    })
    if (!reuse) this.changed(doc, v, undefined, true)
    this.mutated = false
    this.state.operations = []
    this.state.position = 0
    this.token = undefined
    this.bind(draft)
    this.setEditing(editing)
  }
  private bind(draft: Draft) {
    const { doc } = draft
    const state = this.state
    const db = doc.database
    doc.editPolicy = {
      get allowDirectEditing() {
        return state.editing && !state.reviewing && !state.busy
      },
      allowCommand: name => {
        if (state.busy || state.reviewing) return false
        const target = this.boundary(name)
        if (!target) return canEditDrawing(name)
        // Activation cancels the current command. Wait until the command dispatcher returns.
        setTimeout(() => {
          if (
            this.boundary(name) === target &&
            state.draft === draft &&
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
    // Undoing an explicitly created empty layer emits no entity event.
    const countLayers = () =>
      [...doc.database.tables.layerTable.newIterator()].length
    let previousCount: number | undefined
    const start = ({ command }: { command: { globalName: string } }) => {
      this.state.command = command.globalName.toLowerCase()
      previousCount = ['undo', 'redo'].includes(this.state.command)
        ? countLayers()
        : undefined
      this.state.status = ''
      this.mutated = false
    }
    const mark = () => {
      if (
        (!state.editing &&
          state.command !== 'undo' &&
          state.command !== 'redo') ||
        state.reviewing ||
        this.applying ||
        this.manager.curDocument !== doc ||
        this.mutated
      )
        return
      this.mutated = true
      // Palette and grip edits can commit without a command. Coalesce their events.
      if (!this.state.command)
        queueMicrotask(() => {
          if (
            this.state.draft === draft &&
            !this.state.command &&
            this.mutated
          ) {
            this.mutated = false
            this.record('direct')
          }
        })
    }
    const end = () => {
      const command = this.state.command
      if (
        this.mutated ||
        (previousCount !== undefined && previousCount !== countLayers())
      )
        this.record(command)
      previousCount = undefined
      this.state.command = ''
      this.mutated = false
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
    events.commandWillStart.addEventListener(start)
    events.commandEnded.addEventListener(end)
    this.detach = () => {
      for (const event of changes) event.removeEventListener(mark)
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
      !(await this.manager.openDocument(name, bytes, {
        ...options,
        mode: ai ? AcEdOpenMode.Write : AcEdOpenMode.Review
      }))
    )
      throw Error(t('failed'))
    const after = this.manager.curDocument
    this.useDocument(after)
    this.record(ai ? 'ai' : 'restore', label, { before, after })
    this.setEditing(ai)
    if (!ai) this.backup()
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
    s.dirty = s.position !== 0
    s.snapshotId = s.dirty
      ? Array.from(crypto.getRandomValues(new Uint8Array(16)), n =>
          n.toString(16).padStart(2, '0')
        ).join('')
      : undefined
    this.token = undefined
    if (s.dirty) this.recovery.schedule(() => this.backup())
    else if (s.draft) void this.recovery.clear(s.draft)
  }
  async jump(target: number) {
    const s = this.state
    if (
      s.busy ||
      s.command ||
      s.reviewing ||
      !s.draft ||
      target < 0 ||
      target > s.operations.length
    )
      return
    while (s.position !== target) {
      const before = s.position
      const direction = target < before ? 'undo' : 'redo'
      const doc = this.boundary(direction)
      if (doc) await this.switchHistory(direction, doc)
      else await this.manager.executeCommandString(direction)
      if (before === s.position) break
    }
  }
  commit(groups: ChangeGroup[], summary: string) {
    const { draft, busy, command } = this.state
    if (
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
      acapCommitProposal(draft.doc.database, groups, label, acapRunDatabaseEdit)
      this.record('ai', label)
    } finally {
      this.applying = false
    }
  }
  async leave() {
    if (this.state.busy) return false
    if (!this.state.draft) return true
    await this.run(async () => {
      if (this.state.command) await this.manager.commandManager.cancelActive()
      if (this.state.dirty) {
        const choice = await new Promise<'save' | 'discard' | 'cancel'>(
          resolve => {
            this.state.confirmExit = resolve
          }
        )
        this.state.confirmExit = undefined
        if (choice === 'cancel') return
        if (choice === 'save') await this.save()
      }
      await this.close()
    })
    return !this.state.draft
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
    for (const old of this.retained) await this.manager.closeDocument(old)
    this.retained.clear()
  }
  async discard() {
    if (this.state.draft && this.state.dirty) await this.close()
  }
  private async close() {
    const draft = this.state.draft!
    const { doc } = draft
    const keep = !this.state.dirty
    if (keep) {
      this.manager.curView.selectionSet.clear()
      doc.switchEditingMode(AcEdOpenMode.Review)
      if (doc.database.tables.layerTable.getAt(draft.baselineLayer))
        doc.database.clayer = draft.baselineLayer
    } else {
      const response = await request(this.fileUrl(draft))
      const options = await this.manager.resolveOpenDocumentDefaults()
      if (
        !(await this.manager.openDocument(
          draft.name,
          await response.arrayBuffer(),
          { ...options, mode: AcEdOpenMode.Review }
        ))
      )
        throw Error(t('failed'))
      this.changed(this.manager.curDocument, draft, doc)
    }
    this.detach?.()
    this.detach = undefined
    if (!keep) {
      this.state.snapshotId = undefined
      await this.recovery.clear(draft)
    }
    await this.clearHistory()
    if (!keep) await this.manager.closeDocument(doc)
    this.state.editing = false
    this.state.draft = undefined
    if (keep)
      this.manager.events.documentActivated.dispatch({
        doc,
        mode: doc.openMode
      })
    this.render()
  }
  snapshot() {
    const { draft, snapshotId } = this.state
    if (!draft || !snapshotId) return {}
    return {
      snapshotId,
      snapshotBytes: toBase64(exportDxfBytes(draft.doc.database))
    }
  }
  async save(copyName?: string, finish = false) {
    if (!copyName && !this.state.dirty) return
    const d = this.state.draft!
    if (
      this.state.command ||
      d.doc.database.transactionManager.hasTransaction() ||
      d.doc !== this.manager.curDocument
    )
      throw Error(t('failed'))
    const key = JSON.stringify([d.drawingId, d.version, copyName])
    if (this.token?.key !== key)
      this.token = {
        key,
        id: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
      }
    const bytes = exportDxfBytes(d.doc.database)
    const last = this.state.operations[this.state.position - 1]
    const data: Version = await (
      await request('../drawings/' + d.drawingId + '/manual-save', {
        sessionId: this.sessionId,
        baseVersion: d.version,
        copyName,
        requestId: this.token.id,
        summary: last?.swap && !last.ai && !copyName ? last.label : undefined,
        bytes: toBase64(bytes)
      })
    ).json()
    if (copyName) {
      // Open the exact published DXF as a new native document with its own database.
      const options = await this.manager.resolveOpenDocumentDefaults()
      if (
        !(await this.manager.openDocument(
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
    this.state.snapshotId = undefined
    await this.recovery.clear(d)
    Object.assign(d, {
      drawingId: data.drawingId,
      version: data.version,
      name: data.name,
      baselineLayer: d.doc.database.clayer
    })
    Object.assign(this.state, {
      dirty: false,
      title: data.name,
      version: data.version
    })
    this.changed(d.doc, data)
    await this.clearHistory()
    if (copyName || finish) this.finish()
  }
}
