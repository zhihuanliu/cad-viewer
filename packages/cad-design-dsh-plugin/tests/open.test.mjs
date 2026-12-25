/* global globalThis */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'

import { acapOpenDrawing } from '../viewer/open.ts'

test('a stuck overlay restores the previous tab instead of leaving an unbound drawing', async t => {
  const { previous, current, events, manager, closed, start, clean } = fixture()
  const observer = globalThis.MutationObserver
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  }
  t.after(() => {
    if (observer) globalThis.MutationObserver = observer
    else delete globalThis.MutationObserver
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  manager.curView.container.closest = () => ({
    querySelectorAll: () => [
      { isConnected: true, style: {}, getClientRects: () => [{}] }
    ]
  })
  const result = start()
  events.initialSceneReady.dispatch(current)
  await setImmediate()
  t.mock.timers.tick(5000)
  assert.equal(await result, false)
  assert.equal(manager.curDocument, previous)
  assert.deepEqual(closed, [current.doc])
  clean()
})

function fixture() {
  const previous = {},
    doc = {},
    current = { doc, operationId: 1 }
  const events = {}
  for (const key of [
    'documentToBeOpened',
    'initialSceneReady',
    'openFailed',
    'openCancelled'
  ]) {
    const handlers = new Set()
    events[key] = {
      addEventListener: listener => handlers.add(listener),
      removeEventListener: listener => handlers.delete(listener),
      dispatch: event => handlers.forEach(fn => fn(event)),
      empty: () => !handlers.size
    }
  }
  const closed = []
  const manager = {
    events,
    curDocument: previous,
    curView: { container: { closest: () => null } },
    async openDocument() {
      manager.curDocument = doc
      events.documentToBeOpened.dispatch(current)
      return true
    },
    sessionFor: d => d === previous,
    activateDocument: d => (manager.curDocument = d),
    closeDocument: d => closed.push(d)
  }
  const start = () => acapOpenDrawing(manager, 'a.dxf', new ArrayBuffer(1), {})
  const clean = () => assert.ok(Object.values(events).every(e => e.empty()))
  return { previous, current, events, manager, closed, start, clean }
}

test('open waits for the matching first scene even after the read completes', async () => {
  const { current, events, start, clean } = fixture()
  let done = false
  const result = start().then(ok => {
    done = true
    return ok
  })
  events.initialSceneReady.dispatch({ ...current, doc: {} })
  events.initialSceneReady.dispatch({ ...current, operationId: 0 })
  await setImmediate()
  assert.equal(done, false)
  events.initialSceneReady.dispatch(current)
  assert.equal(await result, true)
  clean()
})
for (const key of ['openFailed', 'openCancelled']) {
  test(
    key + ' restores the original document and drops the failed tab',
    async () => {
      const { previous, current, events, manager, closed, start, clean } =
        fixture()
      const result = start()
      events[key].dispatch(current)
      assert.equal(await result, false)
      assert.equal(manager.curDocument, previous)
      assert.deepEqual(closed, [current.doc])
      clean()
    }
  )
}
test('late completion cannot acknowledge or replace another active drawing', async () => {
  const { current, events, manager, closed, start, clean } = fixture()
  const result = start()
  await setImmediate()
  const other = {}
  manager.curDocument = other
  events.initialSceneReady.dispatch(current)
  assert.equal(await result, false)
  assert.equal(manager.curDocument, other)
  assert.deepEqual(closed, [])
  clean()
})
