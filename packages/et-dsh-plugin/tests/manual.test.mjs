/* global globalThis */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { AcDbDatabase, AcDbLine } from '@mlightcad/data-model'
import { transformSync } from 'esbuild'

import * as geometry from '../geometry-info.ts'
import * as limits from '../host/limits.ts'
import * as changes from '../viewer/changes.ts'
import * as context from '../viewer/context.ts'

const { AcApDraftRecovery } = load('../viewer/AcApDraftRecovery.ts', {})

// Keep the real database and editor logic while replacing browser-only dependencies.
function load(path, imports) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  const mod = {}
  new Function('module', 'require', code)(mod, id => imports[id])
  return mod.exports
}
let committed
const noop = () => {}
const { ManualEditor } = load('../viewer/manual.ts', {
  '../host/limits.js': limits,
  vue: { shallowReactive: x => x },
  '@mlightcad/cad-simple-viewer': {
    AcEdOpenMode: { Review: 0 },
    eventBus: {
      on: (_name, fn) => {
        committed = fn
      },
      off: noop
    },
    getSessionUndo: () => ({ clear: noop, recordDb: noop }),
    getMarkupHistory: () => ({ clear: noop }),
    acapNotifyUndoStackChanged: noop
  },
  '../../cad-agent-core/src/session/createDocManagerSession.js': {
    createDocManagerSession: () => ({})
  },
  './AcApDraftRecovery.ts': { AcApDraftRecovery },
  './context.ts': context,
  '../geometry-info.ts': geometry,
  './changes.ts': changes,
  './locale.ts': { acuiManualText: x => x, acuiWorkspaceText: x => x },
  './preview.ts': { toBase64: b => Buffer.from(b).toString('base64') }
})
globalThis.window = {
  setInterval: noop,
  addEventListener: noop,
  clearTimeout: noop,
  setTimeout: noop
}
globalThis.document = { addEventListener: noop }
globalThis.BroadcastChannel = undefined
function fixture() {
  const database = new AcDbDatabase()
  const doc = { database, switchEditingMode: noop }
  const event = { addEventListener: noop, removeEventListener: noop }
  const manager = {
    curDocument: doc,
    curView: { selectionSet: { ids: [] } },
    commandManager: {},
    editor: { events: { commandWillStart: event, commandEnded: event } }
  }
  const editor = new ManualEditor(
    manager,
    's',
    new WeakMap([[doc, 'sample']]),
    noop
  )
  const draft = { doc, drawingId: 'd', version: 1 }
  Object.assign(editor.state, { draft, editing: true })
  editor.bind(draft)
  editor.recovery.transaction = async () => {}
  return editor
}
test('lock permits registered measurement commands and rejects drawing commands', () => {
  const e = fixture()
  for (const name of [
    'measuredistance',
    'measurearea',
    'measureangle',
    'measurearc',
    'measurepoint',
    'measurecontinuous'
  ])
    assert.equal(e.readCommand(name), true)
  assert.equal(e.readCommand('line'), false)
})

test('first share exports once without creating an edit', async t => {
  const e = fixture()
  const calls = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({})
  )
  await e.share()
  assert.equal(calls.mock.callCount(), 1)
  assert.equal(e.state.position, 0)
  assert.equal(e.state.dirty, false)
})
test('failed storage prevents share and navigation and allows retry', async t => {
  const e = fixture()
  const calls = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({})
  )
  e.record('line')
  e.recovery.transaction = async () => {
    throw Error('QuotaExceededError')
  }
  await assert.rejects(e.share())
  assert.equal(calls.mock.callCount(), 0)
  e.state.offline = true
  assert.equal(await e.leave(), false)
  assert.ok(e.state.draft)
  e.recovery.transaction = async () => {}
  assert.equal(await e.leave(), true)
})
test('late save response cannot clear newer edits', async t => {
  const e = fixture()
  e.record('line')
  t.mock.method(globalThis, 'fetch', async () => {
    e.record('direct')
    return Response.json({ drawingId: 'd', version: 2, name: 'sample.dxf' })
  })
  await e.run(() => e.save())
  assert.equal(e.state.version, 2)
  assert.equal(e.state.dirty, true)
  assert.ok(e.state.snapshotId)
})
test('lost save responses reuse the original request and bytes', async t => {
  const e = fixture()
  e.record('line')
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent.push(JSON.parse(options.body))
    if (sent.length === 1) throw Error('response lost')
    return Response.json({ drawingId: 'd', version: 2, name: 'sample.dxf' })
  })
  await e.run(() => e.save())
  assert.equal(e.state.dirty, true)
  await e.run(() => e.save())
  assert.equal(e.state.dirty, false)
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0], sent[1])
})
test('direct edits cannot enter a locked database', () => {
  const e = fixture()
  const doc = e.state.draft.doc
  const db = doc.database
  const guard = load('../../cad-simple-viewer/src/util/AcApEditPolicy.ts', {})
  const policy = load('../../cad-simple-viewer/src/util/AcApDatabaseEdit.ts', {
    './AcApEditPolicy.js': guard,
    '../editor/global/eventBus.js': { eventBus: { emit: noop } }
  })
  guard.acapBindEditPolicy(db, () => doc.editPolicy)
  for (const key of [
    'locked',
    'offline',
    'sending',
    'busy',
    'confirming',
    'reviewing',
    'pendingReceipt'
  ]) {
    e.state[key] = true
    assert.throws(() =>
      policy.acapRunDatabaseEdit(db, 'test', () =>
        db.tables.blockTable.modelSpace.appendEntity(new AcDbLine())
      )
    )
    assert.equal(db.transactionManager.canUndo(), false)
    e.state[key] = false
  }
})

test('two commits in one turn create two steps, backup creates none', async () => {
  const e = fixture()
  const db = e.state.draft.doc.database
  for (let i = 0; i < 2; i++) {
    db.runDatabaseEdit('line', () =>
      db.tables.blockTable.modelSpace.appendEntity(
        new AcDbLine({ x: 0, y: i, z: 0 }, { x: 1, y: i, z: 0 })
      )
    )
    committed()
  }
  const rev = e.state.snapshotId
  assert.ok(await e.backup())
  assert.equal(e.state.position, 2)
  assert.equal(e.state.snapshotId, rev)
})
test('a lost receipt is retried without applying the move twice', async t => {
  const e = fixture()
  const { doc } = e.state.draft
  const db = doc.database
  const line = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 })
  db.tables.blockTable.modelSpace.appendEntity(line)
  e.live = { getDocument: () => doc }
  e.manager.events = { documentActivated: { dispatch: noop } }
  e.hash = 'old'
  e.state.snapshotId = 'before'
  e.state.confirming = true
  const groups = [
    {
      groupId: 'g',
      intent: 'move',
      ops: [{ op: 'move', objectIds: [line.objectId], dx: 500, dy: 0 }]
    }
  ]
  await e.confirm(
    groups,
    'move',
    { token: 'token', hash: 'old', expires: Date.now() + 30000, diff: [] },
    'candidate',
    'task'
  )
  let online = false
  t.mock.method(globalThis, 'fetch', async () => {
    if (!online) throw Error('network')
    return Response.json({ status: 'applied' })
  })
  assert.equal(await e.reconcile(), false)
  assert.ok(e.blocked)
  online = true
  assert.equal(await e.reconcile(), true)
  assert.equal(line.startPoint.x, 500)
  assert.equal(e.state.position, 1)
  assert.ok(db.transactionManager.undo())
  assert.equal(db.transactionManager.canUndo(), false)
})

test('a read reference from the original attachment uses V1 after the head advances', async t => {
  const e = fixture()
  e.state.draft = undefined
  e.sources.set('sample', { name: 'sample.dxf' })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json(
      url.endsWith('manual-start')
        ? { drawingId: 'd', name: 'sample.dxf', currentVersion: 2, version: 2 }
        : { task: { taskId: 't' } }
    )
  })
  assert.deepEqual(await e.readReference({ objectIds: ['1E'] }), {
    drawingId: 'd',
    version: 1,
    taskId: 't'
  })
  assert.equal(requests[1].baselineVersion, 1)
})
