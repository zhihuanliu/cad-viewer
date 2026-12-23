import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'
import { setImmediate } from 'node:timers'

import { inWorkspace, registerDrawing } from '../dist/package/host/vault.js'
import { callRoute, owner, services } from './host-fixture.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'et-read-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(root, { recursive: true, force: true })
  })
  const { apply } = await import('../dist/package/index.js')
  const dir = join(root, 'et-cad', 'attachments')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 's.json'),
    JSON.stringify([
      { name: 'big.dxf', attachmentId: 'big', bytes: 128 * 1024 * 1024 + 1 },
      { name: 'short.dxf', attachmentId: 'short', bytes: 4 },
      { name: 'good.dxf', attachmentId: 'good', bytes: 3 },
      { name: 'path.dxf', attachmentId: 'path', path: 'path.dxf' }
    ])
  )
  const routes = new Map()
  const ctx = {
    ...services(root),
    on() {},
    effect: fn => fn(),
    webServer: { register: route => routes.set(route.path, route) },
    attachments: {
      async *readFileStream() {
        yield Buffer.from('abc')
      }
    }
  }
  apply(ctx)
  const request = (path, options) =>
    callRoute(
      routes.get('/et-dsh/' + path.split(/[/?]/)[0]),
      new Request('http://localhost/et-dsh/' + path, options)
    )
  return { ctx, request, root, routes }
}

test('a version download honors backpressure, keeps the DXF name and never caches session data', async t => {
  const { root, routes, request } = await fixture(t)
  const bytes = Buffer.from(
    '0\nSECTION\n2\nENTITIES\n' +
      '999\nCAD\n'.repeat(131072) +
      '0\nENDSEC\n0\nEOF\n'
  )
  const { drawingId } = await inWorkspace(root, () =>
    registerDrawing({
      sessionId: 's',
      name: '试图.DXF',
      source: { attachmentId: 'v1' },
      readBytes: async () => bytes
    })
  )
  const path = 'drawings/' + drawingId + '/versions/1?session=s'
  const req = Object.assign(Readable.from([]), {
    method: 'GET',
    url: '/et-dsh/' + path,
    headers: {}
  })
  const chunks = []
  const sink = new Writable({
    highWaterMark: 1,
    write(chunk, _encoding, done) {
      chunks.push(chunk)
      setImmediate(done)
    }
  })
  let status, headers
  sink.writeHead = (code, fields) => {
    status = code
    headers = fields
  }
  await routes.get('/et-dsh/drawings').handler(req, sink, owner)
  assert.equal(status, 200)
  assert.ok(
    chunks.length > 1,
    'a large version must not be buffered in a single write'
  )
  assert.deepEqual(Buffer.concat(chunks), bytes)
  assert.equal(headers['content-length'], String(bytes.length))
  assert.equal(headers['cache-control'], 'no-store')
  assert.ok(
    headers['content-disposition'].endsWith(encodeURIComponent('试图.DXF'))
  )
  const head = await request(path, { method: 'HEAD' })
  assert.equal(head.headers.get('content-length'), String(bytes.length))
  assert.equal(head.headers.get('cache-control'), 'no-store')
  assert.equal(head.body, null)
  assert.equal(
    (await request('drawings?session=s')).headers.get('cache-control'),
    'no-store'
  )
  assert.equal(
    (await request('drawings/' + drawingId + '/versions/2?session=s')).status,
    404
  )
})

test('disconnecting a task request cancels the pending DSH attachment read', async t => {
  const { ctx, request } = await fixture(t)
  const controller = new AbortController()
  let stopped = false
  ctx.attachments.readFileStream = async function* (_, signal) {
    controller.abort()
    await new Promise(resolve => setImmediate(resolve))
    stopped = signal.aborted
    yield Buffer.from('abc')
  }
  await assert.rejects(
    request('tasks', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        sessionId: 's',
        name: 'good.dxf',
        source: { attachmentId: 'good' }
      })
    }),
    { name: 'AbortError' }
  )
  assert.ok(stopped)
})

test('an ambiguous source cannot register workspace bytes as an uploaded attachment', async t => {
  const { ctx, request } = await fixture(t)
  const invoke = t.mock.fn(async () => ({
    offset: 0,
    eof: true,
    data: Buffer.from('0\nSECTION\n0\nEOF\n')
  }))
  ctx.typertGateway = { invoke }
  const response = await request('drawings/manual-start', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: 's',
      name: 'good.dxf',
      source: { attachmentId: 'good', path: 'different.dxf' }
    })
  })
  assert.equal(response.status, 400)
  assert.equal(invoke.mock.callCount(), 0)
})

test('task creation returns the drawing summary without its storage identity or private version fields', async t => {
  const { root, request } = await fixture(t)
  const { drawingId } = await inWorkspace(root, () =>
    registerDrawing({
      sessionId: 's',
      name: 'draft.dxf',
      source: { path: join(root, 'draft.dxf') },
      readBytes: async () => Buffer.from('0\nSECTION\n0\nEOF\n')
    })
  )
  const response = await request('tasks', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's', drawingId })
  })
  assert.equal(response.status, 200)
  const { task } = await response.json()
  assert.equal(task.drawing.currentVersion, 1)
  assert.equal(task.drawing.drawingId, drawingId)
  assert.equal(task.drawing.identity, undefined)
  assert.equal(task.drawing.versions, undefined)
})

test('attachment preview and task creation enforce the drawing limit before streaming', async t => {
  const { ctx, request } = await fixture(t)
  let reads = 0
  ctx.attachments.readFileStream = () => {
    reads++
    return []
  }
  assert.equal((await request('attachment/s/big')).status, 413)
  assert.equal(
    (
      await request('tasks', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: 's',
          source: { attachmentId: 'big' },
          name: 'big.dxf'
        })
      })
    ).status,
    413
  )
  assert.equal(reads, 0)
})

test('attachment reads reject truncated bytes and stop consuming a cancelled stream', async t => {
  const { ctx, request } = await fixture(t)
  assert.equal((await request('attachment/s/short')).status, 409)
  const controller = new AbortController()
  let consumed = 0
  ctx.attachments.readFileStream = async function* () {
    controller.abort()
    consumed++
    yield 'a'
    consumed++
    yield 'bc'
  }
  const response = await request('attachment/s/good', {
    signal: controller.signal
  })
  assert.equal(response.status, 499)
  assert.equal(consumed, 1)
})

test('workspace reads check declared size and EOF on every chunk', async t => {
  const { ctx, request } = await fixture(t)
  for (const [size, status] of [
    [2, 200],
    [3, 409],
    [1, 409],
    [129 * 1024 * 1024, 413]
  ]) {
    ctx.typertGateway = {
      invoke: async ({ args }) => {
        const offset = args.options.range.offset
        return {
          data: Buffer.from('x'),
          version: 'v1',
          offset,
          bytes: size,
          eof: offset === 1
        }
      }
    }
    assert.equal((await request('attachment/s/path')).status, status)
  }
})

test('a missing request body is a client input error', async t => {
  const { request } = await fixture(t)
  assert.equal((await request('tasks', { method: 'POST' })).status, 400)
})

test('version writes reject coerced numbers and nonexistent copy baselines', async t => {
  const { root, request } = await fixture(t)
  const bytes = Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n')
  const { drawingId } = await inWorkspace(root, () =>
    registerDrawing({
      sessionId: 's',
      name: 'base.dxf',
      source: { attachmentId: 'one' },
      readBytes: async () => bytes
    })
  )
  const write = (operation, body) => request(`drawings/${drawingId}/${operation}`, {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's', ...body })
  })
  const save = { requestId: 'copy', bytes: bytes.toString('base64') }
  const copy = { ...save, copyName: 'new.dxf' }
  assert.equal((await write('manual-save', copy)).status, 400)
  assert.equal((await write('manual-save', { ...copy, baseVersion: 2 })).status, 409)
  assert.equal((await write('manual-save', { ...save, baseVersion: '1' })).status, 400)
  assert.equal((await write('restore', { baseVersion: 1, version: true })).status, 400)
})

test('legacy upload, adoption and restore responses keep Host file paths private', async t => {
  const { root, request } = await fixture(t)
  const bytes = Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n')
  const { drawingId } = await inWorkspace(root, () =>
    registerDrawing({
      sessionId: 's',
      name: 'v1.dxf',
      source: { attachmentId: 'one' },
      readBytes: async () => bytes
    })
  )
  const post = async (path, body) => {
    const res = await request(path, {
      method: 'POST',
      body: JSON.stringify({ sessionId: 's', ...body })
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const { task } = await post('tasks', { drawingId })
  const base = 'tasks/' + task.taskId
  const { candidate } = await post(base + '/rounds/1/candidates', {
    baseVersion: 1,
    source: 'whole-dxf',
    fileName: 'v2.dxf',
    bytes: bytes.toString('base64')
  })
  const file = await request(
    base + '/candidates/' + candidate.candidateId + '/file?session=s'
  )
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes)
  const adopt = () =>
    post(base + '/adopt', { candidateId: candidate.candidateId })
  const adopted = await adopt()
  const retry = await adopt()
  const restored = await post('drawings/' + drawingId + '/restore', {
    baseVersion: 2,
    version: 1
  })
  assert.equal(candidate.fileRef, null)
  assert.deepEqual(
    [adopted, retry, restored].map(item => item.version.version),
    [2, 2, 3]
  )
  for (const item of [adopted, retry, restored])
    assert.equal(item.version.deliveryPath, undefined)
  const original = { source: { attachmentId: 'one' } }
  const state = await post('drawings/source-state', original)
  assert.equal(state.version, 3)
  assert.equal(state.revision, undefined)
  assert.equal(
    (await post('drawings/source-state', { versionDrawingId: drawingId }))
      .version,
    3
  )
  const { version, currentVersion } = await post('drawings/manual-start', {
    ...original,
    name: 'v1.dxf'
  })
  assert.deepEqual([version, currentVersion], [3, 3])
  const conflict = await request('drawings/' + drawingId + '/manual-save', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: 's',
      requestId: 'obsolete',
      baseVersion: 1,
      bytes: bytes.toString('base64')
    })
  })
  assert.equal(conflict.status, 409)
  for (const [baseVersion, status] of [
    [undefined, 400],
    [1, 409],
    ['3', 400]
  ]) {
    const response = await request('drawings/' + drawingId + '/restore', {
      method: 'POST',
      body: JSON.stringify({ sessionId: 's', version: 1, baseVersion })
    })
    assert.equal(response.status, status)
  }
  assert.equal((await post('drawings/source-state', original)).version, 3)
})

test('API requests must match the session identity provided by DSH', async t => {
  const { ctx, request, root } = await fixture(t)
  ctx.workspaceFiles.scopeOf = async () => ({
    sessionId: 'other',
    workspaceRoot: root
  })
  assert.equal((await request('drawings?session=s')).status, 403)
  assert.equal(
    (
      await request('tasks', {
        method: 'POST',
        body: JSON.stringify({ sessionId: ['s'] })
      })
    ).status,
    403
  )
})
