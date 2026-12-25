import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acuiAssembly, acuiReviewItems } from '../src/review-ui/AcUiAssembly.ts'

const part = {
  balloon_number: 1,
  name: 'A',
  part_code: 'P1',
  balloon_point: [1, 1],
  is_consistent: false,
  attempts: [
    {
      matched_segments: [{ start: [0, 0], end: [0, 3] }],
      unmatched_dimensions: [
        {
          axis: 'x',
          expected_value: 2,
          actual_value: 0,
          deviation: -2,
          segments: [{ start: [0, 0], end: [4, 0] }]
        }
      ]
    }
  ]
}
test('uses segment and balloon bounds, recognizes indeterminate reports', () => {
  const [item, other] = acuiReviewItems({
    results: [
      part,
      { ...part, is_consistent: true, match_status: 'unresolved', attempts: [] }
    ]
  })
  assert.equal(item.status, 'difference')
  assert.deepEqual(item.bounds, [0, 0, 4, 3])
  assert.equal(acuiAssembly(item.data).attempts[0].dimensions[0].actual, 0)
  assert.equal(other.status, 'unknown')
  assert.deepEqual(other.bounds, [1, 1, 1, 1])
})
test('rejects malformed or unlocated parts without guessing a drawing location', () => {
  assert.throws(() =>
    acuiReviewItems([{ ...part, balloon_point: null, attempts: [] }])
  )
  assert.throws(() => acuiReviewItems({ results: [null] }))
  const generic = {
    objectId: 'F1',
    title: 'A',
    reason: 'B',
    status: 'consistent'
  }
  assert.deepEqual(acuiReviewItems([generic]), [generic])
})

test('a balloon alone, incomplete checks and contradictory totals cannot prove consistency', () => {
  const matching = { ...part, match_status: 'matched', is_consistent: true }
  const candidate = {
    matched_segments: part.attempts[0].matched_segments,
    dimension_check_status: 'completed',
    visible_dimension_count: 1,
    matched_dimension_count: 1
  }
  for (const attempts of [
    [],
    [{}],
    [{ ...candidate, dimension_check_status: 'pending' }],
    [{ ...candidate, matched_dimension_count: 0 }],
    [{ ...candidate, diagnostic_only: true, unmatched_dimensions: [{ status: 'unmeasurable' }] }]
  ])
    assert.equal(acuiReviewItems([{ ...matching, attempts }])[0].status, 'unknown')
  assert.equal(acuiReviewItems([{ ...matching, attempts: [candidate] }])[0].status, 'consistent')
})
