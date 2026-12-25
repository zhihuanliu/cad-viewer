/** XY extents in drawing coordinates. */
export type AcApBox = [number, number, number, number]
export interface AcApDrawing {
  id: string
  name: string
  version: number
}
export interface AcApEvidence {
  id: string
  type: string
  layer: string
  bounds?: number[]
  text?: string
  textLength?: number
  vertices?: number
  points?: unknown[]
}
export interface AcApScope {
  drawingId: string
  kind: 'whole' | 'objects' | 'region'
  bounds?: AcApBox
  units: number
  unbounded?: number
  entities: AcApEvidence[]
}
export interface AcApResult {
  id: string
  drawingId: string
  ref: string
  title: string
  status: 'difference' | 'consistent' | 'unknown'
  reason: string
  expected?: string
  actual?: string
  objectId?: string
  bounds: AcApBox
  parentId?: string
  confirmedAt?: number
  createdAt: number
}
export interface AcApState {
  drawings: AcApDrawing[]
  results: AcApResult[]
  focus?: { id: string; drawingId: string; bounds: AcApBox; objectId?: string }
  revision: number
}
/** Opaque binding of the open workbench to the authorized Host scope. */
export interface AcApReviewView extends AcApState {
  scopeId: string
}
/** Ensure serialized geometry can be projected without reversing axes. */
export function acapBox(value: unknown): value is AcApBox {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every(Number.isFinite) &&
    value[0] <= value[2] &&
    value[1] <= value[3]
  )
}
