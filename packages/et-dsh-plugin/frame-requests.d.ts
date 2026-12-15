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
  requestId: number
  attachmentId: string
  revision: number
  kind: string
}

export type FrameRequest = OpenDrawingRequest | ContextRequest
