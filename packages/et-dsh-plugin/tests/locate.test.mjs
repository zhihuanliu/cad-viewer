import assert from 'node:assert/strict'
import test from 'node:test'

import { referenceBounds } from '../viewer/task.ts'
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
