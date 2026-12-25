/** 侧栏发送给 CAD 查看器的请求。 */
export interface OpenDrawingRequest {
  type: 'cad.open'
  requestId: number
  attachmentId: string
  name: string
  bytes?: ArrayBuffer
  manualEditing?: boolean
  path?: string
}

export interface ContextRequest {
  type: 'cad.context-request'
  readOnly?: boolean
  requestId: number
  attachmentId: string
  revision: number
  kind: string
}

type ChangeGroup = import('./host/vault.js').ChangeGroup

type TaskRequest =
  | { type: 'cad.task-state'; taskId: null }
  | {
      type: 'cad.task-state'
      snapshotId?: string
      taskId: string
      drawingId: string
      baselineVersion: number
      attachmentId: string
    }
  | {
      type: 'cad.locate-ref'
      attachmentId: string
      selection: import('./host/vault.js').TaskRefSelection
    }
  | {
      type: 'cad.preview-open'
      snapshotTask?: string
      snapshotId?: string
      drawingId: string
      baselineVersion: number
      fileName: string
      candidateId: string
      changes: ChangeGroup[]
      acceptedGroupIds?: string[]
    }
  | {
      type: 'cad.preview-apply'
      before?: boolean
      candidateId: string
      acceptedGroupIds: string[]
    }
  | {
      type: 'cad.preview-export'
      taskId: string
      candidateId: string
      fileName: string
      summary: string
      acceptedChangeIds: string[]
    }
  | { type: 'cad.replace'; taskId: string; candidateId: string }
  | { type: 'cad.preview-close' }
  | { type: 'cad.preview-locate' }

export type FrameRequest =
  | OpenDrawingRequest
  | ContextRequest
  | (TaskRequest & { requestId: number })
