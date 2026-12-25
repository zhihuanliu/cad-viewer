/**
 * 图纸身份、任务与版本管理的 HTTP 路由。
 *
 * 全部走 JSON 请求/响应;字节通过 base64 或 host 可读路径传递。
 * 任务相关内容按来源会话鉴权,已采用版本与恢复按工作区可见。
 */
import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { promisify, toUSVString } from 'node:util'
import { gunzip } from 'node:zlib'

import { authorize, readScopedFile, workspaceOf } from './access.js'
import { acapReadAttachment, readAttachmentIndex } from './attachments.js'
import { acapMaxDrawingBytes, acapMaxSnapshotBytes } from './limits.js'
import { conflict, invalid, notFound } from './storage.js'
import type { DshHostContext, FileAttachmentRef, Peer } from './types.js'
import type {
  AddCandidateInput,
  CreateTaskInput,
  TaskRefSelection
} from './vault.js'
import {
  acapMatchVersion,
  acapReviewCandidate,
  acapSourceDrawingId,
  acapTaskSnapshot,
  acapVersionDownload,
  acapWorkspaceNameAvailable,
  addCandidate,
  addTaskRef,
  adoptCandidate,
  compareVersions,
  createTask,
  getCandidateFile,
  getDrawing,
  getTask,
  getVersionFile,
  importLegacyWorkspace,
  inWorkspace,
  listDrawings,
  listTasks,
  publicDrawing,
  publishWorkspaceDrawing,
  rebaseTask,
  registerDrawing,
  restoreVersion,
  saveManualVersion,
  taskBrief,
  VaultError
} from './vault.js'

// A 128 MiB drawing expands by 4/3 in a JSON Base64 field.
const MAX_BODY_BYTES = Math.ceil(acapMaxDrawingBytes / 3) * 4 + 1024 * 1024

function requireVersion(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw invalid('Invalid drawing version')
  return value
}

function json(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  })
}

/** Compare the authorized, visible representation, including time-dependent claim status. */
export function acapPollResponse(url: URL, payload: Record<string, unknown>) {
  const revision = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
  const result = json(
    200,
    url.searchParams.get('known') === revision
      ? { unchanged: true }
      : { ...payload, revision }
  )
  result.headers.set('Cache-Control', 'no-store')
  return result
}
function visibleTask(task: Awaited<ReturnType<typeof getTask>>) {
  // Each request owns this freshly read record. Also trim pre-upgrade candidates.
  for (const round of task.rounds ?? [])
    for (const candidate of round.candidates) {
      delete candidate.scope
      delete candidate.claim
      if (candidate.validation) delete candidate.validation.diff
      candidate.fileRef = null
    }
  return task
}

function methodOf(request: Request) {
  return (request.method ?? 'GET').toUpperCase()
}

function errorResponse(error: unknown) {
  if (error instanceof Error && error.name === 'AbortError')
    return new Response(null, { status: 499 })
  if (error instanceof VaultError) {
    const status =
      error.code === 'conflict'
        ? 409
        : error.code === 'forbidden'
          ? 403
          : error.code === 'not-found'
            ? 404
            : error.code === 'size-limit'
              ? 413
              : 400
    const body: Record<string, unknown> = {
      error: error.code,
      message: error.message
    }
    if (error.details !== undefined) body.details = error.details
    return json(status, body)
  }
  console.warn('[et-dsh] api error', error)
  return json(500, { error: 'internal' })
}

async function readBody(request: Request) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > MAX_BODY_BYTES) {
    throw new VaultError('size-limit', 'request body too large')
  }
  const chunks: Buffer[] = []
  let total = 0
  if (!request.body) throw new VaultError('invalid', 'Missing request body')
  for await (const chunk of request.body) {
    total += chunk.byteLength
    if (total > MAX_BODY_BYTES) {
      throw new VaultError('size-limit', 'request body too large')
    }
    chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
  }
  const raw = (
    chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total)
  ).toString('utf8')
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    throw new VaultError('invalid', 'request body must be JSON')
  }
}

function decodeField(field: unknown) {
  return typeof field === 'string' ? field.trim() : ''
}

// Buffer.from silently discards bad characters and ignores data after padding.
function decodeDrawing(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.length || value.length % 4 !== 0)
    throw invalid('Invalid drawing encoding')
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const length = (value.length / 4) * 3 - padding
  if (length > limit) throw new VaultError('size-limit', 'Drawing too large')
  if (
    /[^A-Za-z0-9+/=]/.test(value) ||
    value.indexOf('=') !== (padding ? value.length - padding : -1)
  )
    throw invalid('Invalid drawing encoding')
  const bytes = Buffer.from(value, 'base64')
  if (
    bytes.length !== length ||
    (padding &&
      bytes.subarray(-3 + padding).toString('base64') !== value.slice(-4))
  )
    throw invalid('Invalid drawing encoding')
  return bytes
}
const decompress = promisify(gunzip)

async function decompressDrawing(field: unknown, limit: number) {
  const compressed = decodeDrawing(field, limit)
  try {
    return await decompress(compressed, { maxOutputLength: limit })
  } catch {
    throw new VaultError('invalid', 'Invalid compressed drawing')
  }
}

// Normalize once inside the authorized workspace, before checking the draft hash.
async function resolveSnapshot(body: Record<string, unknown>) {
  const {
    drawingId,
    baselineVersion,
    snapshotSourceHash,
    snapshotGzip,
    snapshotBytes
  } = body
  if (
    [snapshotSourceHash, snapshotGzip, snapshotBytes].filter(
      v => v !== undefined
    ).length > 1
  )
    throw new VaultError('invalid', 'Ambiguous snapshot source')
  if (snapshotSourceHash !== undefined) {
    if (
      !decodeField(drawingId) ||
      typeof baselineVersion !== 'number' ||
      !Number.isSafeInteger(baselineVersion) ||
      !body.draftRevision ||
      typeof snapshotSourceHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(snapshotSourceHash)
    )
      throw new VaultError('invalid', 'Invalid snapshot source')
    const file = await getVersionFile(decodeField(drawingId), baselineVersion)
    if (
      file?.format !== 'dxf' ||
      file.bytes.length > acapMaxSnapshotBytes ||
      createHash('sha256').update(file.bytes).digest('hex') !==
        snapshotSourceHash
    )
      throw new VaultError('conflict', 'Snapshot source changed')
    return file.bytes
  }
  if (snapshotGzip !== undefined)
    return decompressDrawing(snapshotGzip, acapMaxSnapshotBytes)
  if (snapshotBytes !== undefined)
    return decodeDrawing(snapshotBytes, acapMaxSnapshotBytes)
}

/** 图纸来源(身份来源:attachmentId | path | workspaceId)。 */
interface DrawingSource {
  attachmentId?: string
  path?: string
  workspaceId?: string
}

// Identity resolution and byte lookup must refer to the same upload or path.
function drawingSource(value: unknown) {
  if (value === undefined) return
  if (!value || typeof value !== 'object')
    throw new VaultError('invalid', 'Invalid drawing source')
  const source = value as DrawingSource
  const ids = [source.attachmentId, source.workspaceId, source.path].filter(
    id => id !== undefined
  )
  if (ids.length !== 1 || !decodeField(ids[0]))
    throw new VaultError('invalid', 'Invalid drawing source')
  return source
}

/**
 * 会话附件或本地路径的字节读取器:附件走 DSH 附件流,路径直接读盘。
 */
function bytesReaderFor(
  ctx: DshHostContext,
  sessionId: string,
  source: DrawingSource | undefined,
  peer: Peer | undefined,
  signal?: AbortSignal
) {
  return async () => {
    if (source?.path)
      return readScopedFile(ctx, peer, sessionId, source.path, signal)
    if (source?.attachmentId) {
      const index = await readAttachmentIndex(sessionId)
      const ref = index.find(
        (entry: FileAttachmentRef) =>
          entry.attachmentId === source?.attachmentId
      )
      if (!ref)
        throw new VaultError('not-found', 'attachment not found for session')
      if (ref.path)
        return readScopedFile(ctx, peer, sessionId, ref.path, signal)
      return acapReadAttachment(ctx, ref, signal)
    }
    throw new VaultError('invalid', 'task source needs attachmentId or path')
  }
}

function drawingNameFromBody(
  body: Record<string, unknown>,
  source: DrawingSource | undefined
) {
  const name = decodeField(body?.name)
  if (name) return name
  const pathName = source?.path?.split(/[\\/]/).filter(Boolean).pop()
  if (pathName) return pathName
  throw new VaultError('invalid', 'drawing name required')
}

function isPathSegments(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(prefix + '/')
}

/** 注册全部 JSON API 路由,覆盖前缀注册与 Cordis 注销。 */
export function registerApiRoutes(
  ctx: DshHostContext,
  turns?: import('./turns.js').AcApTurns
) {
  for (const { kind, path, resource } of apiRoutes(ctx, turns)) {
    const dispatch = async (
      request: Request,
      peer?: Peer
    ): Promise<Response> => {
      try {
        const url = new URL(request.url)
        const writing = request.method === 'POST'
        if (
          writing &&
          request.headers.get('origin') &&
          new URL(request.headers.get('origin')!).host !==
            request.headers.get('host')
        )
          return json(403, { error: 'forbidden' })
        const payload = writing ? await readBody(request) : undefined
        const sessionId =
          (payload?.sessionId as string | undefined) ??
          url.searchParams.get('session') ??
          request.headers.get('x-cad-session')
        const scope = await authorize(
          ctx,
          peer,
          sessionId,
          writing &&
            url.pathname !== '/et-dsh/drawings/source-state' &&
            !(
              payload?.readOnly === true &&
              (url.pathname === '/et-dsh/drawings/manual-start' ||
                (url.pathname === '/et-dsh/tasks' &&
                  typeof payload.drawingId === 'string' &&
                  payload.drawingId.length > 0 &&
                  payload.drawingId.trim() === payload.drawingId))
            )
        )
        return await inWorkspace(scope.workspaceId, async () => {
          await importLegacyWorkspace(scope.workspaceId, id =>
            workspaceOf(ctx, id)
          )
          if (payload && /^\/et-dsh\/tasks\/?$/.test(url.pathname))
            payload.snapshotBytes = await resolveSnapshot(payload)
          const route = async () => resource(request, peer, payload)
          const [prefix, kind, rawId, op] = url.pathname
            .split('/')
            .filter(Boolean)
            .map(decodeURIComponent)
          if (prefix !== 'et-dsh' || !turns) return route()
          if (kind === 'drawings' && op === 'state' && !writing)
            return json(200, await turns.status(rawId, scope.sessionId))
          if (!writing || !payload) return route()
          if (kind === 'drawings' && rawId === 'source-state' && !op) {
            const source = drawingSource(payload.source)
            const id =
              decodeField(payload.versionDrawingId) ||
              (await acapSourceDrawingId(source)).drawingId
            const drawing = await getDrawing(id)
            return json(200, {
              ...turns.lockState(id, scope.sessionId),
              drawingId: id,
              version: drawing?.currentVersion
            })
          }
          const task =
            kind === 'tasks' && rawId ? await getTask(rawId) : undefined
          const id =
            kind === 'drawings'
              ? rawId
              : (task?.drawingId ?? decodeField(payload.drawingId))
          if (!id || (!op && !payload.draftRevision)) return route()
          return turns.guard(
            id,
            scope.sessionId,
            op ?? kind,
            payload,
            route,
            task
          )
        })
      } catch (error) {
        return errorResponse(error)
      }
    }
    const handler = async (
      req: import('node:http').IncomingMessage,
      res: import('node:http').ServerResponse,
      peer?: Peer
    ) => {
      const controller = new AbortController()
      const onClose = () => {
        if (!res.writableFinished) controller.abort()
      }
      res.once('close', onClose)
      try {
        const request = new Request(
          new URL(req.url ?? '/', 'http://localhost'),
          {
            method: req.method,
            signal: controller.signal,
            headers: req.headers as unknown as HeadersInit,
            ...(req.method === 'POST' ? { body: req, duplex: 'half' } : {})
          } as RequestInit
        )
        const result = await dispatch(request, peer)
        if (controller.signal.aborted) {
          await result.body?.cancel()
          return
        }
        res.writeHead(result.status, {
          ...Object.fromEntries(result.headers),
          'cache-control': 'no-store'
        })
        if (result.body)
          await pipeline(result.body, res, { signal: controller.signal })
        else res.end()
      } catch (error) {
        if (controller.signal.aborted || res.destroyed) return
        if (res.headersSent)
          res.destroy(error instanceof Error ? error : undefined)
        else {
          res.writeHead(500, { 'cache-control': 'no-store' })
          res.end()
        }
      } finally {
        res.off('close', onClose)
      }
    }
    ctx.effect(
      () => ctx.webServer.register({ kind, path, handler }),
      'et-dsh-plugin: ' + path
    )
  }
}

/** JSON 路由表:drawings 与 tasks 两棵前缀树的同名资源处理。 */
function apiRoutes(
  ctx: DshHostContext,
  turns?: import('./turns.js').AcApTurns
) {
  return [
    {
      kind: 'prefix',
      path: '/et-dsh/drawings',
      resource: async (
        request: Request,
        peer: Peer | undefined,
        payload?: Record<string, unknown>
      ) => {
        try {
          const method = methodOf(request)
          const pathname = new URL(request.url, 'http://localhost').pathname
          if (!isPathSegments(pathname, '/et-dsh/drawings'))
            return json(404, { error: 'not-found' })
          const segments = pathname.split('/').filter(Boolean) // et-dsh, drawings, id?, sub?, ...
          if (segments.length === 2) {
            if (method !== 'GET') return json(405, { error: 'method' })
            const drawings = await listDrawings()
            return json(200, { drawings })
          }
          const drawingId = decodeURIComponent(segments[2])
          if (method === 'POST' && drawingId === 'check-name') {
            const scope = await authorize(
              ctx,
              peer,
              decodeField(payload?.sessionId),
              true
            )
            return json(200, {
              available: await acapWorkspaceNameAvailable(
                scope.workspaceRoot,
                decodeField(payload?.name)
              )
            })
          }
          if (
            method === 'POST' &&
            drawingId === 'manual-start' &&
            segments.length === 3
          ) {
            const body = payload ?? {}
            const sessionId = decodeField(body.sessionId)
            const source = drawingSource(body.source)
            const name = drawingNameFromBody(body, source)
            const readBytes = bytesReaderFor(
              ctx,
              sessionId,
              source,
              peer,
              request.signal
            )
            const existing =
              body.readOnly === true && source
                ? await getDrawing(
                    (await acapSourceDrawingId(source)).drawingId
                  )
                : null
            if (body.readOnly === true && !existing)
              await authorize(ctx, peer, sessionId, true)
            const drawing =
              existing ??
              (await registerDrawing({
                sessionId,
                name,
                source,
                readBytes
              }))
            // 普通附件再次打开时编辑最新底稿。显式历史版本由查看器单独处理。
            const current = existing ?? (await getDrawing(drawing.drawingId))
            const head = current?.versions.find(
              v => v.version === current.currentVersion
            )
            if (!current || !head)
              throw new VaultError('not-found', 'Drawing version not found')
            // A workspace path can be overwritten without changing its identity.
            let version = head
            let sha256: string | undefined
            const quote = body.quote === true && body.readOnly !== true
            if (
              (source?.path && body.verifyContent === true) ||
              (quote && head.format === 'dxf')
            ) {
              // A vault save advances the head without overwriting the workspace
              // file. Only read-only references may use an earlier matching version.
              const expected =
                body.readOnly === true ? decodeField(body.sourceHash) : ''
              if (expected && !/^[a-f0-9]{64}$/.test(expected))
                throw new VaultError('invalid', 'Invalid workspace file hash')
              const candidates = expected
                ? [head, ...current.versions.filter(v => v !== head).reverse()]
                : [head]
              const match = await acapMatchVersion(
                drawing.drawingId,
                candidates,
                expected,
                request.signal
              )
              if (!match)
                throw new VaultError(
                  expected ? 'conflict' : 'not-found',
                  'Unknown workspace file version'
                )
              version = match.version
              sha256 = match.sha256
            }
            return json(200, {
              quoteState: quote
                ? await turns?.status(drawing.drawingId, sessionId)
                : undefined,
              sha256,
              drawingId: drawing.drawingId,
              version: version.version,
              name: version.fileName,
              currentVersion: head.version
            })
          }
          if (
            method === 'POST' &&
            segments.length === 4 &&
            segments[3] === 'manual-save'
          ) {
            const body = payload ?? {}
            const sessionId = decodeField(body.sessionId)
            const requestId = decodeField(body.requestId)
            if (
              !/^[\w-]{1,80}$/.test(requestId) ||
              (body.bytes !== undefined && body.bytesGzip !== undefined) ||
              (typeof body.bytes !== 'string' &&
                typeof body.bytesGzip !== 'string')
            )
              throw new VaultError('invalid', 'Invalid manual save')
            const baseVersion = requireVersion(body.baseVersion)
            const drawing = await getDrawing(drawingId)
            if (!drawing) throw notFound()
            if (baseVersion > drawing.currentVersion)
              throw conflict({ currentVersion: drawing.currentVersion })
            const bytes =
              typeof body.bytes === 'string'
                ? decodeDrawing(body.bytes, acapMaxDrawingBytes)
                : await decompressDrawing(body.bytesGzip, acapMaxDrawingBytes)
            if (
              body.contentHash !== undefined &&
              body.contentHash !==
                createHash('sha256').update(bytes).digest('hex')
            )
              throw new VaultError('conflict', 'Save content mismatch')
            if (body.copyName !== undefined) {
              const scope = await authorize(ctx, peer, sessionId, true)
              return json(
                200,
                await publishWorkspaceDrawing({
                  sourceDrawing: drawingId,
                  baseVersion,
                  root: scope.workspaceRoot,
                  name: decodeField(body.copyName),
                  bytes,
                  requestId,
                  sessionId
                })
              )
            }
            return json(
              200,
              await saveManualVersion(
                drawingId,
                baseVersion,
                sessionId,
                requestId,
                bytes,
                decodeField(body.summary)
              )
            )
          }
          if (segments.length === 3) {
            if (method !== 'GET') return json(405, { error: 'method' })
            const drawing = await getDrawing(drawingId)
            if (!drawing) return json(404, { error: 'not-found' })
            return json(200, { drawing: publicDrawing(drawing) })
          }
          if (segments[3] === 'versions') {
            if (method !== 'GET' && method !== 'HEAD')
              return json(405, { error: 'method' })
            const version = Number(segments[4])
            if (!Number.isInteger(version) || version < 1)
              return json(400, { error: 'invalid' })
            const file = await acapVersionDownload(
              drawingId,
              version,
              method === 'HEAD'
            )
            // Node and lib.dom declare incompatible overloads for the same web stream.
            return new Response(file.body as unknown as BodyInit | null, {
              status: 200,
              headers: {
                'Content-Type':
                  file.format === 'dwg'
                    ? 'application/acad'
                    : 'application/dxf',
                'Content-Length': String(file.size),
                'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(toUSVString(file.fileName))}`
              }
            })
          }
          if (segments[3] === 'compare') {
            if (method !== 'GET') return json(405, { error: 'method' })
            const url = new URL(request.url, 'http://localhost')
            const comparison = await compareVersions(
              drawingId,
              Number(url.searchParams.get('from')),
              Number(url.searchParams.get('to'))
            )
            return json(200, { comparison })
          }
          if (segments[3] === 'restore') {
            if (method !== 'POST') return json(405, { error: 'method' })
            const body = payload ?? {}
            const { deliveryPath: _deliveryPath, ...version } =
              await restoreVersion({
                baseVersion: requireVersion(body.baseVersion),
                drawingId,
                sessionId: decodeField(body?.sessionId),
                version: requireVersion(body.version),
                taskId: decodeField(body?.taskId) || null,
                summary: decodeField(body?.summary) || null
              })
            return json(200, { version })
          }
          return json(404, { error: 'not-found' })
        } catch (error) {
          return errorResponse(error)
        }
      }
    },
    {
      kind: 'prefix',
      path: '/et-dsh/tasks',
      resource: async (
        request: Request,
        peer: Peer | undefined,
        payload?: Record<string, unknown>
      ) => {
        try {
          const method = methodOf(request)
          const url = new URL(request.url, 'http://localhost')
          const pathname = url.pathname
          if (!isPathSegments(pathname, '/et-dsh/tasks'))
            return json(404, { error: 'not-found' })
          const segments = pathname.split('/').filter(Boolean)
          if (segments.length === 2) {
            if (method === 'GET') {
              const sessionId = decodeField(url.searchParams.get('session'))
              if (!sessionId) return json(400, { error: 'invalid' })
              const tasks = await listTasks(sessionId)
              return json(200, { tasks })
            }
            if (method === 'POST') {
              const body = payload ?? {}
              const sessionId = decodeField(body?.sessionId)
              if (!sessionId) return json(400, { error: 'invalid' })
              const source = drawingSource(body.source)
              const name = body.drawingId
                ? ''
                : drawingNameFromBody(body, source)
              const task = await createTask({
                editScope:
                  body.draftRevision && !body.readOnly
                    ? Array.isArray(body.refs) &&
                      body.refs.some(ref => ref?.purpose === 'target')
                      ? 'selection'
                      : body.wholeDrawing === true
                        ? 'whole'
                        : 'quote'
                    : undefined,
                readOnly: body.readOnly === true,
                draftRevision: decodeField(body.draftRevision) || undefined,
                snapshot:
                  body.snapshotId !== undefined ||
                  body.snapshotBytes !== undefined
                    ? {
                        id: decodeField(body.snapshotId),
                        bytes: Buffer.isBuffer(body.snapshotBytes)
                          ? body.snapshotBytes
                          : Buffer.alloc(0)
                      }
                    : undefined,
                sessionId,
                name,
                source: body?.drawingId ? undefined : source,
                drawingId: decodeField(body?.drawingId) || null,
                readBytes: bytesReaderFor(
                  ctx,
                  sessionId,
                  source,
                  peer,
                  request.signal
                ),
                baselineVersion:
                  body.drawingId && body.baselineVersion !== undefined
                    ? requireVersion(body.baselineVersion)
                    : undefined,
                units:
                  typeof body.units === 'number' && Number.isInteger(body.units)
                    ? body.units
                    : undefined,
                currentLayer: decodeField(body.currentLayer) || undefined,
                requirement: decodeField(body?.requirement),
                refs: body?.refs as CreateTaskInput['refs']
              })
              return json(200, { task })
            }
            return json(405, { error: 'method' })
          }
          const taskId = decodeURIComponent(segments[2])
          const sessionId = decodeField(url.searchParams.get('session'))
          if (
            segments.length === 4 &&
            segments[3] === 'review' &&
            method === 'POST'
          ) {
            const body = payload ?? {}
            return json(
              200,
              await acapReviewCandidate(
                taskId,
                decodeField(body.sessionId),
                decodeField(body.candidateId),
                body.acceptedChangeIds as string[]
              )
            )
          }
          if (
            segments.length === 4 &&
            segments[3] === 'snapshot' &&
            method === 'GET'
          ) {
            return new Response(await acapTaskSnapshot(taskId, sessionId), {
              headers: {
                'Content-Type': 'application/dxf',
                'Cache-Control': 'no-store'
              }
            })
          }
          if (segments.length === 3) {
            if (method !== 'GET') return json(405, { error: 'method' })
            if (!sessionId) return json(400, { error: 'invalid' })
            const task = await getTask(taskId)
            if (!task) return json(404, { error: 'not-found' })
            if (task.sessionId !== sessionId)
              return json(403, { error: 'forbidden' })
            const payload = {
              task: visibleTask(turns ? await turns.inspect(task) : task)
            }
            return url.searchParams.get('poll') === '1'
              ? acapPollResponse(url, payload)
              : json(200, payload)
          }
          if (
            segments[3] === 'candidates' &&
            segments[5] === 'file' &&
            method === 'GET'
          ) {
            return new Response(
              await getCandidateFile(taskId, sessionId, segments[4]),
              {
                headers: {
                  'Content-Type': 'application/dxf',
                  'Cache-Control': 'no-store'
                }
              }
            )
          }
          if (segments[3] === 'brief') {
            if (method !== 'GET') return json(405, { error: 'method' })
            if (!sessionId) return json(400, { error: 'invalid' })
            return json(200, { brief: await taskBrief(taskId, sessionId) })
          }
          if (segments[3] === 'refs') {
            if (method !== 'POST') return json(405, { error: 'method' })
            const body = payload ?? {}
            const task = await addTaskRef({
              taskId,
              sessionId: decodeField(body?.sessionId),
              baselineVersion:
                body.baselineVersion !== undefined
                  ? requireVersion(body.baselineVersion)
                  : undefined,
              purpose: decodeField(body?.purpose),
              selection: body?.selection as TaskRefSelection,
              sourceAttachmentId: decodeField(body?.sourceAttachmentId),
              label: decodeField(body?.label)
            })
            return json(200, { task: visibleTask(task) })
          }
          if (segments[3] === 'rebase') {
            if (method !== 'POST') return json(405, { error: 'method' })
            const body = payload ?? {}
            const task = await rebaseTask({
              taskId,
              sessionId: decodeField(body?.sessionId),
              baselineVersion: requireVersion(body.baselineVersion)
            })
            return json(200, { task: visibleTask(task) })
          }
          if (segments[3] === 'rounds' && segments[5] === 'candidates') {
            if (method !== 'POST') return json(405, { error: 'method' })
            const body = payload ?? {}
            const round = Number(segments[4])
            let bytes: Buffer | undefined
            if (typeof body?.bytes === 'string' && body.bytes) {
              bytes = decodeDrawing(body.bytes, acapMaxDrawingBytes)
            }
            const candidate = await addCandidate({
              baseVersion: requireVersion(body.baseVersion),
              taskId,
              sessionId: decodeField(body?.sessionId),
              round,
              source: decodeField(body?.source),
              changes: body?.changes as AddCandidateInput['changes'],
              fileName: decodeField(body?.fileName),
              bytes,
              summary: decodeField(body?.summary),
              extensionId: decodeField(body?.extensionId)
            })
            return json(200, { candidate: { ...candidate, fileRef: null } })
          }
          if (segments[3] === 'adopt') {
            if (method !== 'POST') return json(405, { error: 'method' })
            const body = payload ?? {}
            let bytes: Buffer | undefined
            if (typeof body?.bytes === 'string' && body.bytes) {
              bytes = decodeDrawing(body.bytes, acapMaxDrawingBytes)
            }
            const { deliveryPath: _deliveryPath, ...version } =
              await adoptCandidate({
                taskId,
                sessionId: decodeField(body?.sessionId),
                candidateId: decodeField(body?.candidateId),
                acceptedChangeIds: body?.acceptedChangeIds as
                  | string[]
                  | undefined,
                bytes,
                fileName: decodeField(body?.fileName),
                summary: decodeField(body?.summary),
                adoptionKey: decodeField(body?.adoptionKey)
              })
            return json(200, { version })
          }
          if (
            process.env.ET_DSH_ENABLE_TEST_EXTENSION === '1' &&
            segments[3] === 'ext' &&
            segments[4] === 'generate'
          ) {
            const { generateStructuredCandidate } =
              await import('./test-extension.js')
            if (method !== 'POST') return json(405, { error: 'method' })
            const body = payload ?? {}
            const round = Number(body?.round)
            const candidate = await generateStructuredCandidate({
              taskId,
              sessionId: decodeField(body?.sessionId),
              kind: decodeField(body?.kind),
              round: Number.isInteger(round) ? round : undefined
            })
            return json(200, { candidate })
          }
          return json(404, { error: 'not-found' })
        } catch (error) {
          return errorResponse(error)
        }
      }
    }
  ]
}
