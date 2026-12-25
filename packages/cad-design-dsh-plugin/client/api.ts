export const FILE_PREFIX = 'dsh-resource://file/session/'
export const drawingName = /\.(dwg|dxf)$/i
/** JSON API 请求封装：失败时带上 HTTP 状态与响应体。 */
export async function apiRequest(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {}
) {
  const response = await fetch(path, {
    cache: 'no-store',
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    // 非 JSON 响应按状态处理。
  }
  if (!response.ok) {
    const error = new Error(body?.message ?? `HTTP ${response.status}`)
    Object.assign(error, { status: response.status, body })
    throw error
  }
  return body
}

export function decode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function resourcePath(address: string | undefined, sessionId: string) {
  if (!address?.startsWith(FILE_PREFIX)) return null
  const [scope, ...parts] = address
    .split(/[?#]/, 1)[0]
    .slice(FILE_PREFIX.length)
    .split('/')
  try {
    if (decodeURIComponent(scope) !== sessionId) return null
    const path = parts.map(part => decodeURIComponent(part)).join('/')
    return drawingName.test(path) ? path : null
  } catch {
    return null
  }
}
