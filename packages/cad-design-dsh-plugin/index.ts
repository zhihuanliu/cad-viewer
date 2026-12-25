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
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { authorize, readScopedFile } from './host/access.js'
import { acapPollResponse, registerApiRoutes } from './host/api.js'
import {
  acapReadAttachment,
  observeAttachments,
  readAttachmentIndex
} from './host/attachments.js'
import { acapSiteFonts } from './host/fonts.js'
import { registerBundledSkills } from './host/skills.js'
import { VaultError } from './host/storage.js'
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

// Keep validators only. Large WASM and font files need not stay in Host memory.
const validators = new Map<string, { stamp: string; tag: string }>()

/** 从查看器构建目录或 CAD 数据目录返回资源。 */
async function serveStatic(
  request: Request,
  urlPath: string,
  siteFonts: ReturnType<typeof acapSiteFonts>
) {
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
  const local = await siteFonts(decodedRel)
  if (local) {
    return new Response(method === 'HEAD' ? null : new Uint8Array(local), {
      headers: {
        'Content-Type': contentTypeFor(decodedRel),
        'Content-Length': String(local.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  }
  const isCadData = decodedRel.startsWith('cad-data/')
  const filePath = isCadData
    ? join(CAD_DATA_ROOT, decodedRel.slice('cad-data/'.length))
    : join(VIEWER_ROOT, decodedRel)
  let info
  let path = filePath
  const compressible = /^assets\/[\w.-]+\.(?:js|css|wasm)$/.test(decodedRel)
  const gzip =
    compressible &&
    request.headers
      .get('accept-encoding')
      ?.split(',')
      .some(item => {
        const [name, quality] = item
          .trim()
          .toLowerCase()
          .split(/\s*;\s*q=/)
        return name === 'gzip' && (quality === undefined || Number(quality) > 0)
      })
  try {
    if (gzip && (await stat(filePath + '.gz').catch(() => null))?.isFile())
      path += '.gz'
    info = await stat(path)
    if (!info.isFile()) return new Response('not found', { status: 404 })
  } catch {
    return new Response('not found', { status: 404 })
  }
  const hashed = /^assets\/[\w-]+-[\w-]{8}\.(?:js|css)$/.test(decodedRel)
  const stamp = [
    info.dev,
    info.ino,
    info.size,
    info.mtimeMs,
    info.ctimeMs
  ].join(':')
  let record = validators.get(path)
  let body: Buffer | undefined
  if (!record || record.stamp !== stamp) {
    body = await readFile(path)
    record = {
      stamp,
      tag: '"' + createHash('sha256').update(body).digest('hex') + '"'
    }
    validators.set(path, record)
  }
  const headers = {
    ETag: record.tag,
    ...(compressible && { Vary: 'Accept-Encoding' }),
    ...(path !== filePath && { 'Content-Encoding': 'gzip' }),
    'Cache-Control': hashed
      ? 'private, max-age=31536000, immutable'
      : 'private, no-cache'
  }
  const match = request.headers.get('if-none-match')
  if (
    match
      ?.split(',')
      .some(
        item =>
          item.trim().replace(/^W\//, '') === record.tag || item.trim() === '*'
      )
  ) {
    return new Response(null, { status: 304, headers })
  }
  if (method !== 'HEAD') body ??= await readFile(path)
  return new Response(
    method === 'HEAD' ? null : (body as unknown as BodyInit),
    {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': contentTypeFor(filePath),
        'Content-Length': String(info.size)
      }
    }
  )
}

function registerRoute(ctx: DshHostContext, route: ServerRouteRegistration) {
  // 让 Cordis 调用注销函数,避免重载后同一路由注册两次。
  ctx.effect(
    () => ctx.webServer.register(route),
    `cad-design-dsh-plugin: ${route.path}`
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

  const siteFonts = acapSiteFonts(CAD_DATA_ROOT)
  registerRoute(ctx, {
    kind: 'prefix',
    path: VIEWER_PREFIX,
    resource: request => {
      const pathname = pathnameOf(request)
      if (!matchesPrefixSegment(pathname, VIEWER_PREFIX)) {
        return new Response('not found', { status: 404 })
      }
      return serveStatic(request, pathname, siteFonts)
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
        const body = ref.path
          ? await readScopedFile(ctx, peer, sessionId, ref.path, request.signal)
          : await acapReadAttachment(ctx, ref, request.signal)
        return new Response(
          method === 'HEAD' ? null : (body as unknown as BodyInit),
          {
            status: 200,
            headers: {
              'Cache-Control': 'no-store',
              'Content-Type': contentTypeFor(ref.name),
              'Content-Length': String(body.byteLength),
              'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(ref.name)}`
            }
          }
        )
      } catch (error) {
        if (request.signal.aborted) return new Response(null, { status: 499 })
        if (error instanceof VaultError && error.code === 'size-limit')
          return new Response(null, { status: 413 })
        if (error instanceof VaultError && error.code === 'conflict')
          return new Response(null, { status: 409 })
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
        const url = new URL(request.url, 'http://localhost')
        if (url.searchParams.get('poll') === '1')
          return acapPollResponse(url, { items: list })
        return new Response(JSON.stringify(list), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
          }
        })
      } catch (error) {
        console.warn('[et-dsh] attachment index read failed', error)
        return new Response('attachment index read failed', { status: 500 })
      }
    }
  })
}
