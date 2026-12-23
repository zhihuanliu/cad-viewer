/** 在路由边界模拟宿主已认证的调用者与独立工作区。 */
import { Buffer } from 'node:buffer'
import { Readable, Writable } from 'node:stream'
export const owner = { principal: { kind: 'owner' } }
export function services(root) {
  return {
    remoteAccess: {
      decide: ({ principal }) => ({
        kind: principal.kind === 'owner' ? 'allow' : 'deny'
      })
    },
    workspaceFiles: {
      scopeOf: async sessionId => ({ sessionId, workspaceRoot: root })
    },
    workspaceRegistry: {
      list: () => [],
      resolveByPath: async path => ({ id: path })
    }
  }
}
export async function callRoute(route, request, peer = owner) {
  if (route.resource) return route.resource(request, peer)
  const req = Readable.from(request.body ?? [])
  Object.assign(req, {
    url: request.url,
    method: request.method,
    headers: Object.fromEntries(request.headers)
  })
  let status, headers
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(chunk)
      done()
    }
  })
  res.writeHead = (code, fields) => {
    status = code
    headers = fields
  }
  const cancel = () => res.destroy()
  request.signal.addEventListener('abort', cancel, { once: true })
  try {
    await route.handler(req, res, peer)
    request.signal.throwIfAborted()
    return new Response(chunks.length ? Buffer.concat(chunks) : null, {
      status,
      headers
    })
  } finally {
    request.signal.removeEventListener('abort', cancel)
  }
}
