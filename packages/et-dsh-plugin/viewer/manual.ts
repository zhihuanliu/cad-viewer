/** 隔离手工编辑草稿；普通附件和候选预览始终使用各自的文档。 */
import {
  AcApDocManager,
  type AcApDocument,
  AcEdOpenMode
} from '@mlightcad/cad-simple-viewer'
import type { AcDbEntity, AcDbObjectId } from '@mlightcad/data-model'
import { shallowReactive } from 'vue'

import { acapWritableLayer, exportDxfBytes } from './changes.ts'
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
    confirmExit: undefined as
      | ((choice: 'save' | 'discard' | 'cancel') => void)
      | undefined,
    dirty: false,
    command: '',
    status: '',
    history: [] as Array<{
      version: number
      fileName: string
      origin: 'upload' | 'manual' | 'restore' | 'ai'
      summary: string
      adoptedAt: string
    }>
  })
  private token?: { key: string; id: string }
  private position = 0
  private savedPosition = 0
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
    window.addEventListener('beforeunload', e => {
      if (this.state.dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    })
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
  async enter() {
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
          mode: AcEdOpenMode.Write
        }))
      )
        throw Error(t('failed'))
    }
    const doc = this.manager.curDocument
    this.manager.curView.selectionSet.clear()
    if (reuse) doc.switchEditingMode(AcEdOpenMode.Write)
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
    this.position = this.savedPosition = 0
    this.token = undefined
    const state = this.state
    const db = doc.database
    doc.editPolicy = {
      get allowDirectEditing() {
        return !state.busy
      },
      allowCommand: name => !state.busy && canEditDrawing(name),
      filterSelection: (ids: AcDbObjectId[]) =>
        ids.filter(id => {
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
      if (this.manager.curDocument !== doc || this.mutated) return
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
    if (reuse)
      this.manager.events.documentActivated.dispatch({
        doc,
        mode: doc.openMode
      })
    this.render()
  }
  private record(command: string) {
    if (command === 'undo') this.position--
    else {
      if (command !== 'redo' && this.savedPosition > this.position)
        this.savedPosition = -1
      this.position++
    }
    this.state.dirty = this.position !== this.savedPosition
    this.token = undefined
  }
  async leave({ keepSelection = false } = {}) {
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
      await this.close(keepSelection)
    })
    return !this.state.draft
  }
  private async close(keepSelection: boolean) {
    const draft = this.state.draft!
    const { doc } = draft
    const keep = !this.state.dirty
    if (keep) {
      // Never expose an edit session's undo records in Review or in a later draft.
      if (!keepSelection) this.manager.curView.selectionSet.clear()
      doc.switchEditingMode(AcEdOpenMode.Review)
      doc.database.clayer = draft.baselineLayer
      doc.database.transactionManager.clearUndoStack()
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
    if (!keep) await this.manager.closeDocument(draft.doc)
    this.state.draft = undefined
    this.state.dirty = false
    if (keep)
      this.manager.events.documentActivated.dispatch({
        doc,
        mode: doc.openMode
      })
    this.render()
  }
  async save(copyName?: string, summary = '') {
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
    const data: Version = await (
      await request('../drawings/' + d.drawingId + '/manual-save', {
        sessionId: this.sessionId,
        baseVersion: d.version,
        copyName,
        summary,
        requestId: this.token.id,
        bytes: toBase64(exportDxfBytes(d.doc.database))
      })
    ).json()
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
    this.savedPosition = this.position
    this.token = undefined
    this.changed(d.doc, data)
  }
}
