/* global globalThis */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'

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
let applied
const noop = () => {}
const { ManualEditor } = load('../viewer/manual.ts', {
  '../host/limits.js': limits,
  vue: { shallowReactive: x => x },
  '@mlightcad/cad-simple-viewer': {
    AcEdOpenMode: { Review: 0 },
    eventBus: {
      on: (name, fn) => {
        if (name === 'session-db-edit-committed') committed = fn
        if (name === 'session-db-history-applied') applied = fn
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

test('late state responses cannot lock another drawing at the same version', async t => {
  const editor = fixture()
  t.mock.method(globalThis, 'fetch', async () => {
    editor.state.draft.drawingId = 'copy'
    return Response.json({ version: 3, locked: true })
  })
  await editor.refreshLock()
  assert.equal(editor.state.locked, false)
  assert.equal(editor.conflict, false)
})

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

test('large Flash sidebar snapshots compress only when smaller and preserve whole-drawing intent', async t => {
  const prior = globalThis.window.location
  globalThis.window.location = { pathname: '/dsh/et-dsh/viewer/' }
  t.after(() => {
    globalThis.window.location = prior
  })
  const bytes = Buffer.alloc(1024 * 1024, 65)
  t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  for (const mode of ['selection', 'whole']) {
    const e = fixture()
    t.mock.method(e, 'exportBytes', () => bytes)
    const data = await e.share(mode)
    assert.ok(data.snapshotGzip)
    assert.equal(data.snapshotBytes, undefined)
    assert.deepEqual(
      gunzipSync(Buffer.from(data.snapshotGzip, 'base64')),
      bytes
    )
    assert.equal(!!data.wholeDrawing, mode === 'whole')
  }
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

test('first clean DXF quote sends the verified source digest and skips a separate state request', async t => {
  const e = fixture()
  e.state.draft = undefined
  e.state.editing = false
  const doc = e.manager.curDocument
  doc.openMode = 0
  e.remember('sample', 'sample.dxf')
  const bytes = changes.exportDxfBytes(doc.database)
  const hash = 'ab'.repeat(32)
  e.quoteSources.set(doc, Promise.resolve(hash))
  e.rememberQuoteFile(doc, new Blob([bytes]))
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    if (url.endsWith('/manual-start'))
      return Response.json({
        drawingId: 'd',
        currentVersion: 1,
        version: 1,
        name: 'sample.dxf',
        sha256: hash,
        quoteState: { locked: false, version: 1 }
      })
    return Response.json({})
  })
  t.mock.method(e, 'exportBytes', () =>
    assert.fail('must not re-export an unmodified DXF')
  )
  const result = await e.share('quote')
  assert.equal(result.snapshotBytes, undefined)
  assert.equal(result.snapshotSourceHash, hash)
  assert.deepEqual(calls, [
    '../drawings/manual-start',
    '../drawings/d/revision'
  ])
})

test('a synchronized quote retains the editable task for approved proposals', async t => {
  const e = fixture()
  const posted = []
  window.parent = { postMessage: message => posted.push(message) }
  window.location = { origin: 'http://localhost' }
  t.after(() => {
    delete window.parent
    delete window.location
  })
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('/revision')) return Response.json({ ok: true })
    assert.equal(body.readOnly, undefined)
    return Response.json({
      task: { taskId: 't-123456789abc', snapshotHash: 'ab'.repeat(32) }
    })
  })
  await e.prepareQuote(noop)
  const quote = await e.conversationSnapshot()
  assert.equal(quote.readOnly, false)
  assert.equal(quote.taskId, posted[0].task.taskId)
  assert.equal(quote.fingerprint, posted[0].task.snapshotHash)
  assert.equal(calls.mock.callCount(), 2)
})

test('an advanced head invalidates a cached writable quote without relabelling the old snapshot', async t => {
  const e = fixture()
  e.quote.cache = {
    doc: e.state.draft.doc,
    key: e.quoteKey(),
    taskId: 't-123456789abc',
    readOnly: false,
    drawingId: 'd',
    version: 1
  }
  assert.equal((await e.conversationSnapshot()).readOnly, false)
  e.state.latestVersion = 2
  const calls = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body)
    assert.equal(body.readOnly, true)
    assert.equal(body.baselineVersion, 1)
    return Response.json({ task: { taskId: 't-deadbeef1234' } })
  })
  await e.prepareQuote(noop)
  const quote = await e.conversationSnapshot()
  assert.equal(quote.readOnly, true)
  assert.equal(quote.version, 1)
  assert.equal(quote.taskId, 't-deadbeef1234')
  assert.equal(await e.conversationSnapshot(), quote)
  assert.equal(calls.mock.callCount(), 1)
})

test('a stale editable revision still permits a read-only conversation quote', async t => {
  const e = fixture()
  e.state.offline = true
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body)
    sent.push(body)
    return Response.json({ task: { taskId: 't-123456789abc' } })
  })
  assert.equal(e.blocked, true)
  assert.equal(e.quoteBlocked, false)
  await e.prepareQuote(noop)
  const quote = await e.conversationSnapshot()
  assert.equal(quote.taskId, 't-123456789abc')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].readOnly, true)
  assert.equal(sent[0].baselineVersion, 1)
  assert.equal(e.state.offline, true)
  assert.equal(e.state.snapshotId, undefined)
  e.state.offline = false
  e.state.locked = true
  assert.equal(e.blocked, true)
  assert.equal(e.quoteBlocked, false)
  assert.equal(await e.conversationSnapshot(), quote)
  assert.equal(sent.length, 1)
})

test('a rejected revision update does not leave quote mode without a snapshot', async t => {
  const e = fixture()
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    sent.push({ url, body })
    if (url.endsWith('/revision')) return Response.json({}, { status: 409 })
    return Response.json({ task: { taskId: 't-123456789abc' } })
  })
  await assert.rejects(e.prepareQuote(noop), /stale/)
  assert.equal(e.blocked, true)
  assert.equal(e.quoteBlocked, false)
  const quote = await e.conversationSnapshot()
  assert.equal(quote.readOnly, true)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].body.readOnly, true)
  assert.equal(sent[1].body.baselineVersion, 1)
  assert.equal(e.state.offline, true)
})

test('quoting an original attachment preserves its visible V1 when V2 exists', async t => {
  const e = fixture()
  e.state.draft = undefined
  e.state.editing = false
  e.manager.curDocument.openMode = 0
  e.manager.commandManager.cancelActive = async () => {}
  e.remember('sample', 'sample.dxf')
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) })
    if (url.endsWith('/manual-start'))
      return Response.json({
        drawingId: 'd',
        currentVersion: 2,
        version: 2,
        name: 'sample.dxf'
      })
    assert.ok(url.endsWith('/tasks'))
    return Response.json({ task: { taskId: 't-123456789abc' } })
  })
  const doc = e.manager.curDocument
  await assert.rejects(e.prepareQuote(noop))
  const quote = await e.conversationSnapshot()
  assert.equal(e.manager.curDocument, doc)
  assert.equal(quote.version, 1)
  assert.equal(requests.at(-1).body.baselineVersion, 1)
  assert.equal(requests.at(-1).body.readOnly, true)
})

test('an unregistered workspace file is not quoted as a different archived version', async t => {
  const e = fixture()
  e.state.draft = undefined
  const doc = e.manager.curDocument
  e.remember('sample', 'sample.dxf', '/workspace/drawings/sample.dxf')
  const sourceHash = 'ef'.repeat(32)
  // The original bytes may already have been hashed before the source was opened by path.
  e.quoteSources.set(doc, Promise.resolve(sourceHash))
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/manual-start'))
    const body = JSON.parse(options.body)
    assert.equal(body.sourceHash, sourceHash)
    assert.equal(body.verifyContent, true)
    return Response.json({
      drawingId: 'd',
      currentVersion: 2,
      version: 2,
      name: 'sample.dxf',
      sha256: 'cd'.repeat(32)
    })
  })
  await assert.rejects(e.conversationSnapshot(), /sourceChanged/)
  assert.equal(calls.mock.callCount(), 1)
})

test('quoting a workspace copy uses the content-matched historical version', async t => {
  const e = fixture()
  e.state.draft = undefined
  e.state.editing = false
  const doc = e.manager.curDocument
  doc.openMode = 0
  e.manager.commandManager.cancelActive = async () => {}
  e.remember('sample', 'sample.dxf', '/workspace/drawings/sample.dxf')
  const sourceHash = 'ab'.repeat(32)
  e.fingerprints.set(doc, Promise.resolve(sourceHash))
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    requests.push({ url, body })
    if (url.endsWith('/manual-start'))
      return Response.json({
        drawingId: 'd',
        currentVersion: 2,
        version: body.readOnly ? 1 : 2,
        name: 'sample.dxf',
        sha256: body.readOnly ? sourceHash : 'cd'.repeat(32)
      })
    assert.ok(url.endsWith('/tasks'))
    return Response.json({ task: { taskId: 't-123456789abc' } })
  })
  await assert.rejects(e.prepareQuote(noop), /stale/)
  const quote = await e.conversationSnapshot()
  assert.equal(e.manager.curDocument, doc)
  assert.equal(quote.version, 1)
  assert.equal(requests[1].body.sourceHash, sourceHash)
  assert.equal(requests.at(-1).body.baselineVersion, 1)
  assert.equal(requests.at(-1).body.readOnly, true)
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
  const tryKeep = () => {
    const leaving = e.leave()
    assert.equal(typeof e.state.confirmExit, 'function')
    e.state.confirmExit('keep')
    return leaving
  }
  assert.equal(await tryKeep(), false)
  assert.ok(e.state.draft)
  assert.equal(e.state.dirty, true)
  e.recovery.transaction = async () => {}
  assert.equal(await tryKeep(), true)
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
  applied({ database: new AcDbDatabase(), direction: 'undo' })
  assert.equal(e.state.position, 2)
  for (const direction of ['undo', 'undo', 'redo']) {
    assert.ok(db.transactionManager[direction]())
    applied({ database: db, direction })
    assert.equal(
      e.state.position,
      [...db.tables.blockTable.modelSpace.newIterator()].length
    )
    assert.equal(e.state.dirty, e.state.position !== 0)
  }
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

test('legacy browser transfer never builds a full binary string for a drawing', t => {
  const { toBase64 } = load('../viewer/preview.ts', {})
  const original = globalThis.btoa
  const encode = t.mock.method(globalThis, 'btoa', data => {
    assert.ok(data.length <= 32768)
    return original(data)
  })
  for (const size of [0, 1, 2, 500000, 500001, 500002]) {
    const bytes = Buffer.alloc(size, 219)
    Object.defineProperty(bytes, 'toBase64', { value: undefined })
    assert.equal(toBase64(bytes), bytes.toString('base64'))
  }
  assert.ok(encode.mock.callCount() > 10)
})
