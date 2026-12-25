import assert from 'node:assert/strict'
import test from 'node:test'

import { referenceBounds } from '../viewer/task.ts'

test('invalid coordinates cannot reach the camera or mask a usable fallback', () => {
  const bboxWcs = [0, 0, Infinity, 5]
  assert.equal(referenceBounds({ bboxWcs }, {}), undefined)
  assert.deepEqual(referenceBounds({ bboxWcs, pointWcs: [2, 3] }, {}, 0), {
    min: { x: 1, y: 2 },
    max: { x: 3, y: 4 }
  })
  assert.equal(referenceBounds({ bboxWcs: [0, 0, '4', 2] }, {}), undefined)
})
for (const [x, y] of [
  [0, 20],
  [20, 0],
  [0, 0]
]) {
  test('locates a degenerate entity ' + [x, y], () => {
    const box = referenceBounds(
      { objectIds: ['a'] },
      {
        getEntityById: () => ({
          geometricExtents: { min: { x: 0, y: 0 }, max: { x, y } }
        })
      },
      2
    )
    assert.ok(box.min.x < box.max.x && box.min.y < box.max.y)
  })
}
