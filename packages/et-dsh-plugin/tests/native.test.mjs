import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

import { AcDbDatabase, AcDbLine, AcDbText } from '@mlightcad/data-model'

import { acapCommitProposal, exportDxfBytes } from '../viewer/changes.ts'
import { callRoute, services } from './host-fixture.mjs'
const installed = process.env.ET_TEST_PLUGIN_ROOT
  ? pathToFileURL(join(process.env.ET_TEST_PLUGIN_ROOT, 'index.js'))
  : new URL('../dist/package/index.js', import.meta.url)
const { AcApWorker } = await import(new URL('./host/compute.js', installed))
const {
  inWorkspace,
  registerDrawing,
  publishWorkspaceDrawing,
  saveManualVersion
} = await import(new URL('./host/vault.js', installed))
const { apply } = await import(installed)
const db = new AcDbDatabase()
function line(y) {
  const e = new AcDbLine({ x: 0, y, z: 0 }, { x: 100, y, z: 0 })
  db.tables.blockTable.modelSpace.appendEntity(e)
  return e.objectId
}
const id = line(0),
  other = line(1)
const bytes = exportDxfBytes(db)
const refs = [{ purpose: 'target', selection: { objectIds: [id] } }]
const changes = [
  {
    groupId: 'move',
    intent: 'X +500',
    ops: [{ op: 'move', objectIds: [id], dx: 500, dy: 0 }]
  }
]
test('real DXF round trip preserves handles and simulations never mutate the baseline', async t => {
  const worker = new AcApWorker(bytes, refs, [])
  t.after(() => worker.close())
  const run = (name, args = {}) =>
    worker.run(name, args, new AbortController().signal)
  const before = await run('query', { limit: 1 })
  assert.equal(before.items[0].id, id)
  assert.equal((await run('query', { offset: 1 })).items[0].id, other)
  assert.equal((await run('measure', { objectIds: [id] })).length, 100)
  const result = await run('validate', { changes, units: db.insunits })
  assert.equal(result.diff[0].after.start.x, 500)
  assert.deepEqual(await run('query', { limit: 1 }), before)
  await assert.rejects(run('validate', { changes, units: 1 }))
  await assert.rejects(
    run('validate', {
      changes: [...changes, { ...changes[0], groupId: 'other' }],
      units: db.insunits
    })
  )
  await assert.rejects(
    run('validate', {
      changes: [{ ...changes[0], ops: [{ op: 'erase', objectIds: [other] }] }],
      units: db.insunits
    })
  )
})

async function trackedDrawing(t) {
  const root = await mkdtemp(join(tmpdir(), 'et-native-'))
  process.env.DSH_HOME = root
  t.after(() => rm(root, { recursive: true, force: true }))
  const routes = [],
    tools = new Map(),
    handlers = [],
    disposers = []
  let grant = 'allowed-once'
  const session = { id: 's1', header: {} }
  const ctx = {
    ...services(root),
    get: () => ({ request: async () => grant }),
    on: (name, fn) => name === 'session/event' && handlers.push(fn),
    effect: fn => disposers.push(fn()),
    webServer: {
      register: r => {
        routes.push(r)
        return () => routes.splice(routes.indexOf(r), 1)
      }
    },
    tools: {
      register: tool => {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      }
    }
  }
  apply(ctx)
  t.after(() =>
    disposers
      .splice(0)
      .reverse()
      .forEach(dispose => dispose())
  )
  assert.equal(tools.size, 7)
  assert.ok(tools.has('et_cad_split'))
  const sessionId = session.id
  const { drawingId } = await inWorkspace(root, () =>
    registerDrawing({
      sessionId,
      name: 'test.dxf',
      source: { attachmentId: 'sample' },
      readBytes: async () => bytes
    })
  )
  const path = '/et-dsh/drawings/' + drawingId
  const request = async (url, body) =>
    callRoute(
      routes.find(r => url.startsWith(r.path)),
      new Request(
        'http://localhost' + url + (body ? '' : '?session=s1'),
        body
          ? { method: 'POST', body: JSON.stringify({ sessionId, ...body }) }
          : {}
      )
    )
  const state = async () => (await request(path + '/state')).json()
  const draftRevision = 'a'.repeat(32)
  assert.equal(
    (
      await request(path + '/revision', {
        previousRevision: null,
        draftRevision,
        baseVersion: 1
      })
    ).status,
    200
  )
  return {
    root,
    routes,
    tools,
    handlers,
    disposers,
    session,
    ctx,
    sessionId,
    drawingId,
    path,
    request,
    state,
    draftRevision,
    setGrant(value) {
      grant = value
    }
  }
}
// An opt-in test for a loopback-only server. Only synthetic entities leave this process.
async function askLocalModel(run, context) {
  async function chat(body) {
    const response = await fetch('http://127.0.0.1:49184/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        model: 'cad-test',
        temperature: 0,
        max_tokens: 180,
        ...body
      })
    })
    assert.equal(response.status, 200)
    return (await response.json()).choices[0].message
  }
  const measure = await run('measure', {
    objectIds: [context.refs[0].selection.hit.id]
  })
  assert.equal(measure.length, 100)
  const answer = await chat({
    messages: [
      {
        role: 'user',
        content:
          '根据测量工具返回值 ' +
          JSON.stringify({ length: measure.length }) +
          '，所选线段的长度是多少？只输出数字，保留图纸单位，不转换。/no_think'
      }
    ]
  })
  assert.equal(Number(answer.content.trim()), measure.length)
  const plan = await chat({
    messages: [
      {
        role: 'user',
        content:
          '图纸有点引用 a。可切图的矩形范围如下 ' +
          JSON.stringify(context.rectangles) +
          '。请用工具把这个矩形框单独导出为 DXF，保留原图。/no_think'
      }
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'et_cad_split',
          description: '把图纸中的指定矩形单独导出为 DXF',
          parameters: {
            type: 'object',
            properties: {
              mode: { type: 'string', enum: ['rectangle'] },
              quoteId: { type: 'string', description: '矩形的引用 ID' }
            },
            required: ['mode', 'quoteId'],
            additionalProperties: false
          }
        }
      }
    ]
  })
  assert.equal(plan.tool_calls?.length, 1, JSON.stringify(plan))
  const call = plan.tool_calls[0].function
  assert.equal(call.name, 'et_cad_split')
  const args = JSON.parse(call.arguments)
  assert.deepEqual(args, { mode: 'rectangle', quoteId: 'c' })
  console.log(
    'Local model measured',
    answer.content.trim(),
    'and requested',
    call.name,
    JSON.stringify(args)
  )
  return args
}
test('read-only CAD turn uses only the point and region still present at submit', async t => {
  const {
    root,
    setGrant,
    sessionId,
    session,
    handlers,
    tools,
    request,
    drawingId,
    draftRevision
  } = await trackedDrawing(t)
  const { task } = await (
    await request('/et-dsh/tasks', {
      drawingId,
      baselineVersion: 1,
      draftRevision,
      snapshotId: draftRevision,
      snapshotBytes: Buffer.from(bytes).toString('base64'),
      readOnly: true,
      refs: []
    })
  ).json()
  const base = {
    type: 'cad-context/v1',
    taskId: task.taskId,
    source: { sessionId, drawingId, version: 1 },
    fingerprint: task.snapshotHash
  }
  const text = [
    { quoteId: 'a', pointWcs: [1, 0], hit: { objectId: id } },
    { quoteId: 'c', bboxWcs: [-1, -1, 105, 2] }
  ]
    .map(q => '> ' + JSON.stringify({ ...base, ...q }))
    .join('\n\n')
  const event = (type, data) =>
    handlers.forEach(fn => fn(session, { type, data }))
  event('turn/start', { turn: 1 })
  event('user/message', {
    source: { kind: 'user' },
    content: [{ type: 'text', text }]
  })
  const run = (name, args = {}) =>
    tools.get('et_cad_' + name).execute(
      { taskId: task.taskId, ...args },
      {
        agent: { session },
        signal: new AbortController().signal,
        callId: 'test'
      }
    )
  const context = await run('get_context')
  assert.equal(context.refs.length, 2)
  assert.equal(context.baselineVersion, 1)
  assert.equal(context.canPropose, false)
  const split =
    process.env.ET_CAD_LOCAL_MODEL === '1'
      ? await askLocalModel(run, context)
      : { mode: 'rectangle', quoteId: 'c' }
  await assert.rejects(run('split', { ...split, quoteId: 'a' }), /rectangle/)
  await assert.rejects(run('split', { ...split, path: '/another/file' }))
  setGrant('denied')
  await assert.rejects(run('split', split))
  setGrant('allowed-once')
  if (process.env.ET_CAD_PYTHON) {
    const runs = await Promise.allSettled([
      run('split', split),
      run('split', split)
    ])
    const success = runs.find(r => r.status === 'fulfilled')
    const failure = runs.find(r => r.status === 'rejected')
    assert.ok(success && failure)
    assert.match(failure.reason.message, /already running/)
    const result = success.value
    assert.equal(result.output_count, 1)
    assert.equal(result.preview_status, 'ok')
    const manifest = JSON.parse(
      await readFile(join(root, result.manifest), 'utf8')
    )
    assert.equal(manifest.fingerprint, task.snapshotHash)
    assert.deepEqual(manifest.bbox, [-1, -1, 105, 2])
    assert.ok((await readFile(join(root, result.files[0]))).length)
    assert.ok((await readFile(join(root, result.previews[0]))).length)
    assert.equal((await run('get_context')).canPropose, false)
  }
  assert.equal(context.refs[0].selection.hit.id, id)
  assert.equal(
    (await run('query', { bboxWcs: context.refs[1].selection.bboxWcs })).total,
    2
  )
  event('turn/end', { turn: 1, reason: { kind: 'completed' } })
})
test('quoted point supports approved circle proposals', async t => {
  const {
    state,
    setGrant,
    sessionId,
    session,
    handlers,
    tools,
    request,
    drawingId,
    draftRevision
  } = await trackedDrawing(t)
  const { task } = await (
    await request('/et-dsh/tasks', {
      drawingId,
      baselineVersion: 1,
      draftRevision,
      snapshotId: draftRevision,
      snapshotBytes: Buffer.from(bytes).toString('base64'),

      refs: []
    })
  ).json()
  const base = {
    type: 'cad-context/v1',
    taskId: task.taskId,
    source: { sessionId, drawingId, version: 1 },
    fingerprint: task.snapshotHash
  }
  const text = [
    { quoteId: 'a', pointWcs: [1, 0], hit: { objectId: id } },
    { quoteId: 'c', bboxWcs: [0, -1, 5, 2] }
  ]
    .map(q => '> ' + JSON.stringify({ ...base, ...q }))
    .join('\n\n')
  const event = (type, data) =>
    handlers.forEach(fn => fn(session, { type, data }))
  event('turn/start', { turn: 1 })
  event('user/message', {
    source: { kind: 'user' },
    content: [{ type: 'text', text }]
  })
  const run = (name, args = {}) =>
    tools.get('et_cad_' + name).execute(
      { taskId: task.taskId, ...args },
      {
        agent: { session },
        signal: new AbortController().signal,
        callId: 'test'
      }
    )
  const context = await run('get_context')
  assert.equal(context.refs.length, 2)
  assert.equal(context.refs[0].selection.hit.id, id)
  assert.equal(
    (await run('query', { bboxWcs: context.refs[1].selection.bboxWcs })).total,
    2
  )
  const circle = {
    units: 4,
    changes: [
      {
        groupId: 'circle',
        intent: 'circle',
        ops: [
          {
            op: 'add',
            type: 'circle',
            data: { center: { x: 1, y: 0 }, radius: 5 }
          }
        ]
      }
    ]
  }
  await run('validate', circle)
  assert.equal((await state()).locked, false)
  setGrant('denied')
  await assert.rejects(run('propose_changes', { ...circle, summary: 'Circle' }))
  assert.equal((await state()).locked, false)
  setGrant('allowed-once')
  assert.equal(
    (await run('propose_changes', { ...circle, summary: 'Circle' })).status,
    'pending-designer-confirmation'
  )
  assert.equal((await state()).locked, true)
  event('turn/end', { turn: 1, reason: { kind: 'completed' } })
  for (let i = 0; i < 100 && (await state()).locked; i++)
    await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal((await state()).locked, false)
})
test('native turn boundaries, workspace exclusion, claim, receipt and unload', async t => {
  const {
    routes,
    tools,
    handlers,
    disposers,
    session,
    ctx,
    sessionId,
    drawingId,
    path,
    request,
    state,
    draftRevision,
    setGrant
  } = await trackedDrawing(t)
  const { task } = await (
    await request('/et-dsh/tasks', {
      drawingId,
      baselineVersion: 1,
      draftRevision,
      snapshotId: draftRevision,
      snapshotBytes: Buffer.from(bytes).toString('base64'),
      refs
    })
  ).json()
  let taskId = task.taskId
  const taskUrl = '/et-dsh/tasks/' + taskId
  const event = (type, data) =>
    handlers.forEach(fn => fn(session, { type, data }))
  const start = turn => event('turn/start', { turn })
  const end = (turn, kind) => event('turn/end', { turn, reason: { kind } })
  const message = (type, principal) =>
    event('user/message', {
      source: { kind: 'user', principal },
      content: [
        { type: 'text', text: '> ' + JSON.stringify({ type, taskId }) },
        { type: 'text', text: 'move' }
      ]
    })
  const run = (
    name,
    args = {},
    subject = session,
    signal = new AbortController().signal
  ) =>
    tools
      .get('et_cad_' + name)
      .execute(
        { taskId, ...args },
        { agent: { session: subject }, signal, callId: 'test' }
      )
  const proposal = { changes, units: 4, summary: 'Move' }
  start(0)
  message('cad-task/v1', { kind: 'guest' })
  await assert.rejects(run('get_context'))
  assert.equal((await state()).locked, false)
  end(0, 'completed')
  start(1)
  message('cad-context/v1')
  assert.equal((await run('query')).total, 2)
  assert.deepEqual(await run('capture'), { available: false })
  assert.equal((await state()).locked, false)
  await assert.rejects(run('propose_changes', proposal))
  end(1, 'completed')
  start(2)
  message('cad-task/v1')
  assert.equal((await run('get_context')).count, 2)
  assert.equal((await state()).locked, true)
  assert.equal(
    (
      await (
        await request('/et-dsh/drawings/source-state', {
          source: { attachmentId: 'sample' }
        })
      ).json()
    ).locked,
    true
  )
  assert.equal(
    (
      await (
        await request('/et-dsh/drawings/source-state', {
          source: { attachmentId: 'other' }
        })
      ).json()
    ).locked,
    false
  )
  await assert.rejects(run('query', {}, { id: 'different' }))
  const child = {
    id: 'foreign',
    header: { origin: 'subagent', parentSession: sessionId }
  }
  const list = ctx.workspaceRegistry.list
  ctx.workspaceRegistry.list = () => [
    { id: 'unrelated', sessionIds: [child.id] }
  ]
  await assert.rejects(run('query', {}, child))
  ctx.workspaceRegistry.list = list
  assert.equal((await run('query', {}, child)).total, 2)
  await assert.rejects(
    run('propose_changes', proposal, {
      id: 'child',
      header: { origin: 'subagent', parentSession: sessionId }
    })
  )
  assert.equal(
    (await request(path + '/manual-save', { draftRevision })).status,
    409
  )
  assert.equal((await request(path + '/restore', {})).status, 409)
  assert.equal((await request(taskUrl + '/adopt', {})).status, 409)
  assert.equal(
    (
      await request(path + '/revision', {
        baseVersion: 1,
        previousRevision: draftRevision,
        draftRevision: null
      })
    ).status,
    409
  )
  await assert.rejects(run('query', {}, session, AbortSignal.abort()))
  assert.equal((await state()).locked, true)
  setGrant('rejected')
  await assert.rejects(run('propose_changes', proposal))
  setGrant('allowed-once')
  await run('propose_changes', proposal)
  end(2, 'aborted')
  start(3)
  message('cad-task/v1')
  await run('get_context')
  const decide = ctx.remoteAccess.decide
  ctx.remoteAccess.decide = () => ({ kind: 'deny' })
  await assert.rejects(run('query'))
  ctx.remoteAccess.decide = decide
  await t.waitFor(async () => assert.equal((await state()).locked, false))
  assert.equal((await state()).locked, false)
  start(4)
  message('cad-task/v1')
  const { candidateId } = await run('propose_changes', proposal)
  end(2, 'completed')
  assert.equal((await state()).locked, true)
  end(4, 'completed')
  const review = () =>
    request(taskUrl + '/review', { candidateId, acceptedChangeIds: ['move'] })
  const results = await Promise.all([review(), review()])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const { token } = await results.find(r => r.ok).json()
  const receipt = { candidateId, token, revision: 'b'.repeat(32) }
  assert.equal(
    (await request(taskUrl + '/receipt', { ...receipt, token: 'old' })).status,
    409
  )
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now + 40000)
  assert.equal(
    (await (await request(taskUrl)).json()).task.rounds[0].candidates.at(-1)
      .status,
    'uncertain'
  )
  for (let i = 0; i < 2; i++)
    assert.equal((await request(taskUrl + '/receipt', receipt)).status, 200)
  clock.mock.restore()
  assert.equal(
    (
      await request(taskUrl + '/receipt', {
        ...receipt,
        revision: 'c'.repeat(32)
      })
    ).status,
    409
  )
  assert.equal((await review()).status, 409)
  assert.equal((await state()).version, 1)
  const record = (await (await request(taskUrl)).json()).task
  assert.deepEqual(
    record.rounds[0].candidates.map(c => c.status),
    ['discarded', 'applied']
  )
  start(5)
  message('cad-task/v1')
  await assert.rejects(run('query'))
  assert.equal((await state()).locked, false)
  end(5, 'completed')
  const next = await request('/et-dsh/tasks', {
    drawingId,
    baselineVersion: 1,
    draftRevision: receipt.revision,
    snapshotId: receipt.revision,
    snapshotBytes: Buffer.from(bytes).toString('base64'),
    refs
  })
  assert.equal(next.ok, true)
  taskId = (await next.json()).task.taskId
  start(6)
  message('cad-task/v1')
  assert.equal((await run('query')).total, 2)
  assert.deepEqual(await run('capture'), { available: false })
  assert.equal((await state()).locked, true)
  // During unload a pending capture must reject and the owner must release its worker.
  const close = t.mock.method(AcApWorker.prototype, 'close')
  const capture = assert.rejects(run('capture'))
  await t.waitFor(async () => assert.ok((await state()).capture))
  const route = routes.find(r => path.startsWith(r.path))
  disposers
    .splice(0)
    .reverse()
    .forEach(dispose => dispose())
  await capture
  assert.equal(close.mock.callCount(), 1)
  await t.waitFor(async () => {
    const response = await callRoute(
      route,
      new Request('http://localhost' + path + '/state?session=s1')
    )
    assert.equal((await response.json()).locked, false)
  })
  assert.equal(tools.size, 0)
  assert.equal(routes.length, 0)
})

test('failed groups roll back earlier geometry and do not add undo history', () => {
  const database = new AcDbDatabase()
  const e = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 })
  database.tables.blockTable.modelSpace.appendEntity(e)
  database.transactionManager.clearUndoStack()
  const group = id => ({
    groupId: id,
    intent: 'translate',
    ops: [{ op: 'move', objectIds: [id], dx: 32, dy: 0 }]
  })
  assert.throws(() =>
    acapCommitProposal(database, [group(e.objectId), group('FFFF')], 'AI')
  )
  assert.equal(
    database.tables.blockTable.getEntityById(e.objectId).startPoint.x,
    0
  )
  assert.equal(database.transactionManager.canUndo(), false)
})

test('one hundred changes share a native undo record', () => {
  const db = new AcDbDatabase()
  const objects = Array.from({ length: 100 }, (_, y) => {
    const e = new AcDbLine({ x: 0, y, z: 0 }, { x: 5, y, z: 0 })
    db.tables.blockTable.modelSpace.appendEntity(e)
    return e.objectId
  })
  db.transactionManager.clearUndoStack()
  acapCommitProposal(
    db,
    objects.map((id, index) => ({
      groupId: String(index),
      intent: 'shift',
      ops: [{ op: 'move', objectIds: [id], dx: 500, dy: 0 }]
    })),
    'AI'
  )
  const check = x =>
    objects.forEach(id =>
      assert.equal(db.tables.blockTable.getEntityById(id).startPoint.x, x)
    )
  check(500)
  assert.ok(db.transactionManager.undo())
  check(0)
  assert.equal(db.transactionManager.canUndo(), false)
  assert.ok(db.transactionManager.redo())
  check(500)
})

test('worker rejects protected geometry and limits, cancellation discards only its copy', async t => {
  const controller = new AbortController()
  const worker = new AcApWorker(
    bytes,
    [{ purpose: 'preserve', selection: { bboxWcs: [-1, -1, 1, 1] } }],
    []
  )
  t.after(() => worker.close())
  const pending = worker.run('get_context', {}, controller.signal)
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  await assert.rejects(pending)
  const run = (name, args) =>
    worker.run(name, args, new AbortController().signal)
  assert.equal((await run('query', {})).total, 2)
  await assert.rejects(run('validate', { changes, units: 4 }), /protected/)
  await assert.rejects(run('query', { limit: 201 }), /range/)
  await assert.rejects(
    run('measure', {
      points: [
        { x: '0', y: 2 },
        { x: 3, y: 4 }
      ]
    }),
    /point/
  )
  assert.equal(
    (
      await run('measure', {
        points: [
          { x: 0, y: 0 },
          { x: 3, y: 4 }
        ]
      })
    ).distance,
    5
  )
  await assert.rejects(
    run('validate', {
      changes: [
        {
          groupId: 'large',
          intent: 'add',
          ops: Array(1001).fill({
            op: 'add',
            type: 'point',
            data: { position: { x: 1, y: 2 } }
          })
        }
      ],
      units: 4
    }),
    /limit/
  )
  const copy = new AcDbDatabase()
  const e = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 2, y: 1, z: 0 })
  copy.tables.blockTable.modelSpace.appendEntity(e)
  copy.tables.layerTable.getAt('0').isLocked = true
  const locked = new AcApWorker(exportDxfBytes(copy), [], [])
  t.after(() => locked.close())
  await assert.rejects(
    locked.run(
      'validate',
      {
        changes: [
          {
            groupId: 'lock',
            intent: 'erase',
            ops: [{ op: 'erase', objectIds: [e.objectId] }]
          }
        ],
        units: 4
      },
      new AbortController().signal
    ),
    /Protected layer/
  )
})

test('tracked save retries bind request to published bytes', async t => {
  const { path, request, state, draftRevision } = await trackedDrawing(t)
  const save = body => request(path + '/manual-save', body)
  const body = {
    baseVersion: 1,
    requestId: 'retry',
    draftRevision,
    bytes: Buffer.from(bytes).toString('base64')
  }
  const altered = Buffer.concat([
    Buffer.from(bytes),
    Buffer.from('\n')
  ]).toString('base64')
  const first = await save(body)
  assert.equal(first.status, 200)
  const again = await save(body)
  assert.equal(again.status, 200)
  assert.deepEqual(await again.json(), await first.json())
  assert.equal((await save({ ...body, bytes: altered })).status, 409)
  assert.equal((await state()).version, 2)
  const stored = await request(path + '/versions/2')
  assert.equal(stored.status, 200)
  const published = new Uint8Array(await stored.arrayBuffer())
  assert.deepEqual(Buffer.from(published), Buffer.from(bytes))
  const reader = new AcApWorker(published, refs, [])
  t.after(() => reader.close())
  const query = await reader.run(
    'query',
    { limit: 1 },
    new AbortController().signal
  )
  assert.equal(query.items[0].start.x, 0)
  assert.equal(
    (
      await request(path + '/revision', {
        baseVersion: 2,
        previousRevision: null,
        draftRevision
      })
    ).status,
    200
  )
  const copy = {
    ...body,
    baseVersion: 2,
    requestId: 'copy',
    copyName: 'copy.dxf'
  }
  const created = await save(copy)
  assert.equal(created.status, 200)
  assert.deepEqual(await (await save(copy)).json(), await created.json())
  assert.equal((await save({ ...copy, bytes: altered })).status, 409)
})

test('spatial constraints check the moved geometry and do not authorize distant additions', async t => {
  const worker = new AcApWorker(
    bytes,
    [
      ...refs,
      { purpose: 'preserve', selection: { bboxWcs: [490, -10, 610, 10] } }
    ],
    []
  )
  t.after(() => worker.close())
  const validate = ops =>
    worker.run(
      'validate',
      { units: db.insunits, changes: [{ groupId: 'a', intent: 'test', ops }] },
      new AbortController().signal
    )
  await assert.rejects(validate(changes[0].ops), /protected/)
  await assert.rejects(
    validate([
      { op: 'add', type: 'point', data: { position: { x: 999, y: 999 } } }
    ]),
    /target/
  )
})

test('horizontal rectangles retain elevation and reject mixed elevations', () => {
  const database = new AcDbDatabase()
  const rectangle = z => [
    {
      groupId: 'g',
      intent: 'rectangle',
      ops: [
        {
          op: 'add',
          type: 'rectangle',
          data: { corner1: { x: 1, y: 2, z: 12 }, corner2: { x: 5, y: 7, z } }
        }
      ]
    }
  ]
  const [id] = acapCommitProposal(database, rectangle(12), 'test')
  assert.equal(database.tables.blockTable.getEntityById(id).elevation, 12)
  assert.throws(() => acapCommitProposal(database, rectangle(13), 'test'))
})

test('worker reads text and elevated polyline vertices from a round-tripped DXF', async t => {
  const database = new AcDbDatabase()
  const text = new AcDbText()
  text.textString = 'ROOM-101'
  database.tables.blockTable.modelSpace.appendEntity(text)
  const [id] = acapCommitProposal(
    database,
    [
      {
        groupId: 'g',
        intent: 'trace',
        ops: [
          {
            op: 'add',
            type: 'polyline',
            data: {
              points: [
                { x: 1, y: 2, z: -12 },
                { x: 5, y: 9, z: -12 }
              ]
            }
          }
        ]
      }
    ],
    'test'
  )
  const w = new AcApWorker(exportDxfBytes(database), [], [])
  t.after(() => w.close())
  const { items } = await w.run(
    'query',
    { objectIds: [text.objectId, id] },
    new AbortController().signal
  )
  assert.equal(items[0].text, 'ROOM-101')
  assert.equal(items[1].elevation, -12)
  assert.deepEqual(
    items[1].points.map(p => p.z),
    [-12, -12]
  )
})

test('a point or partial window cannot select a diagonal for deletion', async t => {
  const database = new AcDbDatabase()
  const line = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 10, y: 10, z: 0 })
  database.tables.blockTable.modelSpace.appendEntity(line)
  for (const selection of [{ pointWcs: [0, 9] }, { bboxWcs: [0, 8, 1, 9] }]) {
    const worker = new AcApWorker(
      exportDxfBytes(database),
      [{ purpose: 'target', selection }],
      []
    )
    t.after(() => worker.close())
    await assert.rejects(
      worker.run(
        'validate',
        {
          units: database.insunits,
          changes: [
            {
              groupId: 'g',
              intent: 'remove',
              ops: [{ op: 'erase', objectIds: [line.objectId] }]
            }
          ]
        },
        new AbortController().signal
      ),
      /outside-target/
    )
  }
})

test('a quote reuses only the verified DXF version and respects draft ownership', async t => {
  const { request, drawingId, draftRevision } = await trackedDrawing(t)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const start = await (
    await request('/et-dsh/drawings/manual-start', {
      name: 'test.dxf',
      source: { attachmentId: 'sample' },
      quote: true
    })
  ).json()
  assert.equal(start.sha256, hash)
  assert.equal(start.quoteState.revision, draftRevision)
  const post = extra =>
    request('/et-dsh/tasks', {
      drawingId,
      draftRevision,
      snapshotId: draftRevision,
      baselineVersion: 1,
      snapshotSourceHash: hash,
      refs: [],
      ...extra
    })
  const compressed = snapshotGzip =>
    post({ snapshotSourceHash: undefined, snapshotGzip })
  assert.equal((await compressed('invalid')).status, 400)
  const uploaded = await compressed(gzipSync(bytes).toString('base64'))
  assert.equal(uploaded.status, 200)
  assert.equal((await uploaded.json()).task.snapshotHash, hash)
  assert.equal((await post({ snapshotSourceHash: '0'.repeat(64) })).status, 409)
  assert.equal((await post({ snapshotBytes: 'x' })).status, 400)
  assert.equal((await post({ draftRevision: 'f'.repeat(32) })).status, 409)
  const response = await post({})
  assert.equal(response.status, 200)
  const { task } = await response.json()
  assert.equal(task.snapshotHash, hash)
  assert.deepEqual(
    Buffer.from(
      await (
        await request('/et-dsh/tasks/' + task.taskId + '/snapshot')
      ).arrayBuffer()
    ),
    Buffer.from(bytes)
  )
})

test('read access permits references to registered drawings and cannot register or edit drawings', async t => {
  const { request, ctx, drawingId, draftRevision, path } =
    await trackedDrawing(t)
  ctx.remoteAccess.decide = ({ action }) => ({
    kind: ['etCad/read', 'session/events'].includes(action) ? 'allow' : 'deny'
  })
  const readSource = attachmentId =>
    request('/et-dsh/drawings/manual-start', {
      readOnly: true,
      name: 'test.dxf',
      source: { attachmentId }
    })
  assert.equal((await readSource('sample')).status, 200)
  assert.equal((await readSource('new')).status, 403)
  const body = {
    readOnly: true,
    drawingId,
    draftRevision,
    baselineVersion: 1,
    snapshotId: draftRevision,
    snapshotBytes: Buffer.from(bytes).toString('base64'),
    refs: []
  }
  assert.equal((await request('/et-dsh/tasks', body)).status, 200)
  assert.equal(
    (await request('/et-dsh/tasks', { ...body, readOnly: false })).status,
    403
  )
  assert.equal((await request(path + '/manual-save', body)).status, 403)
})

test('a Flash workspace attachment copy resolves its archived content after a new version is saved', async t => {
  const { request, ctx, sessionId, drawingId } = await trackedDrawing(t)
  const { workspaceRoot } = await ctx.workspaceFiles.scopeOf(sessionId)
  const original = Buffer.from(bytes)
  const published = await inWorkspace(workspaceRoot, () =>
    publishWorkspaceDrawing({
      root: workspaceRoot,
      sessionId,
      name: 'test.dxf',
      requestId: 'sample',
      attachmentId: 'sample',
      bytes: original
    })
  )
  assert.equal(published.drawingId, drawingId)
  const newer = new AcDbDatabase()
  newer.tables.blockTable.modelSpace.appendEntity(
    new AcDbLine({ x: 10, y: 10, z: 0 }, { x: 20, y: 20, z: 0 })
  )
  const updated = Buffer.from(exportDxfBytes(newer))
  await inWorkspace(workspaceRoot, () =>
    saveManualVersion(drawingId, 1, sessionId, 'save-v2', updated)
  )
  assert.deepEqual(await readFile(published.path), original)
  const body = {
    name: 'test.dxf',
    source: { path: published.path },
    verifyContent: true
  }
  const originalHash = createHash('sha256').update(original).digest('hex')
  const updatedHash = createHash('sha256').update(updated).digest('hex')
  const edit = await (
    await request('/et-dsh/drawings/manual-start', body)
  ).json()
  assert.equal(edit.currentVersion, 2)
  assert.equal(edit.version, 2)
  assert.equal(edit.sha256, updatedHash)
  ctx.remoteAccess.decide = ({ action }) => ({
    kind: ['etCad/read', 'session/events'].includes(action) ? 'allow' : 'deny'
  })

  const read = sourceHash =>
    request('/et-dsh/drawings/manual-start', {
      ...body,
      readOnly: true,
      sourceHash
    })
  const matched = await (await read(originalHash)).json()
  assert.equal(matched.currentVersion, 2)
  assert.equal(matched.version, 1)
  assert.equal(matched.sha256, originalHash)
  assert.equal((await (await read(updatedHash)).json()).version, 2)
  assert.equal((await read('f'.repeat(64))).status, 409)
  assert.equal((await read('invalid')).status, 400)
  const revision = 'c'.repeat(32)
  const quote = await request('/et-dsh/tasks', {
    drawingId,
    baselineVersion: matched.version,
    readOnly: true,
    snapshotId: revision,
    draftRevision: revision,
    snapshotBytes: original.toString('base64'),
    refs: []
  })
  assert.equal(quote.status, 200)
  assert.equal((await quote.json()).task.baselineVersion, 1)
})
