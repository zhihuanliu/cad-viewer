import type { FrameRequest } from '../frame-requests.js'
/** 核对消息字段，避免把不完整的请求送进 CAD 命令。 */
export function acapIsFrameRequest(value: unknown): value is FrameRequest {
  if (
    !value ||
    typeof value !== 'object' ||
    !('type' in value) ||
    !('requestId' in value) ||
    typeof value.requestId !== 'number' ||
    !Number.isSafeInteger(value.requestId)
  )
    return false
  const data = value as Record<string, unknown>
  const strings = (v: unknown) =>
    Array.isArray(v) && v.every(id => typeof id === 'string')
  const groups =
    Array.isArray(data.changes) &&
    data.changes.every(
      g => g && typeof g.groupId === 'string' && Array.isArray(g.ops)
    )
  switch (value.type) {
    case 'cad.task-state':
      return (
        data.taskId === null ||
        (typeof data.taskId === 'string' &&
          typeof data.attachmentId === 'string' &&
          typeof data.drawingId === 'string' &&
          Number.isInteger(data.baselineVersion))
      )
    case 'cad.locate-ref':
      return (
        typeof data.attachmentId === 'string' &&
        !!data.selection &&
        typeof data.selection === 'object'
      )
    case 'cad.preview-open':
      return (
        groups &&
        (data.acceptedGroupIds === undefined ||
          strings(data.acceptedGroupIds)) &&
        typeof data.drawingId === 'string' &&
        Number.isInteger(data.baselineVersion) &&
        typeof data.fileName === 'string' &&
        typeof data.candidateId === 'string'
      )
    case 'cad.replace':
      return (
        typeof data.taskId === 'string' && typeof data.candidateId === 'string'
      )
    case 'cad.preview-locate':
    case 'cad.preview-close':
      return true
    case 'cad.preview-apply':
      return (
        typeof data.candidateId === 'string' && strings(data.acceptedGroupIds)
      )
    case 'cad.preview-export':
      return (
        typeof data.taskId === 'string' &&
        typeof data.candidateId === 'string' &&
        typeof data.fileName === 'string' &&
        typeof data.summary === 'string' &&
        strings(data.acceptedChangeIds)
      )
  }
  if (!('attachmentId' in value) || typeof value.attachmentId !== 'string')
    return false
  if (value.type === 'cad.context-request')
    return (
      'revision' in value &&
      typeof value.revision === 'number' &&
      'kind' in value &&
      typeof value.kind === 'string'
    )
  return (
    value.type === 'cad.open' &&
    'name' in value &&
    typeof value.name === 'string' &&
    /\.(dwg|dxf)$/i.test(value.name) &&
    (!('bytes' in value) ||
      value.bytes === undefined ||
      value.bytes instanceof ArrayBuffer)
  )
}
