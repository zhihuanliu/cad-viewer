/** 隔离手工编辑草稿；普通附件和候选预览始终使用各自的文档。 */
import {
  AcApDocManager,
  type AcApDocument,
  AcEdOpenMode
} from '@mlightcad/cad-simple-viewer'
import type { AcDbEntity, AcDbObjectId } from '@mlightcad/data-model'
import { ElMessageBox } from 'element-plus'
import { shallowReactive } from 'vue'

import { exportDxfBytes } from './changes.ts'
import { manualText as t } from './manual-labels.ts'
import { toBase64 } from './preview.ts'
import { workspaceText } from './workspace-labels.ts'

interface Version {
  sha256?: string
  drawingId: string
  version: number
  name: string
}
interface Draft extends Version {
  doc: AcApDocument
  original: AcApDocument
  saved: boolean
  baselineLayer: string
}
export const defaultLayer = '手工修改'
// 与功能区共享可写命令，避免显示可点击但会被单层策略拒绝的工具。
const drawingCommands = new Set([
  'line',
  'circle',
  'rectang',
  'pline',
  'move',
  'erase',
  'rotate',
  'copy'
])

/** 仅允许已接入草稿图层保护的绘图命令。 */
export function canEditDrawing(name: string) {
  return drawingCommands.has(name)
}

const editable = (layer: {
  isOff: boolean
  isFrozen: boolean
  isLocked: boolean
}) => !layer.isOff && !layer.isFrozen && !layer.isLocked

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
    dirty: false,
    command: '',
    status: '',
    layer: '',
    revision: 0,
    skipped: 0,
    history: [] as Array<{
      version: number
      fileName: string
      origin: 'upload' | 'manual' | 'restore' | 'ai'
      summary: string
      adoptedAt: string
    }>
  })
  private token?: { key: string; id: string }
  private automaticLayer = ''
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
      restoredFrom?: AcApDocument
    ) => void
  ) {
    window.addEventListener('beforeunload', e => {
      if (this.state.dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    })
    window.addEventListener(
      'contextmenu',
      e => {
        if (this.state.draft) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
      },
      true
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
    this.state.revision++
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
      original,
      doc,
      saved: false,
      baselineLayer: doc.database.clayer
    }
    Object.assign(this.state, {
      draft,
      title: v.name,
      version: v.version,
      dirty: false,
      layer: '',
      skipped: 0
    })
    this.position = this.savedPosition = 0
    this.automaticLayer = ''
    this.token = undefined
    const selection = this.manager.curView.selectionSet
    const policy = {
      allowCommand: (name: string) => {
        if (this.state.busy) return false
        if (
          name.startsWith('markup') ||
          name.startsWith('measure') ||
          [
            'clearmarkups',
            'clearmeasurements',
            'about',
            'options',
            'pan',
            'zoom',
            'zoomextents',
            'undo',
            'redo',
            'select',
            'osnap',
            'ortho',
            'grid',
            'snap'
          ].includes(name)
        )
          return true
        if (!canEditDrawing(name)) return false
        if (
          this.manager.curView.activeLayoutBtrId !==
          this.manager.curView.modelSpaceBtrId
        ) {
          this.state.status = t('model')
          return false
        }
        if (
          !this.state.layer &&
          ['move', 'erase', 'rotate', 'copy'].includes(name)
        ) {
          this.state.status = t('choose')
          return false
        }
        return true
      },
      filterSelection: (ids: AcDbObjectId[]) => {
        const db = doc.database
        const layer = db.tables.layerTable.getAt(this.state.layer)
        const valid = ids.filter(id => {
          const entity = db.tables.blockTable.getEntityById(id)
          return (
            layer &&
            editable(layer) &&
            entity?.layer === layer.name &&
            entity.ownerId === this.manager.curView.modelSpaceBtrId
          )
        })
        if (ids.length > valid.length)
          this.state.skipped = ids.length - valid.length
        return valid
      },
      prepareEntity: (entity: AcDbEntity) => {
        const table = doc.database.tables.layerTable
        let name = this.state.layer
        if (!name) {
          name = defaultLayer
          for (let i = 2; table.getAt(name); i++) name = defaultLayer + '-' + i
          if (!doc.layerService.makeLayer(name)) throw Error(t('failed'))
          this.automaticLayer = name
          this.state.layer = name
        }
        const layer = table.getAt(name)
        if (!layer || !editable(layer)) throw Error(t('choose'))
        entity.layer = name
      }
    }
    doc.editPolicy = policy
    selection.filterIds = policy.filterSelection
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
      this.mutated = true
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
      dbEvents.layerAppended
    ]
    for (const event of changes) event.addEventListener(mark)
    events.commandWillStart.addEventListener(start)
    events.commandEnded.addEventListener(end)
    this.detach = () => {
      for (const event of changes) event.removeEventListener(mark)
      events.commandWillStart.removeEventListener(start)
      events.commandEnded.removeEventListener(end)
      selection.filterIds = undefined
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
    const d = this.state.draft!
    if (command === 'undo') this.position--
    else {
      if (command !== 'redo' && this.savedPosition > this.position)
        this.savedPosition = -1
      this.position++
    }
    const table = d.doc.database.tables.layerTable
    if (this.state.layer && !table.getAt(this.state.layer))
      this.state.layer = ''
    if (
      command === 'redo' &&
      !this.state.layer &&
      this.automaticLayer &&
      table.getAt(this.automaticLayer)
    )
      this.state.layer = this.automaticLayer
    this.state.dirty = this.position !== this.savedPosition
    this.token = undefined
    this.state.revision++
  }
  choose(name: string) {
    const d = this.state.draft!
    const table = d.doc.database.tables.layerTable
    if (!name && this.automaticLayer && table.getAt(this.automaticLayer))
      name = this.automaticLayer
    const layer = table.getAt(name)
    if (name && (!layer || !editable(layer))) return
    this.manager.curView.selectionSet.clear()
    this.state.skipped = 0
    this.state.status = ''
    this.state.layer = name
    if (name) d.doc.database.clayer = name
    this.render()
  }
  createLayer(name: string) {
    const doc = this.state.draft!.doc
    if (
      doc.database.tables.layerTable.getAt(name) ||
      !doc.layerService.makeLayer(name)
    )
      throw Error(t('failed'))
    this.record('layer')
    this.choose(name)
  }
  async leave() {
    if (this.state.busy) return false
    if (!this.state.draft) return true
    if (this.state.command) await this.manager.commandManager.cancelActive()
    if (this.state.dirty) {
      try {
        await ElMessageBox.confirm(t('discard'), t('exit'), {
          type: 'warning',
          closeOnClickModal: false,
          customClass: 'et-confirm'
        })
      } catch {
        return false
      }
    }
    await this.run(() => this.close())
    return !this.state.draft
  }
  private async close() {
    const draft = this.state.draft!
    const { doc } = draft
    const shared = doc === draft.original
    const keep = !this.state.dirty && (shared || draft.saved)
    if (keep) {
      // Never expose an edit session's undo records in Review or in a later draft.
      this.manager.curView.selectionSet.clear()
      doc.switchEditingMode(AcEdOpenMode.Review)
      doc.database.clayer = draft.baselineLayer
      doc.database.transactionManager.clearUndoStack()
    } else if (draft.saved || shared) {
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
    } else await this.manager.activateDocument(draft.original)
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
    if (this.state.command || d.doc !== this.manager.curDocument)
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
      baselineLayer: d.doc.database.clayer,
      saved: true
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
