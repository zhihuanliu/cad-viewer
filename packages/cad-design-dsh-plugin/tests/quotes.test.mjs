import { entityBounds } from '../viewer/task.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acapDraftText, acapQuotes, acapBox } from '../host/quotes.ts'
test('read only valid CAD references in draft order', () => {
  const q = {
    type: 'cad-context/v1',
    quoteId: 'one',
    taskId: 't-123456789abc',
    source: { sessionId: 's' },
    pointWcs: [1, 2]
  }
  const line = x => '> ' + JSON.stringify(x)
  const b = { ...q, quoteId: 'two', pointWcs: undefined, bboxWcs: [1, 2, 3, 4] }
  assert.deepEqual(
    acapQuotes(
      [q, { ...q, pointWcs: [1, null] }, b].map(line).join('\n\n'),
      's'
    ).map(x => x.quoteId),
    ['one', 'two']
  )
  const inline='before '+line({...q,source:{sessionId:'s',name:'a } " > { .dxf'}})+' '+line(b)+' compare'
  assert.deepEqual(acapQuotes(acapDraftText({draft:inline}),'s').map(q=>q.quoteId),['one','two'])
  assert.equal(acapDraftText({draft:inline,quotes:[]}), '')
  assert.deepEqual(acapQuotes(line(q), 'other'), [])
  assert.deepEqual(acapQuotes(line({ ...q, bboxWcs: b.bboxWcs }), 's'), [])
})
test('reverse and degenerate rectangles', () => {
  assert.deepEqual(
    acapBox([
      { x: 5, y: 7 },
      { x: 1, y: -1 }
    ]),
    [1, -1, 5, 7]
  )
  assert.equal(
    acapBox([
      { x: 1, y: 2 },
      { x: 1, y: 5 }
    ]),
    undefined
  )
})

test('focus fits horizontal and vertical entities without a zero-width viewport', () => {
  for (const max of [
    { x: 20, y: 0 },
    { x: 0, y: 20 }
  ]) {
    const box = entityBounds(['A'], {
      getEntityById: () => ({ geometricExtents: { min: { x: 0, y: 0 }, max } })
    })
    assert.ok(box && box.min.x < box.max.x && box.min.y < box.max.y)
  }
})
