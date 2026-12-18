import {
  AcDbBlockReference,
  AcDbCircle,
  type AcDbEntity,
  AcDbLine,
  AcDbMText,
  AcDbPoint,
  AcDbPolyline,
  AcDbText
} from '@mlightcad/data-model'
type Point = { x: number; y: number; z?: number }
const xyz = ({ x, y, z = 0 }: Point) => ({ x, y, z })
/** Finite WCS XY extents used for scoped operations and review. */
export function acapGeometryBounds(e: AcDbEntity) {
  const b = e.geometricExtents
  if (!b) return undefined
  const bounds = [b.min.x, b.min.y, b.max.x, b.max.y]
  if (
    !bounds.every(Number.isFinite) ||
    bounds[0] > bounds[2] ||
    bounds[1] > bounds[3]
  )
    throw Error('non-finite-geometry')
  return bounds
}
/** Describe the geometry a designer can verify in the live document and snapshot. */
export function acapGeometryInfo(e: AcDbEntity, offset = 0) {
  const bounds = acapGeometryBounds(e)
  const base = { id: e.objectId, type: e.type, layer: e.layer, bounds }
  if (e instanceof AcDbLine)
    return { ...base, start: xyz(e.startPoint), end: xyz(e.endPoint) }
  if (e instanceof AcDbCircle)
    return {
      ...base,
      center: xyz(e.center),
      radius: e.radius,
      normal: xyz(e.normal)
    }
  if (e instanceof AcDbPoint) return { ...base, position: xyz(e.position) }
  if (e instanceof AcDbBlockReference)
    return {
      ...base,
      blockName: e.blockName,
      position: xyz(e.position),
      scale: xyz(e.scaleFactors),
      rotation: e.rotation,
      normal: xyz(e.normal)
    }
  if (e instanceof AcDbText)
    return {
      ...base,
      position: xyz(e.position),
      text: e.textString.slice(offset, offset + 512),
      textLength: e.textString.length,
      height: e.height,
      rotation: e.rotation
    }
  if (e instanceof AcDbMText)
    return {
      ...base,
      position: xyz(e.location),
      text: e.contents.slice(offset, offset + 512),
      textLength: e.contents.length,
      height: e.height,
      rotation: e.rotation,
      normal: xyz(e.normal)
    }
  if (e instanceof AcDbPolyline)
    return {
      ...base,
      closed: e.closed,
      elevation: e.elevation,
      normal: xyz(e.normal),
      pointCoordinates: 'WCS',
      vertices: e.numberOfVertices,
      points: Array.from(
        { length: Math.max(0, Math.min(64, e.numberOfVertices - offset)) },
        (_, i) => ({
          ...xyz(e.getPoint3dAt(i + offset)),
          bulge: e.getBulgeAt(i + offset),
          startWidth: e.getStartWidthAt(i + offset),
          endWidth: e.getEndWidthAt(i + offset)
        })
      )
    }
  return base
}

/** Compare snapshot fields after DXF coordinate rounding. */
export function acapMatchesGeometry(live: unknown, snapshot: unknown): boolean {
  if (typeof live === 'number' && typeof snapshot === 'number')
    return Number.isFinite(live) && Math.abs(live - snapshot) <= 1e-5
  if (live === snapshot) return true
  if (
    !live ||
    !snapshot ||
    typeof live !== 'object' ||
    typeof snapshot !== 'object'
  )
    return false
  const entries = Object.entries(live).filter(([, v]) => v !== undefined)
  return (
    entries.length === Object.keys(snapshot).length &&
    entries.every(
      ([k, v]) =>
        Object.hasOwn(snapshot, k) &&
        acapMatchesGeometry(v, Reflect.get(snapshot, k))
    )
  )
}
