import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'

import { callRoute, services } from './host-fixture.mjs'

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
      routes.get('/et-dsh/' + path.split('/')[0]),
      new Request('http://localhost/et-dsh/' + path, options)
    )
  return { ctx, request }
}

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
