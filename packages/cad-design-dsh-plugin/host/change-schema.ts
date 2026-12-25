export interface ChangeOp {
  op: string
  type?: string
  layer?: string
  objectIds?: string[]
  data?: Record<string, unknown>
  dx?: number
  dy?: number
  center?: { x: number; y: number; z?: number }
  angleDeg?: number
}

export interface ChangeGroup {
  groupId: string
  intent: string
  label?: string
  ops: ChangeOp[]
}

type Point = { x: number; y: number; z?: number }
type Geometry =
  | { type: 'line'; data: { start: Point; end: Point } }
  | { type: 'circle'; data: { center: Point; radius: number } }
  | { type: 'rectangle'; data: { corner1: Point; corner2: Point } }
  | { type: 'polyline'; data: { points: Point[]; closed?: boolean } }
  | { type: 'point'; data: { position: Point } }
  | {
      type: 'text'
      data: {
        position: Point
        text: string
        height?: number
        rotationDeg?: number
      }
    }

/** A validated operation has all required fields for its specific CAD command. */
export type AcApValidatedChange =
  | ({ op: 'add'; layer?: string } & Geometry)
  | ({ objectIds: string[] } & (
      | { op: 'erase' }
      | { op: 'move'; dx: number; dy: number }
      | { op: 'rotate'; center: Point; angleDeg: number }
      | { op: 'setLayer'; layer: string }
    ))
const finite = Number.isFinite
function point(p: unknown): p is Point {
  return (
    !!p &&
    typeof p === 'object' &&
    'x' in p &&
    'y' in p &&
    finite(p.x) &&
    finite(p.y) &&
    (!('z' in p) || finite(p.z))
  )
}
function name(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
function validGeometry({ type, data }: ChangeOp) {
  if (!data) return false
  const {
    start,
    end,
    center,
    radius,
    points,
    corner1,
    corner2,
    position,
    height,
    rotationDeg
  } = data
  switch (type) {
    case 'line':
      return (
        point(start) &&
        point(end) &&
        (start.x !== end.x ||
          start.y !== end.y ||
          (start.z ?? 0) !== (end.z ?? 0))
      )
    case 'circle':
      return (
        point(center) &&
        typeof radius === 'number' &&
        finite(radius) &&
        radius > 0
      )
    case 'polyline':
      return (
        Array.isArray(points) &&
        points.length >= 2 &&
        points.every(point) &&
        points.every(p => (p.z ?? 0) === (points[0].z ?? 0)) &&
        new Set(points.map(p => JSON.stringify([p.x, p.y]))).size >=
          (data.closed ? 3 : 2) &&
        points.every(
          (p, i) => !i || p.x !== points[i - 1].x || p.y !== points[i - 1].y
        ) &&
        (data.closed === undefined || typeof data.closed === 'boolean')
      )
    case 'rectangle':
      return (
        point(corner1) &&
        point(corner2) &&
        (corner1.z ?? 0) === (corner2.z ?? 0) &&
        corner1.x !== corner2.x &&
        corner1.y !== corner2.y
      )
    case 'point':
      return point(position)
    case 'text':
      return (
        point(position) &&
        name(data.text) &&
        (height === undefined ||
          (typeof height === 'number' && finite(height) && height > 0)) &&
        (rotationDeg === undefined || finite(rotationDeg))
      )
    default:
      return false
  }
}
/** Validate the same wire operation before registration and before drawing. */
export function acapValidOperation(op: ChangeOp): op is AcApValidatedChange {
  if (
    !op ||
    (op.layer !== undefined &&
      (!name(op.layer) ||
        op.layer.length > 255 ||
        /[<>/\\":;?*|=,]/.test(op.layer) ||
        Array.from(op.layer).some(c => c.charCodeAt(0) < 32)))
  )
    return false
  if (op.op === 'add') return validGeometry(op)
  if (
    !Array.isArray(op.objectIds) ||
    !op.objectIds.length ||
    !op.objectIds.every(name) ||
    new Set(op.objectIds).size !== op.objectIds.length
  )
    return false
  switch (op.op) {
    case 'move':
      return finite(op.dx) && finite(op.dy)
    case 'rotate':
      return finite(op.angleDeg) && point(op.center)
    case 'erase':
      return true
    case 'setLayer':
      return name(op.layer)
    default:
      return false
  }
}
/** Check all groups before a proposal is persisted. */
export function validateChangeGroups(
  changes: ChangeGroup[] | null | undefined
) {
  const errors: string[] = []
  const ids = new Set<string>()
  if (!Array.isArray(changes) || !changes.length)
    return { ok: false, errors: ['Missing change groups'] }
  for (const group of changes) {
    if (
      !name(group?.groupId) ||
      ids.has(group.groupId) ||
      !name(group.intent) ||
      !Array.isArray(group.ops) ||
      !group.ops.length
    ) {
      errors.push('Invalid or duplicate group')
      continue
    }
    ids.add(group.groupId)
    for (const op of group.ops)
      if (!acapValidOperation(op))
        errors.push(group.groupId + ' / ' + (op?.op ?? '?'))
  }
  return { ok: errors.length === 0, errors }
}
