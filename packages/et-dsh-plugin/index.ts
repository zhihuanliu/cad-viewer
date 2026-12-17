/**
 * ET 图纸交互插件(Host 侧)。
 *
 * 职责:
 * 1. 订阅会话事件,收集用户上传的 DWG/DXF 附件引用(FileAttachmentRef),
 *    按会话索引并落盘到 $DSH_HOME/et-cad/attachments/<sessionId>.json。
 * 2. 注册 webServer 资源路由(全部为 prefix 匹配,参数从 pathname 自行解析):
 *    - /et-dsh/viewer/*   :开源 CAD 查看器及插件自带的图纸资源。
 *    - /et-dsh/attachment/<sessionId>/<attachmentId> :附件字节流(经 ctx.attachments)。
 *    - /et-dsh/attachments/<sessionId>   :会话附件引用列表(供客户端侧栏渲染)。
 */
import { readFile, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { authorize, readScopedFile } from './host/access.js'
import { registerApiRoutes } from './host/api.js'
import { observeAttachments, readAttachmentIndex } from './host/attachments.js'
import { registerBundledSkills } from './host/skills.js'
import { AcApTurns } from './host/turns.js'
import type {
  DshHostContext,
  FileAttachmentRef,
  ServerRouteRegistration
} from './host/types.js'

export const inject = [
  'tools',
  'agents',
  'attachments',
  'webServer',
  'workspaceFiles',
  'remoteAccess',
  'workspaceRegistry',
  'typertGateway'
]

const VIEWER_PREFIX = '/et-dsh/viewer'
const VIEWER_ROOT = fileURLToPath(new URL('./viewer/dist/', import.meta.url))
const CAD_DATA_ROOT = fileURLToPath(
  new URL('./static/cad-data/', import.meta.url)
)

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.dwg': 'application/acad',
  '.dxf': 'application/dxf',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.shx': 'application/octet-stream',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

function contentTypeFor(filePath: string) {
  return MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

function pathnameOf(request: Request) {
  return new URL(request.url || '/', 'http://localhost').pathname
}

function methodOf(request: Request) {
  return (request.method ?? 'GET').toUpperCase()
}

/** 从查看器构建目录或 CAD 数据目录返回资源。 */
async function serveStatic(request: Request, urlPath: string) {
  const method = methodOf(request)
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('method not allowed', { status: 405 })
  }
  if (urlPath === VIEWER_PREFIX) {
    return new Response(null, {
      status: 308,
      headers: { Location: VIEWER_PREFIX + '/' }
    })
  }
  const rel = urlPath.slice(VIEWER_PREFIX.length + 1)
  let decodedRel: string
  try {
    decodedRel = decodeURIComponent(rel || 'index.html')
  } catch {
    return new Response('bad request', { status: 400 })
  }
  if (decodedRel.includes('..') || decodedRel.includes('\\')) {
    return new Response('forbidden', { status: 403 })
  }
  const isCadData = decodedRel.startsWith('cad-data/')
  const filePath = isCadData
    ? join(CAD_DATA_ROOT, decodedRel.slice('cad-data/'.length))
    : join(VIEWER_ROOT, decodedRel)
  let info
  try {
    info = await stat(filePath)
    if (!info.isFile()) return new Response('not found', { status: 404 })
  } catch {
    return new Response('not found', { status: 404 })
  }
  const body = method === 'HEAD' ? null : await readFile(filePath)
  return new Response(body as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': String(info.size),
      'Cache-Control': 'no-cache'
    }
  })
}

function registerRoute(ctx: DshHostContext, route: ServerRouteRegistration) {
  // 让 Cordis 调用注销函数,避免重载后同一路由注册两次。
  ctx.effect(
    () => ctx.webServer.register(route),
    `et-dsh-plugin: ${route.path}`
  )
}

/** 挂载会话监听器和图纸资源路由。 */
export function apply(ctx: DshHostContext) {
  ctx.inject?.(['skills'], child => registerBundledSkills(child))
  observeAttachments(ctx)
  registerApiRoutes(ctx, new AcApTurns(ctx))

  // DSH 按前缀匹配,插件仍需区分相邻路由段。
  const matchesPrefixSegment = (pathname: string, prefix: string) =>
    pathname === prefix || pathname.startsWith(prefix + '/')

  registerRoute(ctx, {
    kind: 'prefix',
    path: VIEWER_PREFIX,
    resource: request => {
      const pathname = pathnameOf(request)
      if (!matchesPrefixSegment(pathname, VIEWER_PREFIX)) {
        return new Response('not found', { status: 404 })
      }
      return serveStatic(request, pathname)
    }
  })

  // 附件字节流(/et-dsh/attachment/<sessionId>/<attachmentId>)
  registerRoute(ctx, {
    kind: 'prefix',
    path: '/et-dsh/attachment',
    resource: async (request, peer) => {
      const method = methodOf(request)
      if (method !== 'GET' && method !== 'HEAD') {
        return new Response('method not allowed', { status: 405 })
      }
      const pathname = pathnameOf(request)
      if (!matchesPrefixSegment(pathname, '/et-dsh/attachment')) {
        return new Response('not found', { status: 404 })
      }
      const parts = pathname.split('/').filter(Boolean) // ['et-dsh','attachment',sid,aid]
      if (parts.length < 4) return new Response('bad request', { status: 400 })
      let sessionId: string
      let attachmentId: string
      try {
        sessionId = decodeURIComponent(parts[2])
        attachmentId = decodeURIComponent(parts[3])
      } catch {
        return new Response('bad request', { status: 400 })
      }
      // 附件必须属于该会话（在索引中查找），避免跨会话引用。
      try {
        await authorize(ctx, peer, sessionId)
      } catch {
        return new Response(null, { status: 403 })
      }
      try {
        // 附件必须在当前会话的索引中登记。
        const index = await readAttachmentIndex(sessionId)
        const ref = index.find(entry => entry.attachmentId === attachmentId)
        if (!ref)
          return new Response('attachment not found for session', {
            status: 404
          })
        const chunks: Buffer[] = []
        if (ref.path) {
          chunks.push(
            await readScopedFile(ctx, peer, sessionId, ref.path, request.signal)
          )
        } else {
          for await (const chunk of ctx.attachments.readFileStream(ref)) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
        }
        const body = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
        return new Response(
          method === 'HEAD' ? null : (body as unknown as BodyInit),
          {
            status: 200,
            headers: {
              'Content-Type': contentTypeFor(ref.name),
              'Content-Length': String(ref.bytes ?? body.byteLength),
              'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(ref.name)}`
            }
          }
        )
      } catch (error) {
        console.warn('[et-dsh] attachment read failed', error)
        return new Response('attachment read failed', { status: 500 })
      }
    }
  })

  // 会话附件引用列表(GET)
  registerRoute(ctx, {
    kind: 'prefix',
    path: '/et-dsh/attachments',
    resource: async (request, peer) => {
      const method = methodOf(request)
      if (method !== 'GET') {
        return new Response('method not allowed', { status: 405 })
      }
      const pathname = pathnameOf(request)
      if (!matchesPrefixSegment(pathname, '/et-dsh/attachments')) {
        return new Response('not found', { status: 404 })
      }
      const sessionId = pathname.split('/').filter(Boolean)[2]
      if (!sessionId) return new Response('bad request', { status: 400 })
      try {
        await authorize(ctx, peer, sessionId)
      } catch {
        return new Response(null, { status: 403 })
      }
      try {
        const list: FileAttachmentRef[] = await readAttachmentIndex(sessionId)
        return new Response(JSON.stringify(list), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        })
      } catch (error) {
        console.warn('[et-dsh] attachment index read failed', error)
        return new Response('attachment index read failed', { status: 500 })
      }
    }
  })
}
