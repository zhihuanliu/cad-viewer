/** One immutable snapshot owns all locations, counts and evidence. */
export interface AcApReviewResult {
  id: string
  name: string
  type: string
  conclusion: 'difference' | 'consistent' | 'unknown'
  description: string
  basis: string
  actual?: string
  expected?: string
  objectIds: string[]
  boxes: number[][]
  source: 'geometry' | 'skill'
}

/** Coverage is for the built-in rule only. Skill evidence has independent scope. */
export interface AcApDrawingReview {
  checked: number
  total: number
  omitted: number
  results: AcApReviewResult[]
  focus?: { resultId: string; revision: number }
}

/** Resolve every object against the same worker snapshot before committing a batch. */
export function acapReviewBatch(
  input: unknown,
  bounds: (id: string) => number[] | undefined,
  intersects: (box: number[]) => boolean
) {
  if (!Array.isArray(input) || !input.length || input.length > 50)
    throw Error('invalid-review-batch')
  return input.map((row): Omit<AcApReviewResult, 'id'> => {
    const field = (key: string, max = 512) => {
      const value = row?.[key]
      if (typeof value !== 'string' || !value.trim() || value.length > max)
        throw Error('invalid-review-' + key)
      return value.trim()
    }
    if (!['difference', 'consistent', 'unknown'].includes(row?.conclusion))
      throw Error('invalid-review-conclusion')
    const objectIds = row.objectIds === undefined ? [] : row.objectIds
    if (
      !Array.isArray(objectIds) ||
      objectIds.length > 64 ||
      new Set(objectIds).size !== objectIds.length
    )
      throw Error('invalid-review-ids')
    const boxes = objectIds.map(id => {
      if (typeof id !== 'string' || !id || id.length > 128)
        throw Error('invalid-review-id')
      const box = bounds(id)
      if (!box) throw Error('unmapped-bounds')
      return box
    })
    const b = row.bboxWcs
    if (b !== undefined) {
      if (
        !Array.isArray(b) ||
        b.length !== 4 ||
        !b.every(Number.isFinite) ||
        !(b[0] < b[2] && b[1] < b[3]) ||
        !Number.isFinite(b[2] - b[0] + (b[3] - b[1])) ||
        !intersects(b)
      )
        throw Error('invalid-review-bounds')
      boxes.push(b)
    }
    if (!boxes.length) throw Error('missing-review-location')
    return {
      source: 'skill',
      name: field('name', 128),
      type: field('type', 80),
      conclusion: row.conclusion,
      description: field('description'),
      basis: field('basis'),
      ...(row.actual === undefined ? {} : { actual: field('actual', 128) }),
      ...(row.expected === undefined
        ? {}
        : { expected: field('expected', 128) }),
      objectIds,
      boxes
    }
  })
}
