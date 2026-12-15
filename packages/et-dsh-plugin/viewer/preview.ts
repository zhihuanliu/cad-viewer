/**
 * 结构化改图预览的工作副本会话(隔离、可成组取舍、可导出采用)。
 *
 * 打开底稿不可变版本的独立副本,按已接受改动组在其上重算;
 * 用户逐组取舍后导出 DXF,再通过 Host 采用接口登记版本。
 */
import type {
  AcApDocManager,
  AcApDocument,
  AcTrView2d
} from '@mlightcad/cad-simple-viewer'
import { AcEdOpenMode } from '@mlightcad/cad-simple-viewer'

import type { ChangeGroup } from './changes.ts'
import { applyChanges, exportDxfBytes } from './changes.ts'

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
  candidateId: string | undefined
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
    fileName,
    candidateId
  }: {
    drawingId: string
    baselineVersion: number
    fileName: string
    candidateId?: string
  }) {
    if (this.doc) await this.close()
    const response = await fetch(
      `../drawings/${encodeURIComponent(drawingId)}/versions/${baselineVersion}?session=${encodeURIComponent(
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
  async openCopy() {
    if (this.doc) await this.close()
    const { bytes, fileName, drawingId, candidateId } = this.baseline
    const options = await this.manager.resolveOpenDocumentDefaults()
    const opened = await this.manager.openDocument(fileName, bytes.slice(0), {
      ...options,
      mode: AcEdOpenMode.Review
    })
    if (!opened) throw new Error('working copy could not be opened')
    this.hasPreview = false
    this.exportable = false
    this.doc = this.manager.curDocument
    this.attachmentId = `work:${drawingId}:${candidateId}`
    this.documents.set(this.attachmentId, this.doc)
    this.attachmentIds.set(this.doc, this.attachmentId)
    return this.attachmentId
  }

  /** 按给定改动与已接受组在工作副本上重算。 */
  async apply(
    changes: ChangeGroup[] | null | undefined,
    acceptedGroupIds: string[] | null | undefined
  ) {
    if (this.hasPreview) await this.openCopy()
    this.changes = changes ?? []
    this.acceptedGroupIds = acceptedGroupIds ?? []
    this.exportable = false
    this.hasPreview = true
    const result = applyChanges(
      this.doc!.database,
      this.changes,
      this.acceptedGroupIds
    )
    this.exportable = !result.failed.length && !!result.applied.length
    ;(
      this.manager.curView as
        | (AcTrView2d & { zoomToFitSmart?: () => void })
        | undefined
    )?.zoomToFitSmart?.()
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

  /** 导出当前工作副本为 DXF 字节。 */
  exportBytes() {
    if (!this.active || !this.exportable)
      throw new Error('No successful preview to export')
    return exportDxfBytes(this.doc!.database)
  }

  async close() {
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
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < source.length; index += chunkSize) {
    binary += String.fromCharCode(...source.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}
