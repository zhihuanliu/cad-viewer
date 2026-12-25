import type { AcApBox } from '../model.js'

type Point = [number, number]
type Row = Record<string, unknown>
const row = (v: unknown): v is Row =>
  typeof v === 'object' && !!v && !Array.isArray(v)
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(row) : [])
const point = (v: unknown): v is Point =>
  Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)
function segments(v: unknown) {
  return rows(v).flatMap(({ start, end }) =>
    point(start) && point(end) ? [{ start, end }] : []
  )
}
function bounds(points: Point[]) {
  if (!points.length) return
  const b: AcApBox = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    b[0] = Math.min(b[0], x)
    b[1] = Math.min(b[1], y)
    b[2] = Math.max(b[2], x)
    b[3] = Math.max(b[3], y)
  }
  return b
}
const label = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : ''
const number = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined

/** Recover display geometry only from finite XY data. A handle can occur in several candidates. */
export function acuiAssembly(data: unknown) {
  if (!row(data) || !label(data.balloon_number) || !('is_consistent' in data))
    return
  const balloon = point(data.balloon_point) ? data.balloon_point : undefined
  const attempts = rows(data.attempts).map(a => {
    const matched = segments(a.matched_segments)
    const missing = segments(a.expected_missing_segments)
    const dimensions = rows(a.unmatched_dimensions).map(d => ({
      axis: label(d.axis),
      expected: number(d.expected_value),
      actual: number(d.actual_value),
      deviation: number(d.deviation),
      reason: label(d.reason),
      lines: segments(d.segments),
      target: segments(d.expected_segments)
    }))
    const points = [
      ...matched,
      ...missing,
      ...dimensions.flatMap(d => [...d.lines, ...d.target])
    ].flatMap(s => [s.start, s.end])
    const b = a.bbox
    if (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite))
      points.push([b[0], b[1]], [b[2], b[3]])
    if (Array.isArray(a.anchor)) points.push(...a.anchor.filter(point))
    return {
      matched,
      missing,
      dimensions,
      bounds: bounds(points),
      reason: label(a.reason),
      tolerance: number(a.dimension_tolerance),
      visible: number(a.visible_dimension_count),
      count: number(a.matched_dimension_count)
    }
  })
  const points: Point[] = balloon ? [balloon] : []
  for (const { bounds: b } of attempts)
    if (b) points.push([b[0], b[1]], [b[2], b[3]])
  const id = label(data.balloon_number)
  const title = [
    '#' + id,
    label(data.name),
    label(data.part_code),
    label(data.specification)
  ]
    .filter(Boolean)
    .join(' · ')
  const status =
    data.match_status === 'unresolved' ||
    typeof data.is_consistent !== 'boolean'
      ? 'unknown'
      : data.is_consistent
        ? 'consistent'
        : 'difference'
  return { id, title, balloon, status, attempts, bounds: bounds(points) }
}
/** Parse a local audit file into items to validate against the current whole-drawing quote. */
export function acuiReviewItems(input: unknown) {
  const results = row(input) ? (input.results ?? input.items) : input
  if (!Array.isArray(results) || !results.length || results.length > 200)
    throw Error('results')
  return results.map(data => {
    if (!row(data)) throw Error('result')
    const part = acuiAssembly(data)
    if (!part) return data
    if (!part.bounds) throw Error('position')
    return {
      type: 'assembly',
      title: part.title,
      status: part.status,
      reason: part.attempts[0]?.reason || part.status,
      bounds: part.bounds,
      data
    }
  })
}
