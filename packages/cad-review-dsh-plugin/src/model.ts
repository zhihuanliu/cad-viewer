/** XY extents in drawing coordinates. */
export type AcApBox = [number, number, number, number]
export interface AcApDrawing {
  id: string
  name: string
  version: number
  workspaceDrawingId?: string
  attachmentId?: string
}
/** One adopted drawing version eligible for review. */
export interface AcApWorkspaceDrawing {
  drawingId: string
  name: string
  version: number
}
type Point = { x: number; y: number; z: number }
export interface AcApEvidence {
  id: string
  type: string
  layer: string
  bounds?: number[]
  text?: string
  textLength?: number
  vertices?: number
  points?: unknown[]
  start?: Point
  end?: Point
  center?: Point
  normal?: Point
  radius?: number
}
export interface AcApScope {
  drawingId: string
  kind: 'whole' | 'objects' | 'region'
  bounds?: AcApBox
  units: number
  unbounded?: number
  entities: AcApEvidence[]
}
/** Only declarative renderers are available, never skill-supplied HTML or code. */
export const acapReviewViews = [
  'table',
  'cards',
  'comparison',
  'checklist',
  'form'
] as const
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
  objectIds?: string[]
  type?: string
  source?: 'geometry' | 'skill' | 'import'
  data?: unknown
  ui?: { type: (typeof acapReviewViews)[number] }
  answers?: Record<string, string>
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
