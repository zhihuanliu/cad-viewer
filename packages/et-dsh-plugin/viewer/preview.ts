/** Isolated read-only preview. Only confirmed operations reach the live drawing. */
import type { AcApDocManager, AcApDocument } from '@mlightcad/cad-simple-viewer'
import { AcEdOpenMode } from '@mlightcad/cad-simple-viewer'

import { validateChangeGroups } from '../host/change-schema.ts'
import type { ChangeGroup } from './changes.ts'
import { applyChanges } from './changes.ts'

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

  /** 取舍只能改变当前候选的组选择，不能替换方案内容。 */
  async apply(
    candidateId: string,
    acceptedGroupIds = this.changes.map(group => group.groupId)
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
    if (this.hasPreview) {
      await this.openCopy()
      if (camera) this.manager.curView.flyTo(camera.center, camera.zoom)
    }

    this.acceptedGroupIds = acceptedGroupIds
    this.hasPreview = true
    const result = applyChanges(
      this.doc!.database,
      this.changes,
      this.acceptedGroupIds
    )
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
