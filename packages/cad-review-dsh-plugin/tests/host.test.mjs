import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import { apply } from '../dist/package/index.js'

test('only a sent scope in the owning session/turn can publish and locate', async t => {
  process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'cad-review-'))
  t.after(() => rm(process.env.DSH_HOME, { recursive: true, force: true }))
  let allow = true
  const handlers = {},
    tools = {},
    routes = []
  const session = { id: 'a' }
  const history = []
  const local = String.raw`C:\Users\Unicom\Downloads\0000-N0203-02~14+++楼通风空调_t4.dxf`
  const reads = []
  apply({
    sessions: {
      get: id => (id === 'a' ? { readEvents: async () => history } : undefined)
    },
    typertGateway: {
      invoke: async ({ args }) => {
        reads.push(args.path)
        return { offset: 0, data: Buffer.from('DXF'), eof: true, bytes: 3 }
      }
    },
    effect: f => f(),
    on: (name, f) => (handlers[name] = f),
    tools: { register: tool => (tools[tool.name] = tool) },
    webServer: { register: r => routes.push(r) },
    remoteAccess: { decide: () => ({ kind: allow ? 'allow' : 'deny' }) },
    workspaceRegistry: { list: () => [{ id: 'ws', sessionIds: ['a', 'b'] }] },
    workspaceFiles: {
      scopeOf: async sessionId => ({ sessionId, workspaceRoot: '/ws' })
    },
    attachments: {
      async *readFileStream(ref) {
        yield Buffer.from(ref.attachmentId)
      }
    }
  })
  const event = (type, data) =>
    handlers['session/event'](session, { type, data })
  const send = content =>
    event('user/message', { source: { kind: 'user' }, content })
  const upload = id =>
    send([{ type: 'file', attachment: { name: 'A.dxf', attachmentId: id } }])
  const req = (path, body, sid = 'a') =>
    routes
      .find(r => r.path === '/cad-review/api')
      .resource(
        new Request('http://host/cad-review/api/' + path + '?session=' + sid, {
          method: body ? 'POST' : 'GET',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        }),
        { principal: { kind: 'owner' } }
      )
  const state = async () => (await req('state')).json()
  const exec = (tool, args, agent = session) =>
    tools['cad_review_' + tool].execute(args, {
      agent: { session: agent },
      callId: 'c',
      signal: new AbortController().signal
    })
  await upload('a1')
  await upload('a1')
  const [d] = (await state()).drawings
  assert.equal(d.version, 1)
  assert.equal(await (await req('file/' + d.id)).text(), 'a1')
  assert.equal((await req('file/' + d.id, undefined, 'b')).status, 404)
  const scope = {
    drawingId: d.id,
    kind: 'objects',
    units: 4,
    entities: [{ id: '11', type: 'LINE', bounds: [0, 1, 2, 3], layer: '0' }]
  }
  const region = { ...scope, kind: 'region', bounds: [0, 0, 5, 5] }
  assert.equal(
    (await req('quote', { ...region, bounds: [1, 1, 1, 1] })).status,
    400
  )
  assert.equal(
    (await req('quote', { ...region, bounds: [2, 2, 3, 3] })).status,
    400
  )
  assert.equal((await req('quote', { ...scope, entities: [] })).status, 400)
  const whole = {
    ...scope,
    kind: 'whole',
    entities: Array.from({ length: 25 }, (_, i) => ({
      ...scope.entities[0],
      id: String(i)
    }))
  }
  const { ref: wholeRef } = await (await req('quote', whole)).json()
  const { ref } = await (await req('quote', scope)).json()
  assert.ok(ref)
  const result = {
    objectId: '11',
    title: 'Length',
    status: 'difference',
    reason: '2 mm',
    actual: '12',
    expected: '10'
  }
  const publish = items => exec('publish', { ref, items })
  await assert.rejects(publish([result]))
  await event('turn/start', { turn: 1 })
  await send([
    {
      type: 'text',
      text: '> ' + JSON.stringify({ type: 'cad-review/v1', ref })
    }
  ])
  await req('quote', {
    ...scope,
    entities: [{ ...scope.entities[0], id: '12' }]
  })
  await upload('a2')
  assert.deepEqual(
    (await state()).drawings.map(d => d.version),
    [1, 2]
  )
  assert.equal((await exec('context', { ref })).entities[0].id, '11')
  await assert.rejects(exec('context', { ref }, { id: 'b' }))
  await assert.rejects(publish([{ ...result, objectId: '12' }]))
  await assert.rejects(publish([{ ...result, status: 'fake' }]))
  await assert.rejects(publish([{ ...result, bounds: [100, 100, 101, 101] }]))
  await exec('locate', { ref, objectId: '11' })
  assert.deepEqual((await state()).focus.bounds, [0, 1, 2, 3])
  await publish([result])
  const [item] = (await state()).results
  assert.equal(item.drawingId, d.id)
  assert.deepEqual(item.bounds, [0, 1, 2, 3])
  assert.equal((await req('confirm', { id: item.id })).status, 200)
  assert.ok((await state()).results[0].confirmedAt)
  await event('turn/end', { turn: 1 })
  await assert.rejects(publish([result]))
  await event('turn/start', { turn: 2 })
  await send([
    {
      type: 'text',
      text: JSON.stringify({ type: 'cad-review/v1', ref, resultId: item.id })
    }
  ])
  assert.equal((await exec('context', { ref })).previous.id, item.id)
  await publish([{ ...result, status: 'consistent' }])
  assert.equal((await state()).results[1].parentId, item.id)
  await event('turn/start', { turn: 3 })
  await send([
    {
      type: 'text',
      text: JSON.stringify({ type: 'cad-review/v1', ref: wholeRef })
    }
  ])
  await assert.rejects(publish([result]))
  const page = await exec('context', { ref: wholeRef })
  assert.equal(page.total, 25)
  assert.equal(page.nextOffset, 24)
  const tail = await exec('context', { ref: wholeRef, offset: page.nextOffset })
  assert.equal(tail.entities.length, 1)
  assert.equal(tail.nextOffset, undefined)
  await event('turn/start', { turn: 4 })
  await send([
    { type: 'text', text: JSON.stringify({ type: 'cad-review/v1', ref }) }
  ])
  const mention = text => ({
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text }] }
  })
  history.push(
    mention('@' + local + ' 这是待审核的图纸'),
    mention('@' + local + ' 请查看')
  )
  const restored = (await state()).drawings
  assert.equal(restored.length, 3)
  assert.equal(restored[2].name, local.split('\\').pop())
  assert.equal((await state()).drawings.length, 3)
  assert.equal(await (await req('file/' + restored[2].id)).text(), 'DXF')
  assert.deepEqual(reads, [local])
  await send([{ type: 'text', text: '@"C:\\图纸 1.dwg"' }])
  assert.equal((await state()).drawings.at(-1).name, '图纸 1.dwg')
  await event('user/message', {
    source: { kind: 'user', principal: { kind: 'remote' } },
    content: [{ type: 'text', text: '@C:\\remote.dxf' }]
  })
  assert.equal((await state()).drawings.length, 4)
  const uploadRaw = name =>
    routes
      .find(r => r.path === '/cad-review/api')
      .resource(
        new Request(
          'http://host/cad-review/api/import?session=a&name=' +
            encodeURIComponent(name),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: 'snapshot'
          }
        ),
        { principal: { kind: 'owner' } }
      )
  assert.equal((await uploadRaw('../file.dxf')).status, 400)
  const imported = await (await uploadRaw('选择.dxf')).json()
  assert.equal((await (await uploadRaw('选择.dxf')).json()).id, imported.id)
  assert.equal(await (await req('file/' + imported.id)).text(), 'snapshot')
  allow = false
  assert.equal((await uploadRaw('选择.dxf')).status, 403)
  assert.equal((await req('state')).status, 403)
  await assert.rejects(exec('context', { ref }))
})
