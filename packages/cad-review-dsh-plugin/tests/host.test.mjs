import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import { callRoute } from '../../cad-workbench-core/tests/host-fixture.mjs'
import { apply } from '../dist/package/index.js'

async function setup(t) {
  process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'cad-review-'))
  t.after(() => rm(process.env.DSH_HOME, { recursive: true, force: true }))
  let allow = true
  let root = '/ws'
  let onRead
  const handlers = {},
    tools = {},
    routes = []
  const session = { id: 'a' }
  const history = []
  const local = String.raw`C:\Users\Unicom\Downloads\0000-N0203-02~14+++楼通风空调_t4.dxf`
  const reads = []
  const host = {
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
    workspaceRegistry: {
      list: () => [
        { id: 'ws', sessionIds: ['a', 'b'] },
        { id: 'other', sessionIds: ['c'] }
      ]
    },
    workspaceFiles: {
      scopeOf: async sessionId => ({ sessionId, workspaceRoot: root })
    },
    attachments: {
      async *readFileStream(ref) {
        onRead?.()
        yield Buffer.from(ref.attachmentId)
      }
    }
  }
  apply(host)
  const event = (type, data) =>
    handlers['session/event'](session, { type, data })
  const send = content =>
    event('user/message', { source: { kind: 'user' }, content })
  const upload = id =>
    send([{ type: 'file', attachment: { name: 'A.dxf', attachmentId: id } }])
  const req = (path, body, sid = 'a', kind = 'owner') =>
    callRoute(
      routes.find(r => r.path === '/cad-review/api'),
      new Request('http://host/cad-review/api/' + path + '?session=' + sid, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      }),
      { principal: { kind } }
    )
  const state = async () => (await req('state')).json()
  const exec = (tool, args, agent = session, callId = 'c') =>
    tools['cad_review_' + tool].execute(args, {
      agent: { session: agent },
      callId,
      signal: new AbortController().signal
    })
  await upload('a1')
  const [drawing] = (await state()).drawings
  const scope = {
    drawingId: drawing.id,
    kind: 'objects',
    units: 4,
    entities: [{ id: '11', type: 'LINE', bounds: [0, 1, 2, 3], layer: '0' }]
  }
  const quote = async body => (await (await req('quote', body)).json()).ref
  const bind = async (turn, ref, extra = {}, kind = 'owner') => {
    await event('turn/start', { turn })
    await event('user/message', {
      source: { kind: 'user', principal: { kind } },
      content: [
        {
          type: 'text',
          text: JSON.stringify({ type: 'cad-review/v1', ref, ...extra })
        }
      ]
    })
  }
  return {
    restart() {
      routes.length = 0
      apply(host)
    },
    event,
    send,
    upload,
    req,
    state,
    exec,
    routes,
    reads,
    local,
    history,
    scope,
    quote,
    bind,
    revoke: () => {
      allow = false
    },
    move: () => {
      root = '/other'
    },
    whenRead: f => {
      onRead = f
    }
  }
}

test('DSH forwards quote POST via HTTP handler and preserves the workspace and origin checks', async t => {
  const { routes, state, scope, upload } = await setup(t)
  await upload('a1')
  const api = routes.find(r => r.path === '/cad-review/api')
  const { scopeId } = await state()
  const post = async (origin, identity = scopeId) => {
    // In DSH, resource routes return 405 before a POST can reach the plugin.
    if (api.resource) return new Response(null, { status: 405 })
    return callRoute(
      api,
      new Request(
        'http://127.0.0.1:3080/cad-review/api/quote?session=a&scopeId=' +
          identity,
        {
          method: 'POST',
          headers: {
            host: '127.0.0.1:3080',
            origin,
            'content-type': 'application/json'
          },
          body: JSON.stringify(scope)
        }
      )
    )
  }
  const ok = await post('http://127.0.0.1:3080')
  assert.equal(ok.status, 200)
  assert.ok((await ok.json()).ref)
  assert.equal((await post('http://other.test')).status, 403)
  assert.equal((await post('http://127.0.0.1:3080', 'stale')).status, 403)
})
test('only a sent scope in the owning session/turn can publish and locate', async t => {
  const {
    event,
    send,
    upload,
    req,
    state,
    exec,
    routes,
    reads,
    local,
    history,
    scope,
    revoke
  } = await setup(t)
  await upload('a1')
  const [d] = (await state()).drawings
  assert.equal(d.version, 1)
  assert.equal(await (await req('file/' + d.id)).text(), 'a1')
  assert.equal((await req('file/' + d.id, undefined, 'b')).status, 404)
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
    callRoute(
      routes.find(r => r.path === '/cad-review/api'),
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
  revoke()
  assert.equal((await uploadRaw('选择.dxf')).status, 403)
  assert.equal((await req('state')).status, 403)
  await assert.rejects(exec('context', { ref }))
})

const finding = {
  title: 'Length',
  status: 'difference',
  reason: 'Check',
  objectId: '11'
}

test('a second quote or a participant change invalidates the active turn', async t => {
  const { scope, quote, bind, exec, event } = await setup(t)
  const ref = await quote(scope)
  await bind(1, ref)
  await bind(1, await quote(scope))
  await assert.rejects(exec('context', { ref }))
  await bind(2, ref)
  await event('user/message', {
    source: { kind: 'user', principal: { kind: 'remote' } },
    content: [{ type: 'text', text: 'continue' }]
  })
  await assert.rejects(exec('context', { ref }))
})

test('question intent cannot append a new review', async t => {
  const { scope, quote, bind, exec } = await setup(t)
  const ref = await quote(scope)
  await bind(1, ref)
  const { ids } = await exec('publish', { ref, items: [finding] })
  await bind(2, ref, { intent: 'ask', resultId: ids[0] })
  assert.equal((await exec('context', { ref })).previous.id, ids[0])
  await assert.rejects(exec('publish', { ref, items: [finding] }))
})

test('concurrent delivery of one publication returns a single durable receipt', async t => {
  const { scope, quote, bind, exec, state, req } = await setup(t)
  const ref = await quote(scope)
  await bind(1, ref)
  const publish = () => exec('publish', { ref, items: [finding] })
  const [first, repeated] = await Promise.all([publish(), publish()])
  assert.deepEqual(first, repeated)
  await assert.rejects(
    exec('publish', { ref, items: [{ ...finding, title: 'Changed' }] })
  )
  await exec('publish', { ref, items: [finding] }, undefined, 'different')
  const before = await state()
  assert.equal(before.results.length, 2)
  assert.equal(before.receipts, undefined)
  const confirm = () => req('confirm', { id: first.ids[0] })
  await Promise.all([confirm(), confirm()])
  assert.equal((await state()).revision, before.revision + 1)
})

test('whole drawing coordinates stay within the frozen evidence envelope', async t => {
  const { scope, quote, bind, exec } = await setup(t)
  const ref = await quote({ ...scope, kind: 'whole' })
  await bind(1, ref)
  await assert.rejects(exec('locate', { ref, bounds: [0, 0, 1, 1] }))
  const { bounds } = await exec('context', { ref })
  assert.deepEqual(bounds, [0, 1, 2, 3])
  await exec('locate', { ref, bounds })
})

test('invalid or oversized geometry cannot become model evidence', async t => {
  const { scope, req } = await setup(t)
  for (const fields of [
    { text: 'x'.repeat(513) },
    { points: [{ x: 1, y: null, z: 2 }] },
    { id: ' ' },
    { radius: -1 },
    { unexpected: { command: 'run' } }
  ]) {
    const response = await req('quote', {
      ...scope,
      entities: [{ ...scope.entities[0], ...fields }]
    })
    assert.equal(response.status, 400, JSON.stringify(fields))
  }
})

test('owner path visibility also covers quotes, findings, focus and tools', async t => {
  const { local, send, state, quote, bind, exec, scope, req } = await setup(t)
  await send([{ type: 'text', text: '@' + local }])
  const drawingId = (await state()).drawings.at(-1).id
  const body = { ...scope, drawingId }
  const ref = await quote(body)
  await bind(1, ref)
  const { ids } = await exec('publish', { ref, items: [finding] })
  await exec('locate', { ref, objectId: '11' })
  const remote = (path, body) => req(path, body, 'a', 'remote')
  const visible = await (await remote('state')).json()
  assert.equal(visible.drawings.length, 1)
  assert.deepEqual(visible.results, [])
  assert.equal(visible.focus, undefined)
  assert.equal((await remote('quote', body)).status, 403)
  assert.equal((await remote('confirm', { id: ids[0] })).status, 403)
  await bind(2, ref, {}, 'remote')
  await assert.rejects(exec('context', { ref }))
})

test('access is checked again after streaming and when the workspace root changes', async t => {
  const { scope, quote, bind, exec, move, whenRead, revoke, req } =
    await setup(t)
  const ref = await quote(scope)
  await bind(1, ref)
  move()
  await assert.rejects(exec('context', { ref }))
  whenRead(revoke)
  assert.equal((await req('file/' + scope.drawingId)).status, 403)
})

test('an open workbench cannot reuse an old state cursor after a principal or root change', async t => {
  const { state, req, move } = await setup(t)
  const { revision, scopeId } = await state()
  assert.ok(scopeId)
  const cursor = 'a&since=' + revision + '&scopeId=' + scopeId
  assert.equal((await req('state', undefined, cursor)).status, 204)
  assert.equal((await req('state', undefined, cursor, 'remote')).status, 403)
  move()
  assert.equal((await req('state', undefined, cursor)).status, 403)
})

test('large evidence pages have a byte budget and report omitted geometry', async t => {
  const { scope, quote, bind, exec } = await setup(t)
  const points = Array.from({ length: 64 }, (_, i) => ({
    x: i,
    y: i,
    z: 0,
    bulge: 0,
    startWidth: 0,
    endWidth: 0
  }))
  const entities = Array.from({ length: 30 }, (_, i) => ({
    ...scope.entities[0],
    type: 'LWPOLYLINE',
    id: String(i),
    points,
    vertices: 100
  }))
  entities.push({
    id: 'missing',
    type: 'TEXT',
    layer: '0',
    text: 'a'.repeat(512),
    textLength: 600
  })
  const ref = await quote({ ...scope, kind: 'whole', entities })
  await bind(1, ref)
  let offset = 0
  const seen = []
  do {
    const page = await exec('context', { ref, offset })
    assert.ok(Buffer.byteLength(JSON.stringify(page.entities)) <= 32768)
    assert.equal(page.truncated, 31)
    assert.equal(page.unbounded, 1)
    seen.push(...page.entities.map(e => e.id))
    offset = page.nextOffset
  } while (offset !== undefined)
  assert.deepEqual(
    seen,
    entities.map(e => e.id)
  )
})

test('invalid attachment metadata cannot enter the session index', async t => {
  const { send, state } = await setup(t)
  for (const attachment of [
    { name: 'A.dxf', attachmentId: 'path:fake' },
    { name: 'A.dxf', attachmentId: 'fake', bytes: -1 },
    { name: 'A\nB.dxf', attachmentId: 'bad' }
  ])
    await send([{ type: 'file', attachment }])
  assert.equal((await state()).drawings.length, 1)
})

test('workspace links are read-only, session-scoped and pinned to an adopted version', async t => {
  const { req, state, restart, revoke, upload, send } = await setup(t)
  const drawingId = 'd-' + 'a'.repeat(20)
  const root = join(
    process.env.DSH_HOME,
    'et-cad',
    'workspaces',
    createHash('sha256').update('ws').digest('hex')
  )
  const files = join(root, 'files', drawingId)
  const meta = join(root, 'drawings', drawingId + '.json')
  await mkdir(files, { recursive: true })
  await mkdir(join(root, 'drawings'), { recursive: true })
  const versions = [1, 2].map(version => ({
    version,
    format: 'dxf',
    fileName: 'A.dxf',
    adoptedBy: { sessionId: 'private' }
  }))
  const metadata = JSON.stringify({
    drawingId,
    identity: 'private',
    currentVersion: 2,
    versions
  })
  await writeFile(meta, metadata)
  for (const i of [1, 2, 3])
    await writeFile(join(files, i + '.dxf'), 'version ' + i)
  const link = { drawingId, version: 1 }
  const available = await (await req('workspace')).json()
  assert.deepEqual(available.drawings, [
    { drawingId, version: 2, name: 'A.dxf' },
    { ...link, name: 'A.dxf' }
  ])
  assert.deepEqual(
    (await (await req('workspace', undefined, 'c')).json()).drawings,
    []
  )
  assert.equal((await req('link', link, 'c')).status, 404)
  assert.equal((await req('link', { ...link, version: 3 })).status, 404)
  for (const body of [
    { ...link, drawingId: '../x' },
    { drawingId },
    { ...link, version: '1' }
  ])
    assert.equal((await req('link', body)).status, 400)
  const submit = async () => (await req('link', link)).json()
  const [{ id }, retry] = await Promise.all([submit(), submit()])
  assert.ok(id)
  assert.equal(id, retry.id)
  const second = await (await req('link', { ...link, version: 2 })).json()
  assert.notEqual(second.id, id)
  restart()
  assert.equal(await (await req('file/' + id)).text(), 'version 1')
  assert.equal(await (await req('file/' + second.id)).text(), 'version 2')
  assert.equal((await req('file/' + id, undefined, 'b')).status, 404)
  await send([
    {
      type: 'file',
      attachment: {
        attachmentId: 'workspace:' + drawingId + ':1',
        name: 'fake.dxf'
      }
    }
  ])
  await upload('a2')
  assert.deepEqual(
    (await state()).drawings.map(d => [d.version, d.workspaceDrawingId]),
    [
      [1, undefined],
      [1, drawingId],
      [2, drawingId],
      [2, undefined]
    ]
  )
  assert.equal(await readFile(meta, 'utf8'), metadata)
  revoke()
  assert.equal((await req('workspace')).status, 403)
  assert.equal((await req('file/' + id)).status, 403)
})

test('exact overlap groups reversed lines and circles only on the same layer in the quoted scope', async t => {
  const { scope, quote, req, state, bind, exec } = await setup(t)
  const start = { x: 0, y: 1, z: 0 },
    end = { x: 2, y: 3, z: 0 }
  const line = { ...scope.entities[0], type: 'Line', start, end }
  const circle = {
    ...line,
    type: 'Circle',
    center: start,
    normal: { x: 0, y: 0, z: 1 },
    radius: 1
  }
  const ref = await quote({
    ...scope,
    entities: [
      line,
      { ...line, id: '12', start: end, end: start },
      { ...line, id: '13', layer: 'x' },
      { ...circle, id: '14' },
      { ...circle, id: '15' },
      { ...line, id: '16', end: start },
      { ...scope.entities[0], id: '17' }
    ]
  })
  const overlap = () => req('overlap', { ref })
  const result = await (await overlap()).json()
  assert.deepEqual([result.checked, result.total, result.omitted], [5, 7, 0])
  assert.deepEqual(await (await overlap()).json(), result)
  const items = (await state()).results
  assert.deepEqual(
    items.map(i => i.objectIds),
    [
      ['11', '12'],
      ['14', '15']
    ]
  )
  assert.deepEqual(
    items.map(i => i.id),
    result.ids
  )
  assert.ok(
    items.every(
      i =>
        i.source === 'geometry' &&
        i.type === 'overlap' &&
        i.status === 'difference'
    )
  )
  await bind(1, ref, { resultId: result.ids[0], intent: 'ask' })
  assert.deepEqual((await exec('context', { ref })).previous.objectIds, [
    '11',
    '12'
  ])
  assert.equal((await req('overlap', { ref }, 'b')).status, 404)
})

test('structured findings preserve safe data and bind confirmations to the declared form', async t => {
  const { scope, quote, req, state, bind, exec } = await setup(t)
  const ref = await quote(scope)
  await bind(1, ref)
  const form = {
    ...finding,
    type: 'dimensions',
    ui: { type: 'form' },
    data: {
      fields: [{ key: 'decision', label: 'Decision', options: ['yes', 'no'] }],
      values: [2.1, 2.2]
    }
  }
  const publish = item => exec('publish', { ref, items: [item] })
  for (const extra of [
    { ui: { type: 'html' } },
    { ui: { type: 'form', html: 'example' } },
    { data: JSON.parse('{"__proto__":42}') },
    { data: { fields: [...form.data.fields, ...form.data.fields] } },
    { data: { value: 'x'.repeat(32769) } },
    { objectIds: ['11'] },
    { objectId: undefined, objectIds: ['12'] }
  ])
    await assert.rejects(publish({ ...form, ...extra }))
  const {
    ids: [id]
  } = await publish(form)
  const confirm = answers => req('confirm', { id, answers })
  for (const answers of [
    undefined,
    {},
    { decision: 'other' },
    { decision: 'yes', foo: 'x' }
  ])
    assert.equal((await confirm(answers)).status, 400)
  assert.equal((await confirm({ decision: 'yes' })).status, 200)
  assert.equal((await confirm({ decision: 'no' })).status, 409)
  const [row] = (await state()).results
  assert.deepEqual(row.data, form.data)
  assert.deepEqual(row.ui, form.ui)
  assert.deepEqual(row.answers, { decision: 'yes' })
  assert.equal(row.source, 'skill')
})

test('assembly candidates cannot escape the published finding or claim a match without evidence', async t => {
  const { scope, quote, req, state } = await setup(t)
  const ref = await quote(scope)
  const data = { balloon_number: 7, is_consistent: true, balloon_point: [1, 2] }
  const item = { ...finding, type: 'assembly', status: 'consistent', data }
  const submit = data => req('results', { ref, items: [{ ...item, data }] })
  for (const extra of [
    { balloon_point: [90, 100] },
    { attempts: [{ matched_segments: [{ start: [1, 2], end: [50, 99] }] }] }
  ])
    assert.equal((await submit({ ...data, ...extra })).status, 400)
  assert.equal((await submit(data)).status, 200)
  assert.deepEqual((await state()).results.map(r => r.status), ['unknown'])
})

test('manual import validates locations and deduplicates a batch without trusting user metadata', async t => {
  const { scope, quote, req, state } = await setup(t)
  const ref = await quote(scope)
  const item = {
    ...finding,
    source: 'geometry',
    confirmedAt: 1,
    data: { value: 2 },
    ui: { type: 'comparison' }
  }
  const submit = items => req('results', { ref, items })
  assert.equal(
    (await submit([item, { ...item, objectId: 'fake' }])).status,
    400
  )
  assert.equal((await state()).results.length, 0)
  const receipt = await (await submit([item])).json()
  assert.deepEqual(await (await submit([item])).json(), receipt)
  const { results } = await state()
  assert.equal(results.length, 1)
  assert.equal(results[0].source, 'import')
  assert.equal(results[0].confirmedAt, undefined)
  assert.equal(results[0].id, receipt.ids[0])
})

test('a 100000-object snapshot and 200 findings survive Host reload without duplicate delivery', async t => {
  const { scope, quote, bind, exec, state, restart, req } = await setup(t)
  const entities = Array.from({ length: 100000 }, (_, i) => ({
    id: String(i),
    type: 'LINE',
    layer: '0',
    bounds: [i, 0, i + 1, 1],
    start: { x: i, y: 0, z: 0 },
    end: { x: i + 1, y: 1, z: 0 }
  }))
  const snapshot = { ...scope, kind: 'whole', entities }
  const ref = await quote(snapshot)
  await bind(1, ref)
  const tail = await exec('context', { ref, offset: 99999 })
  assert.equal(tail.entities[0].id, '99999')
  assert.deepEqual(tail.bounds, [0, 0, 100000, 1])
  const items = entities.slice(-200).map(e => ({ ...finding, objectId: e.id }))
  const publish = () => exec('publish', { ref, items })
  await assert.rejects(exec('publish', { ref, items: [...items, finding] }))
  await assert.rejects(
    exec('publish', {
      ref,
      items: [...items.slice(1), { ...finding, objectId: 'missing' }]
    })
  )
  assert.equal((await state()).results.length, 0)
  const receipt = await publish()
  assert.equal(receipt.ids.length, 200)
  const id = receipt.ids[0]
  const { confirmedAt } = await (await req('confirm', { id })).json()
  assert.ok(confirmedAt)
  restart()
  await assert.rejects(publish())
  await bind(1, ref)
  assert.deepEqual(await publish(), receipt)
  const stored = await state()
  assert.equal(stored.results.length, 200)
  assert.equal(stored.results[0].confirmedAt, confirmedAt)
  assert.deepEqual(stored.results.at(-1).bounds, [99999, 0, 100000, 1])
})
