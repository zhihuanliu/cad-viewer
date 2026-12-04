/**
 * ET 图纸交互插件（Host 侧）。
 *
 * 职责：
 * 1. 订阅会话事件，收集用户上传的 DWG/DXF 附件引用（FileAttachmentRef），
 *    按会话索引并落盘到 $DSH_HOME/et-cad/attachments/<sessionId>.json。
 * 2. 注册 webServer 资源路由（全部为 prefix 匹配，参数从 pathname 自行解析）：
 *    - /et-dsh/viewer/*   ：开源 CAD 查看器及插件自带的图纸资源。
 *    - /et-dsh/attachment/<sessionId>/<attachmentId> ：附件字节流（经 ctx.attachments）。
 *    - /et-dsh/results/<sessionId>       ：测试定位结果 JSON 的 GET/POST。
 *    - /et-dsh/attachments/<sessionId>   ：会话附件引用列表（供客户端侧栏渲染）。
 */
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const inject = ['attachments', 'webServer']

/** 调试日志落盘（便于不重启进程排查会话事件是否触发）。 */
let debugLogWritten = false
function debugLog(...args) {
  try {
    if (!debugLogWritten) {
      mkdir(join(DSH_HOME, 'et-cad'), { recursive: true }).catch(() => {})
      debugLogWritten = true
    }
    const line = `[${new Date().toISOString()}] ${args.map(a => (typeof a === 'string' ? a : safeJson(a))).join(' ')}\n`
    writeFile(join(DSH_HOME, 'et-cad', 'debug.log'), line, { flag: 'a' }).catch(
      () => {}
    )
  } catch {
    /* 调试日志失败不影响主流程 */
  }
}
function safeJson(value) {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const NS = 'etDsh'

/**
 * DSH home 目录。DSH runtime 会设置 DSH_HOME 环境变量；没有时退回
 * 平台默认 ~/.dsh（与 @deepseek-ai/dsh-home-paths 的优先级一致）。
 * 不直接 import '@deepseek-ai/dsh-home-paths'：插件安装到 profile 后运行在
 * profile 的 node_modules 上下文，无法解析 asar 内的 DSH 私有包。
 */
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

const VIEWER_PREFIX = '/et-dsh/viewer'
const VIEWER_ROOT = fileURLToPath(new URL('./viewer/dist/', import.meta.url))
const CAD_DATA_ROOT = fileURLToPath(
  new URL('./static/cad-data/', import.meta.url)
)

/** 一个会话内出现的附件引用（可能是多张图纸）。 */
function attachmentIndexPath(sessionId) {
  return join(DSH_HOME, 'et-cad', 'attachments', `${sessionId}.json`)
}

function resultsPath(sessionId) {
  return join(DSH_HOME, 'et-cad', 'results', `${sessionId}.json`)
}

const MIME = {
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

function contentTypeFor(filePath) {
  return MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

function pathnameOf(request) {
  return new URL(request.url || '/', 'http://localhost').pathname
}

function methodOf(request) {
  return (request.method ?? 'GET').toUpperCase()
}

async function readJsonOrEmpty(filePath) {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function writeJson(filePath, value) {
  await mkdir(join(filePath, '..'), { recursive: true })
  await writeFile(filePath, JSON.stringify(value, null, 2), 'utf8')
}

/** 只公开查看器产物和 CAD 数据资源，旧 ET 构建目录不属于此入口。 */
async function serveStatic(request, urlPath) {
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
  let decodedRel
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
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': String(info.size),
      'Cache-Control': 'no-cache'
    }
  })
}

function registerRoute(ctx, route) {
  // Cordis owns the disposer. A return value from apply() is not a lifecycle
  // cleanup hook, so direct registration leaves routes behind after HMR.
  ctx.effect(
    () => ctx.webServer.register(route),
    `et-dsh-plugin: ${route.path}`
  )
}

export function apply(ctx) {
  const attachmentWrites = new Map()
  // ── 1. 附件索引：会话事件 → 落盘 ─────────────────────────────
  ctx.on('session/event', (session, event) => {
    debugLog(
      'session/event fired',
      'type=',
      event?.type,
      'session=',
      session?.id
    )
    if (!event || event.type !== 'user/message') return
    const message = event.data
    if (message?.source?.kind !== 'user') return
    debugLog('user/message captured', safeJson(message))
    const content = message?.content
    if (!Array.isArray(content)) return
    const refs = []
    for (const block of content) {
      if (
        block &&
        block.type === 'file' &&
        block.attachment &&
        /\.(dwg|dxf)$/i.test(block.attachment.name || '')
      ) {
        refs.push({
          attachmentId: block.attachment.attachmentId,
          name: block.attachment.name,
          bytes: block.attachment.bytes
        })
      }
      if (block?.type === 'text' && typeof block.text === 'string') {
        // DSH 把上下文引用作为一行 Markdown 引用发送。JSON 中的路径已由
        // 原图索引提供，跳过它以免把转义后的路径误登记为另一张图纸。
        const text = block.text.replace(
          /^\s*>\s*\{"type":"cad-context\/v1",[^\r\n]*$/gm,
          ''
        )
        for (const match of text.matchAll(
          /@?"([A-Za-z]:[\\/][^"\r\n]+\.(?:dwg|dxf))"/gi
        )) {
          const path = match[1]
          const name = path.split(/[\\/]/).pop()
          refs.push({
            attachmentId: `local:${createHash('sha256').update(path).digest('hex')}`,
            name,
            path
          })
        }
      }
    }
    if (refs.length === 0) return
    debugLog('file refs found', safeJson(refs))
    // 同一个会话连续上传时，串行合并索引，避免后一次写入抹掉前一次。
    const write = (attachmentWrites.get(session.id) ?? Promise.resolve()).then(
      async () => {
        try {
          const filePath = attachmentIndexPath(session.id)
          const existing = await readJsonOrEmpty(filePath)
          const seen = new Set(existing.map(ref => ref.attachmentId))
          const merged = [...existing]
          for (const ref of refs) {
            if (!seen.has(ref.attachmentId)) {
              merged.push(ref)
              seen.add(ref.attachmentId)
            }
          }
          await writeJson(filePath, merged)
          debugLog(
            'attachment index written',
            filePath,
            'count=',
            merged.length
          )
        } catch (error) {
          console.warn('[et-dsh] attachment index write failed', error)
          debugLog(
            'attachment index write failed',
            String(error?.message ?? error)
          )
        }
      }
    )
    attachmentWrites.set(session.id, write)
    void write.finally(() => {
      if (attachmentWrites.get(session.id) === write)
        attachmentWrites.delete(session.id)
    })
  })

  // ── 2. webServer 路由（prefix 匹配，参数从 pathname 解析）──────
  // DSH 按前缀匹配，插件仍需区分相邻路由段。
  const matchesPrefixSegment = (pathname, prefix) =>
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

  // 2b. 附件字节流（/et-dsh/attachment/<sessionId>/<attachmentId>）
  registerRoute(ctx, {
    kind: 'prefix',
    path: '/et-dsh/attachment',
    resource: async request => {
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
      let sessionId, attachmentId
      try {
        sessionId = decodeURIComponent(parts[2])
        attachmentId = decodeURIComponent(parts[3])
      } catch {
        return new Response('bad request', { status: 400 })
      }
      // 附件必须属于该会话（在索引中查找），避免跨会话引用。
      const index = await readJsonOrEmpty(attachmentIndexPath(sessionId))
      const ref = index.find(entry => entry.attachmentId === attachmentId)
      if (!ref)
        return new Response('attachment not found for session', { status: 404 })
      try {
        const chunks = []
        if (ref.path) {
          chunks.push(await readFile(ref.path))
        } else {
          for await (const chunk of ctx.attachments.readFileStream(ref)) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
        }
        const body = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
        return new Response(method === 'HEAD' ? null : body, {
          status: 200,
          headers: {
            'Content-Type':
              contentTypeFor(ref.name) || 'application/octet-stream',
            'Content-Length': String(ref.bytes ?? body.byteLength),
            'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(ref.name)}`
          }
        })
      } catch (error) {
        console.warn('[et-dsh] attachment read failed', error)
        return new Response('attachment read failed', { status: 500 })
      }
    }
  })

  // 2c. 测试定位结果（GET 列表 / POST 新增）
  registerRoute(ctx, {
    kind: 'prefix',
    path: '/et-dsh/results',
    resource: async request => {
      const method = methodOf(request)
      const pathname = pathnameOf(request)
      if (!matchesPrefixSegment(pathname, '/et-dsh/results')) {
        return new Response('not found', { status: 404 })
      }
      const sessionId = pathname.split('/').filter(Boolean)[2]
      if (!sessionId) return new Response('bad request', { status: 400 })
      const filePath = resultsPath(sessionId)
      if (method === 'GET') {
        const results = await readJsonOrEmpty(filePath)
        return new Response(JSON.stringify(results), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        })
      }
      if (method === 'POST') {
        let result
        try {
          result = JSON.parse(await request.text())
        } catch {
          return new Response('invalid json', { status: 400 })
        }
        if (
          !result ||
          !result.resultId ||
          !result.sessionId ||
          result.sessionId !== sessionId ||
          !Array.isArray(result.bboxWcs)
        ) {
          return new Response('invalid result', { status: 400 })
        }
        const existing = await readJsonOrEmpty(filePath)
        const deduped = existing.filter(
          entry => entry.resultId !== result.resultId
        )
        deduped.push(result)
        try {
          await writeJson(filePath, deduped)
        } catch (error) {
          console.warn('[et-dsh] results write failed', error)
          return new Response('write failed', { status: 500 })
        }
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        })
      }
      return new Response('method not allowed', { status: 405 })
    }
  })

  // 2d. 会话附件引用列表（GET）
  registerRoute(ctx, {
    kind: 'prefix',
    path: '/et-dsh/attachments',
    resource: async request => {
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
      const list = await readJsonOrEmpty(attachmentIndexPath(sessionId))
      return new Response(JSON.stringify(list), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      })
    }
  })
}
