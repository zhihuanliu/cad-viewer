/** Isolated read-only preview. Only confirmed operations reach the live drawing. */
import type { AcApDocManager, AcApDocument } from '@mlightcad/cad-simple-viewer'
import { AcEdOpenMode } from '@mlightcad/cad-simple-viewer'
import { AcGeBox2d, AcGePoint2d } from '@mlightcad/data-model'

import { validateChangeGroups } from '../host/change-schema.ts'
import type { ChangeGroup } from './changes.ts'
import { applyChanges } from './changes.ts'
import { acapOpenDrawing } from './open.ts'

/** 预览会话共享的文档缓存与文档→会话身份映射。 */
interface PreviewContext {
  manager: AcApDocManager
  documents: Map<string, unknown>
  attachmentIds: WeakMap<object, string>
}

/** 底稿版本信息,供每次取舍重建独立副本。 */
interface Baseline {
  bytes: ArrayBuffer
  fileName: string
  drawingId: string
  candidateId: string
}

export class CadPreviewSession {
  private manager: AcApDocManager
  private documents: Map<string, unknown>
  private attachmentIds: WeakMap<object, string>
  private baseline!: Baseline
  private doc: AcApDocument | null = null
  private attachmentId: string | null = null
  private changes: ChangeGroup[] = []
  private acceptedGroupIds: string[] = []
  private hasPreview = false
  private exportable = false
  private modifiedCopy = false
  private clearOverlay?: () => void
  private boxes: {
    min: { x: number; y: number }
    max: { x: number; y: number }
    color: string
    dashed: boolean
  }[] = []
  locate() {
    if (!this.active || !this.boxes.length) return
    const x = this.boxes.flatMap(b => [b.min.x, b.max.x])
    const y = this.boxes.flatMap(b => [b.min.y, b.max.y])
    const pad =
      Math.max(
        1,
        Math.max(...x) - Math.min(...x),
        Math.max(...y) - Math.min(...y)
      ) * 0.12
    this.manager.curView.zoomTo(
      new AcGeBox2d(
        new AcGePoint2d(Math.min(...x) - pad, Math.min(...y) - pad),
        new AcGePoint2d(Math.max(...x) + pad, Math.max(...y) + pad)
      ),
      1.2
    )
  }
  private highlight() {
    const view = this.manager.curView
    const canvas = document.createElement('canvas')
    canvas.style.cssText =
      'position:absolute;inset:0;pointer-events:none;width:100%;height:100%'
    view.container.append(canvas)
    let frame = 0
    const draw = () => {
      frame = 0
      if (canvas.width !== view.canvas.clientWidth)
        canvas.width = view.canvas.clientWidth
      if (canvas.height !== view.canvas.clientHeight)
        canvas.height = view.canvas.clientHeight
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      for (const { min, max, color, dashed } of this.boxes) {
        const a = view.worldToScreen(min),
          b = view.worldToScreen(max)
        ctx.strokeStyle = color
        ctx.lineWidth = 3
        ctx.setLineDash(dashed ? [7, 5] : [])
        ctx.strokeRect(
          Math.min(a.x, b.x) - 3,
          Math.min(a.y, b.y) - 3,
          Math.abs(a.x - b.x) + 6,
          Math.abs(a.y - b.y) + 6
        )
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    view.events.viewChanged.addEventListener(schedule)
    const observer = new ResizeObserver(schedule)
    observer.observe(view.canvas)
    this.clearOverlay = () => {
      observer.disconnect()
      canvas.remove()
      view.events.viewChanged.removeEventListener(schedule)
      cancelAnimationFrame(frame)
    }
    draw()
  }

  constructor({ manager, documents, attachmentIds }: PreviewContext) {
    this.manager = manager
    this.documents = documents
    this.attachmentIds = attachmentIds
  }

  get active() {
    return Boolean(this.doc && this.manager.curDocument === this.doc)
  }

  /** 打开底稿版本的隔离工作副本(Review 模式),不触碰原文档。 */
  async open({
    drawingId,
    baselineVersion,
    snapshotTask,
    fileName,
    candidateId,
    changes
  }: {
    drawingId: string
    baselineVersion: number
    snapshotTask?: string
    fileName: string
    candidateId: string
    changes: ChangeGroup[]
  }) {
    if (this.doc) await this.close()
    if (!validateChangeGroups(changes).ok) throw Error('Invalid preview')
    this.changes = changes
    const response = await fetch(
      snapshotTask
        ? `../tasks/${encodeURIComponent(snapshotTask)}/snapshot?session=${encodeURIComponent(new URLSearchParams(location.search).get('session') ?? '')}`
        : `../drawings/${encodeURIComponent(drawingId)}/versions/${baselineVersion}?session=${encodeURIComponent(
            new URLSearchParams(location.search).get('session') ?? ''
          )}`,
      { cache: 'no-store' }
    )
    if (!response.ok) throw new Error(`baseline HTTP ${response.status}`)
    this.baseline = {
      bytes: await response.arrayBuffer(),
      fileName,
      drawingId,
      candidateId
    }
    return this.openCopy()
  }

  /** CAD 导入会转移缓冲区,每次取舍都从原始字节创建独立副本。 */
  private async openCopy() {
    if (this.doc) await this.close()
    const { bytes, fileName, drawingId, candidateId } = this.baseline
    const options = await this.manager.resolveOpenDocumentDefaults()
    const opened = await acapOpenDrawing(
      this.manager,
      fileName,
      bytes.slice(0),
      {
        ...options,
        mode: AcEdOpenMode.Review
      }
    )
    if (!opened) throw new Error('working copy could not be opened')
    this.modifiedCopy = false
    this.hasPreview = false
    this.exportable = false
    this.doc = this.manager.curDocument
    this.attachmentId = `work:${drawingId}:${candidateId}`
    this.documents.set(this.attachmentId, this.doc)
    this.attachmentIds.set(this.doc, this.attachmentId)
    return this.attachmentId
  }

  /** 取舍只能改变当前候选的组选择，不能替换方案内容。 */
  async apply(
    candidateId: string,
    acceptedGroupIds = this.changes.map(group => group.groupId),
    before = false
  ) {
    this.exportable = false
    const ids = new Set(this.changes.map(group => group.groupId))
    if (
      !this.active ||
      candidateId !== this.baseline.candidateId ||
      new Set(acceptedGroupIds).size !== acceptedGroupIds.length ||
      acceptedGroupIds.some(id => !ids.has(id))
    )
      throw Error('Invalid preview selection')
    const view = this.manager.curView
    const camera =
      this.hasPreview && view.isPlanView()
        ? { center: view.center, zoom: view.internalCamera.zoom }
        : null
    this.clearOverlay?.()
    this.clearOverlay = undefined
    if (this.modifiedCopy) {
      // Only the disposable review copy owns this undo mark.
      let restored = false
      try {
        restored = this.doc!.database.transactionManager.undo()
      } catch {
        /* Reimport the immutable bytes if undo cannot restore this copy. */
      }
      if (!restored) {
        await this.openCopy()
        if (camera) this.manager.curView.flyTo(camera.center, camera.zoom)
      }
    }
    this.modifiedCopy = false

    this.acceptedGroupIds = acceptedGroupIds
    this.hasPreview = true
    this.boxes = []
    const table = this.doc!.database.tables.blockTable
    const mark = (id: string, color: string, dashed = false) => {
      const box = table.getEntityById(id)?.geometricExtents
      if (
        !box ||
        ![box.min.x, box.min.y, box.max.x, box.max.y].every(Number.isFinite)
      )
        return
      this.boxes.push({
        min: { x: box.min.x, y: box.min.y },
        max: { x: box.max.x, y: box.max.y },
        color,
        dashed
      })
    }
    const ops = this.changes
      .filter(g => acceptedGroupIds.includes(g.groupId))
      .flatMap(g => g.ops)
    for (const op of ops)
      for (const id of op.objectIds ?? [])
        mark(id, op.op === 'erase' ? '#ef4444' : '#f59e0b', true)
    const tx = this.doc!.database.transactionManager
    tx.clearUndoStack()
    tx.startUndoMark()
    let result: ReturnType<typeof applyChanges>
    try {
      result = applyChanges(
        this.doc!.database,
        this.changes,
        before ? [] : this.acceptedGroupIds
      )
    } finally {
      tx.endUndoMark()
      this.modifiedCopy = tx.canUndo()
    }
    if (!before) {
      for (const id of result.createdIds) mark(id, '#10b981')
      for (const op of ops)
        if (op.op !== 'erase')
          for (const id of op.objectIds ?? [])
            mark(id, op.op === 'setLayer' ? '#c084fc' : '#38bdf8')
    }
    if (this.boxes.length) {
      this.highlight()
      if (!camera) this.locate()
    }
    this.exportable =
      result.applied.length > 0 &&
      result.applied.length === acceptedGroupIds.length
    return {
      groups: this.changes.map(group => ({
        groupId: group.groupId,
        intent: group.intent,
        label: group.label ?? '',
        ops: (group.ops ?? []).map(op => ({
          op: op.op,
          type: op.type ?? null,
          layer: op.layer ?? null,
          count: (op.objectIds ?? []).length || null
        })),
        accepted: this.acceptedGroupIds.includes(group.groupId)
      })),
      applied: result.applied,
      failed: result.failed
    }
  }

  /** 只允许导出与用户刚确认的候选及改动组一致的副本。 */
  matchesSelection(candidateId: string, ids: string[]) {
    const accepted = new Set(this.acceptedGroupIds)
    return (
      candidateId === this.baseline.candidateId &&
      ids.length === accepted.size &&
      new Set(ids).size === ids.length &&
      ids.every(id => accepted.has(id))
    )
  }

  confirms(groups: ChangeGroup[]) {
    return (
      this.active &&
      this.exportable &&
      JSON.stringify(
        this.changes.filter(group =>
          this.acceptedGroupIds.includes(group.groupId)
        )
      ) === JSON.stringify(groups)
    )
  }

  async close() {
    this.clearOverlay?.()
    this.clearOverlay = undefined
    if (this.doc) {
      const doc = this.doc
      this.attachmentIds.delete(doc)
      this.documents.delete(this.attachmentId!)
      this.doc = null
      this.attachmentId = null
      await this.manager.closeDocument(doc)
    }
  }
}

/** 浏览器端 Uint8Array → base64(split 大块防止栈溢出)。 */
export function toBase64(bytes: Uint8Array | ArrayBuffer) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const native = (source as Uint8Array & { toBase64?: () => string }).toBase64
  if (native) return native.call(source)
  // Multiple of three so only the final chunk can introduce Base64 padding.
  const chunkSize = 3 * 8192
  const encoded: string[] = []
  for (let index = 0; index < source.length; index += chunkSize) {
    encoded.push(
      btoa(String.fromCharCode(...source.subarray(index, index + chunkSize)))
    )
  }
  return encoded.join('')
}
