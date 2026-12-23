import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'

import {
  observeAttachments,
  readAttachmentIndex
} from '../dist/package/host/attachments.js'
import { services } from './host-fixture.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'cad-archive-'))
  const home = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(async () => {
    if (home === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = home
    await rm(root, { recursive: true, force: true })
  })
  const bytes = Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n')
  const attachment = {
    name: 'site.dxf',
    attachmentId: 'a',
    bytes: bytes.length
  }
  const session = { id: 's' }
  const read = t.mock.fn(async function* () {
    yield bytes
  })
  let listener, dispose
  const ctx = {
    ...services(root),
    attachments: { readFileStream: read },
    effect: fn => (dispose = fn()),
    on: (_, fn) => (listener = fn)
  }
  observeAttachments(ctx)
  const emit = principal =>
    listener(session, {
      type: 'user/message',
      data: {
        source: { kind: 'user', principal },
        content: [{ type: 'file', attachment }]
      }
    })
  return { root, bytes, ctx, emit, read, dispose: () => dispose?.() }
}

test('a session reader may preview an upload but cannot publish a workspace drawing', async t => {
  const { root, ctx, emit, read } = await fixture(t)
  ctx.remoteAccess.decide = ({ action }) => ({
    kind: action === 'etCad/write' ? 'deny' : 'allow'
  })
  await emit({ kind: 'reader' })
  assert.equal((await readAttachmentIndex('s')).length, 1)
  assert.equal(read.mock.callCount(), 0)
  await assert.rejects(readdir(join(root, 'drawings')), { code: 'ENOENT' })
})

for (const change of ['revoked', 'workspace changed', 'plugin unloaded']) {
  test(
    'attachment archive stops when ' + change + ' during a read',
    async t => {
      const { root, bytes, ctx, emit, dispose } = await fixture(t)
      ctx.attachments.readFileStream = async function* () {
        yield bytes
        if (change === 'revoked')
          ctx.remoteAccess.decide = () => ({ kind: 'deny' })
        if (change === 'workspace changed')
          ctx.workspaceFiles.scopeOf = async sessionId => ({
            sessionId,
            workspaceRoot: join(root, 'other')
          })
        if (change === 'plugin unloaded') dispose()
      }
      await emit()
      await assert.rejects(readdir(join(root, 'drawings')), { code: 'ENOENT' })
      await assert.rejects(readdir(join(root, 'other')), { code: 'ENOENT' })
    }
  )
}

test('owner messages still archive the exact drawing once across retries', async t => {
  const { root, bytes, emit } = await fixture(t)
  await Promise.all([emit(), emit()])
  assert.deepEqual(await readdir(join(root, 'drawings')), ['site.dxf'])
  assert.deepEqual(await readFile(join(root, 'drawings', 'site.dxf')), bytes)
  if (process.env.ET_DSH_DEBUG !== '1')
    await assert.rejects(readFile(join(root, 'et-cad', 'debug.log')), {
      code: 'ENOENT'
    })
})
