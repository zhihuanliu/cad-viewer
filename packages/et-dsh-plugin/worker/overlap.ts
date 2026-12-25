import { AcDbCircle, type AcDbEntity, AcDbLine } from '@mlightcad/data-model'

import { acapGeometryBounds } from '../geometry-info.ts'
import type { AcApDrawingReview } from '../host/review.js'

function point(p: { x: number; y: number; z?: number }) {
  const xyz = [p.x, p.y, p.z ?? 0]
  if (!xyz.every(Number.isFinite)) throw Error('invalid-point')
  return xyz.join(',')
}

/** Exact model-space matches only. Reversing a line preserves its geometry. */
export function acapCheckOverlap(
  items: Map<string, AcDbEntity>
): AcApDrawingReview {
  const groups = new Map<string, string[]>()
  const review: AcApDrawingReview = {
    checked: 0,
    total: items.size,
    omitted: 0,
    results: []
  }
  for (const [id, e] of items) {
    let signature
    if (e instanceof AcDbLine) {
      const ends = [point(e.startPoint), point(e.endPoint)].sort()
      if (ends[0] === ends[1]) continue
      signature = ['LINE', e.layer, ...ends]
    } else if (
      e instanceof AcDbCircle &&
      Number.isFinite(e.radius) &&
      e.radius > 0
    ) {
      signature = [
        'CIRCLE',
        e.layer,
        point(e.center),
        point(e.normal),
        e.radius
      ]
    } else continue
    const key = JSON.stringify(signature)
    const group = groups.get(key)
    if (group) group.push(id)
    else groups.set(key, [id])
    review.checked++
  }
  for (const [basis, objectIds] of groups) {
    if (objectIds.length < 2) continue
    if (review.results.length >= 500 || objectIds.length > 256) {
      review.omitted++
      continue
    }
    const e = items.get(objectIds[0])!
    const box = acapGeometryBounds(e)
    if (!box) {
      review.omitted++
      continue
    }
    review.results.push({
      id: 'g' + (review.results.length + 1),
      name: e.type,
      type: 'overlap',
      source: 'geometry',
      conclusion: 'difference',
      description: e.layer,
      basis,
      objectIds,
      boxes: [box]
    })
  }
  return review
}
