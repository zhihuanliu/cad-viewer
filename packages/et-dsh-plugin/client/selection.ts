import type { CadMessage, Drawing, PanelProps } from './types.js'
/**
 * 把已核对版本的快照转成 cad-context/v1 引用内容。
 * @returns {{payload: object, detail: string} | {error: string}} 返回错误键时
 *   无法生成引用。
 */
export function snapshotContent(
  sessionId: string,
  t: PanelProps['t'],
  source: Drawing,
  kind: string,
  message: CadMessage
) {
  const bounds = message.bboxWcs
  const ids = message.objectIds
  const payload: Record<string, unknown> = {
    type: 'cad-context/v1',
    taskId: message.taskId,
    source: {
      sessionId,
      ...(source.workspace ? {} : { attachmentId: source.attachmentId }),
      name: message.snapshotUrl
        ? source.name.replace(/\.dwg$/i, '.dxf')
        : source.name,
      format: message.snapshotUrl
        ? 'dxf'
        : source.name.split('.').at(-1)!.toLowerCase(),
      ...(message.snapshotUrl ? { snapshotUrl: message.snapshotUrl } : {}),
      ...(source.path && !message.taskId ? { path: source.path } : {}),
      ...(message.drawingId || source.drawingId
        ? { drawingId: message.drawingId ?? source.drawingId }
        : {}),
      ...(message.version ? { version: message.version } : {})
    },
    space: 'model',
    ...(message.units !== undefined ? { units: message.units } : {}),
    ...(message.currentLayer ? { currentLayer: message.currentLayer } : {})
  }
  if (
    kind === 'rectangle' &&
    Array.isArray(bounds) &&
    bounds.length === 4 &&
    bounds.every(Number.isFinite) &&
    bounds[0] < bounds[2] &&
    bounds[1] < bounds[3]
  ) {
    payload.bboxWcs = bounds
    return { payload, detail: bounds.join(', ') }
  }
  if (
    kind === 'point' &&
    Array.isArray(message.pointWcs) &&
    message.pointWcs.length === 2 &&
    message.pointWcs.every(Number.isFinite)
  ) {
    payload.pointWcs = message.pointWcs
    return { payload, detail: message.pointWcs.join(', ') }
  }
  if (
    kind === 'entities' &&
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 200 &&
    ids.every(id => typeof id === 'string' && id.length > 0)
  ) {
    payload.objectIds = ids
    return { payload, detail: t('entityCount', { count: ids.length }) }
  }
  if (kind === 'entities' && (ids?.length ?? 0) > 200) {
    return { error: 'tooManyEntities' }
  }
  return { error: 'contextStale' }
}

/** 将已核对版本的快照写入草稿，返回侧栏应展示的状态键。 */
export function insertSnapshotQuote({
  sessionId,
  source,
  kind,
  message,
  inputActions,
  t
}: Pick<PanelProps, 'sessionId' | 'inputActions' | 't'> & {
  source: Drawing
  kind: string
  message: CadMessage
}) {
  const built = snapshotContent(sessionId, t, source, kind, message)
  if ('error' in built && built.error !== undefined) return built.error
  const added = inputActions?.insertQuote(JSON.stringify(built.payload), {
    label: source.name,
    title: source.path ?? `${source.name} · ${source.attachmentId}`,
    body: built.detail
  })
  return added ? 'contextAdded' : 'draftUnavailable'
}
