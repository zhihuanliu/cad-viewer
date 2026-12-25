import { Buffer } from 'node:buffer'
import { parentPort, workerData } from 'node:worker_threads'

import {
  AcDbBlockReference,
  AcDbCircle,
  AcDbDatabase,
  type AcDbEntity,
  AcDbFileType,
  acdbHostApplicationServices,
  AcDbLine,
  AcDbMText,
  AcDbPoint,
  AcDbPolyline
} from '@mlightcad/data-model'

import { createDatabaseSession } from '../../cad-script-core/src/session/createDatabaseSession.js'
import {
  acapGeometryBounds,
  acapGeometryInfo as info
} from '../geometry-info.ts'
import { validateChangeGroups } from '../host/change-schema.ts'
import type { AcApQuote } from '../host/quotes.js'
import { acapReviewBatch } from '../host/review.js'
import type { AcApEditScope, TaskRefSelection } from '../host/vault.js'
import { acapCommitProposal, type ChangeGroup } from '../viewer/changes.ts'
import { acapCheckOverlap } from './overlap.ts'
const {
  bytes,
  refs,
  locked,
  scope
}: {
  bytes: Uint8Array
  refs: { purpose: string; selection: TaskRefSelection }[]
  locked: string[]
  scope?: AcApEditScope
} = workerData
const quoted =
  scope?.quotes.map(selection => ({
    purpose: 'target',
    source: 'quote',
    selection
  })) ?? []
const contextRefs = [...quoted, ...refs]
async function read() {
  const db = new AcDbDatabase()
  acdbHostApplicationServices().workingDatabase = db
  await db.read(
    new Uint8Array(bytes).buffer,
    { fileName: 'snapshot.dxf' },
    AcDbFileType.DXF
  )
  const session = createDatabaseSession(db)
  const doc = session.getDocument()!
  const items = new Map<string, AcDbEntity>()
  for (const entity of doc.database.tables.blockTable.modelSpace.newIterator()) {
    if (items.size >= 100000 || !entity.objectId || items.has(entity.objectId))
      throw Error('mapping-or-entity-limit')
    items.set(entity.objectId, entity)
  }
  for (const { selection } of contextRefs)
    for (const id of selection.objectIds ??
      (selection.hit ? [selection.hit.objectId] : []))
      if (!items.has(id)) throw Error('unmapped-target')
  return { doc, items }
}
type Point = { x: number; y: number; z?: number }
function missingBounds(error: unknown) {
  return (
    error instanceof Error &&
    (error.message === 'non-finite-geometry' ||
      error.message === 'unmapped-bounds')
  )
}
function intersects(e: AcDbEntity, box: number[]) {
  const b = acapGeometryBounds(e)
  if (!b) throw Error('unmapped-bounds')
  return b[2] >= box[0] && b[0] <= box[2] && b[3] >= box[1] && b[1] <= box[3]
}
// A window authorizes fully enclosed objects. Preserve regions use conservative overlap.
function withinWindow(e: AcDbEntity, box: number[]) {
  const b = acapGeometryBounds(e)
  return (
    !!b && b[0] >= box[0] && b[1] >= box[1] && b[2] <= box[2] && b[3] <= box[3]
  )
}
function targetMatches(e: AcDbEntity, s: TaskRefSelection, created = false) {
  if (s.objectIds) return !created && s.objectIds.includes(e.objectId)
  if (s.bboxWcs) return withinWindow(e, s.bboxWcs)
  if (!created || !s.pointWcs) return false
  const anchor =
    e instanceof AcDbCircle
      ? e.center
      : e instanceof AcDbPoint
        ? e.position
        : e instanceof AcDbLine
          ? e.startPoint
          : e instanceof AcDbPolyline
            ? e.getPoint3dAt(0)
            : e instanceof AcDbMText
              ? e.location
              : undefined
  return !!anchor && anchor.x === s.pointWcs[0] && anchor.y === s.pointWcs[1]
}
function matches(e: AcDbEntity, s: TaskRefSelection) {
  if (s.objectIds) return s.objectIds.includes(e.objectId)
  if (s.bboxWcs) return intersects(e, s.bboxWcs)
  if (s.pointWcs) return intersects(e, [...s.pointWcs, ...s.pointWcs])
  throw Error('invalid-selection')
}
function distance(a: Point, b: Point) {
  if (
    !a ||
    !b ||
    ![a.x, a.y, a.z ?? 0, b.x, b.y, b.z ?? 0].every(Number.isFinite)
  )
    throw Error('invalid-point')
  const d = Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))
  if (!Number.isFinite(d)) throw Error('invalid-point')
  return d
}
function measure(e: AcDbEntity) {
  if (e instanceof AcDbLine)
    return { length: distance(e.startPoint, e.endPoint) }
  if (e instanceof AcDbCircle)
    return {
      diameter: 2 * e.radius,
      area: Math.PI * e.radius ** 2,
      length: 2 * Math.PI * e.radius
    }
  if (e instanceof AcDbPolyline && e.closed) return { area: e.area }
  throw Error('unsupported-measurement')
}
type Args = {
  results?: unknown
  rectangles?: Pick<AcApQuote, 'quoteId' | 'number' | 'bboxWcs'>[]
  units?: number
  changes?: ChangeGroup[]
  points?: Point[]
  groupBy?: 'type' | 'layer' | 'block' | 'diameter'
  diameter?: number
  tolerance?: number
  detailOffset?: number
  offset?: number
  limit?: number
  type?: string
  layer?: string
} & TaskRefSelection
// Leave room for the envelope, counts, warnings and continuation offset.
function toolBudget(envelopeBytes = 0) {
  let remaining = 32 * 1024 - 384 - envelopeBytes
  return (item: unknown) => {
    remaining -= Buffer.byteLength(JSON.stringify(item)) + 1
    return remaining >= 0
  }
}
function queryRow(e: AcDbEntity, compact: boolean, offset?: number) {
  try {
    if (compact && e instanceof AcDbPolyline && e.numberOfVertices > 8)
      return {
        id: e.objectId,
        type: e.type,
        layer: e.layer,
        bounds: acapGeometryBounds(e),
        vertices: e.numberOfVertices,
        closed: e.closed,
        detailsOmitted: true
      }
    return info(e, offset)
  } catch (error) {
    if (!missingBounds(error)) throw error
    return {
      id: e.objectId,
      type: e.type,
      layer: e.layer,
      boundsUnavailable: true
    }
  }
}
interface QueryResult {
  matches: AcDbEntity[]
  groups: { key: string | number; count: number }[]
  unlocatedCount: number
}
// Keep one result per immutable snapshot. Paging never scans the full drawing again.
let recentQuery: { key: string; result: QueryResult } | undefined
function select(
  a: Args,
  items: Map<string, AcDbEntity>,
  get: (id: string) => AcDbEntity
) {
  const {
    type,
    layer,
    bboxWcs: box,
    groupBy,
    diameter,
    tolerance = 0,
    objectIds
  } = a
  if (
    (type !== undefined &&
      (typeof type !== 'string' || !type || type.length > 256)) ||
    (layer !== undefined &&
      (typeof layer !== 'string' || !layer || layer.length > 1024)) ||
    (groupBy !== undefined &&
      (!['type', 'layer', 'block', 'diameter'].includes(groupBy) ||
        a.detailOffset !== undefined)) ||
    (diameter !== undefined && (!Number.isFinite(diameter) || diameter <= 0)) ||
    (a.tolerance !== undefined && diameter === undefined) ||
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    (objectIds !== undefined &&
      (!Array.isArray(objectIds) || objectIds.length > 100000))
  )
    throw Error('invalid-range')
  const key = JSON.stringify([type, layer, box, groupBy, diameter, tolerance])
  if (!objectIds && recentQuery?.key === key) return recentQuery.result
  const matches: AcDbEntity[] = []
  const counts = new Map<string | number, number>()
  let unlocatedCount = 0
  const source = objectIds
    ? Array.from(new Set(objectIds), get)
    : items.values()
  const kind = type?.toLowerCase()
  for (const e of source) {
    if ((kind && e.type.toLowerCase() !== kind) || (layer && e.layer !== layer))
      continue
    let group: string | number | undefined
    if (diameter !== undefined || groupBy === 'diameter') {
      if (!(e instanceof AcDbCircle)) continue
      const d = 2 * e.radius
      if (!Number.isFinite(d) || d <= 0) throw Error('invalid-circle')
      if (diameter !== undefined && Math.abs(d - diameter) > tolerance) continue
      if (groupBy === 'diameter') group = d
    }
    if (groupBy === 'block') {
      if (!(e instanceof AcDbBlockReference)) continue
      group = e.blockName
    } else if (groupBy === 'type') group = e.type
    else if (groupBy === 'layer') group = e.layer
    if (box) {
      try {
        if (!intersects(e, box)) continue
      } catch (error) {
        if (!missingBounds(error)) throw error
        unlocatedCount++
        continue
      }
    }
    matches.push(e)
    if (group !== undefined) counts.set(group, (counts.get(group) ?? 0) + 1)
  }
  const result = {
    matches,
    unlocatedCount,
    groups: Array.from(counts, ([key, count]) => ({ key, count }))
  }
  if (!objectIds) recentQuery = { key, result }
  return result
}
// The model-space extents are immutable for read-only review turns.
let reviewBounds: number[][] | undefined
function touchesGeometry(items: Map<string, AcDbEntity>, b: number[]) {
  if (!reviewBounds) {
    const boxes: number[][] = []
    for (const e of items.values()) {
      try {
        const box = acapGeometryBounds(e)
        if (box) boxes.push(box)
      } catch (error) {
        if (!missingBounds(error)) throw error
      }
    }
    reviewBounds = boxes
  }
  return reviewBounds.some(
    box => box[2] >= b[0] && box[0] <= b[2] && box[3] >= b[1] && box[1] <= b[3]
  )
}
let baseline: Awaited<ReturnType<typeof read>> | undefined
async function calculate(name: string, a: Args) {
  const { doc, items } = (baseline ??= await read())
  const db = doc.database
  acdbHostApplicationServices().workingDatabase = db
  const units = db.insunits
  const get = (id: string) => {
    const e = items.get(id)
    if (!e) throw Error('unmapped-object')
    return e
  }
  if (name === 'check_overlap') return acapCheckOverlap(items)
  if (name === 'review_publish')
    return {
      results: acapReviewBatch(
        a.results,
        id => acapGeometryBounds(get(id)),
        box => touchesGeometry(items, box)
      )
    }
  if (name === 'split_bounds') {
    const bounds: Array<[string, number[]]> = []
    for (const [id, entity] of items) {
      if (
        !['BlockReference', '3dSolid', 'Region', 'Surface'].includes(
          entity.type
        )
      )
        continue
      try {
        const box = acapGeometryBounds(entity)
        if (box) bounds.push([id, box])
      } catch (error) {
        if (!missingBounds(error)) throw error
      }
    }
    return { bounds }
  }
  if (name === 'get_context') {
    const { offset = 0, rectangles = [] } = a
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw Error('invalid-range')
    const page = {
      units,
      coordinates: 'WCS',
      currentLayer: db.clayer,
      count: items.size,
      refs: [] as unknown[],
      rectangles: [] as typeof rectangles,
      locked: [] as string[],
      layers: [] as ReturnType<typeof doc.layerStore.getLayers>
    }
    const fits = toolBudget(Buffer.byteLength(JSON.stringify(page)))
    // One cursor covers all four arrays. Only expand hit geometry for this page.
    // Filtering the returned page must never change the worker's validation scope.
    let skipped = offset,
      next = offset
    function append<T, U>(
      source: readonly T[],
      target: U[],
      describe: (item: T) => U
    ) {
      const start = Math.min(skipped, source.length)
      skipped -= start
      for (let i = start; i < source.length; i++) {
        const item = describe(source[i])
        if (!fits(item)) {
          if (next === offset) throw Error('context-item-limit')
          return false
        }
        target.push(item)
        next++
      }
      return true
    }
    const complete =
      append(contextRefs, page.refs, r =>
        r.selection.hit
          ? {
              ...r,
              selection: {
                ...r.selection,
                hit: queryRow(get(r.selection.hit.objectId), false)
              }
            }
          : r
      ) &&
      append(rectangles, page.rectangles, r => r) &&
      append(locked, page.locked, id => id) &&
      append(doc.layerStore.getLayers(), page.layers, layer => layer)
    return complete ? page : { ...page, nextOffset: next }
  }
  if (name === 'query') {
    const { offset = 0, limit = 50, bboxWcs: box } = a
    if (
      !Number.isSafeInteger(a.detailOffset ?? 0) ||
      (a.detailOffset ?? 0) < 0 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200 ||
      (box !== undefined &&
        (!Array.isArray(box) ||
          box.length !== 4 ||
          !box.every(Number.isFinite) ||
          box[0] > box[2] ||
          box[1] > box[3]))
    )
      throw Error('invalid-range')
    const { matches, groups, unlocatedCount } = select(a, items, get)
    const total = matches.length
    const coverage = unlocatedCount ? { partial: true, unlocatedCount } : {}
    if (a.groupBy) {
      const fits = toolBudget()
      const page: typeof groups = []
      for (const row of groups.slice(offset, offset + limit)) {
        if (!fits(row)) {
          if (!page.length) throw Error('query-item-limit')
          break
        }
        page.push(row)
      }
      const nextOffset = offset + page.length
      return {
        units,
        total,
        ...coverage,
        groupBy: a.groupBy,
        groupCount: groups.length,
        groups: page,
        ...(nextOffset < groups.length ? { nextOffset } : {})
      }
    }
    const rows = matches.slice(offset, offset + limit)
    const page: ReturnType<typeof queryRow>[] = []
    const fits = toolBudget()
    const compact = a.detailOffset === undefined && limit > 1 && total > 1
    for (const entity of rows) {
      const row = queryRow(entity, compact, a.detailOffset)
      if (!fits(row)) {
        if (!page.length) throw Error('query-item-limit')
        break
      }
      page.push(row)
    }
    const nextOffset = offset + page.length
    return {
      units,
      total,
      ...coverage,
      ...(nextOffset < total ? { nextOffset } : {}),
      items: page
    }
  }
  if (name === 'measure') {
    if (a.points?.length === 2 && !a.objectIds)
      return { units, distance: distance(a.points[0], a.points[1]) }
    if (!a.points && a.objectIds?.length === 1)
      return {
        units,
        areaUnits: 'drawing-units²',
        ...measure(get(a.objectIds[0]))
      }
    if (!a.points && a.objectIds?.length === 2) {
      const [x, y] = a.objectIds.map(get)
      const b = acapGeometryBounds(y)
      if (b)
        return {
          units,
          boundsOverlap: intersects(x, b),
          ...(x instanceof AcDbCircle && y instanceof AcDbCircle
            ? { centerDistance: distance(x.center, y.center) }
            : {})
        }
    }
    throw Error('invalid-measurement')
  }
  const groups = a.changes
  if (
    !groups ||
    !validateChangeGroups(groups).ok ||
    a.units !== units ||
    groups.length > 100 ||
    JSON.stringify(groups).length > 512000
  )
    throw Error('invalid-groups-or-units')
  const owners = new Map<string, string>()
  // Union within a selection. A quote can narrow, never widen, task targets.
  // New task references at review must not enlarge the original grant either.
  const current = refs.filter(r => r.purpose === 'target').map(r => r.selection)
  const groupsOfTargets = [
    current,
    scope?.targets ?? [],
    scope?.quotes ?? []
  ].filter(group => group.length)
  if (
    scope &&
    !scope.wholeDrawing &&
    !scope.quotes.length &&
    !scope.targets.length
  )
    throw Error('scope-required')
  const allowed = (e: AcDbEntity, created = false) =>
    groupsOfTargets.every(group =>
      group.some(s => targetMatches(e, s, created))
    )
  let count = 0
  for (const group of groups)
    for (const op of group.ops) {
      if (op.op === 'add' && op.objectIds !== undefined)
        throw Error('invalid-add')
      count += op.objectIds?.length ?? 1
      if (count > 1000) throw Error('operation-limit')
      for (const id of op.objectIds ?? []) {
        const e = get(id)
        const detail = info(e)
        if (
          !(
            'start' in detail ||
            'radius' in detail ||
            'position' in detail ||
            'vertices' in detail
          ) ||
          ('vertices' in detail && detail.vertices > 64) ||
          ('textLength' in detail && detail.textLength > 512)
        )
          throw Error('unverifiable-target')
        if (
          locked.includes(id) ||
          refs.some(r => r.purpose === 'preserve' && matches(e, r.selection)) ||
          !allowed(e)
        )
          throw Error('outside-target-or-protected')
        if (owners.has(id) && owners.get(id) !== group.groupId)
          throw Error('dependent-groups')
        owners.set(id, group.groupId)
      }
    }
  const copy = await read()
  for (const id of owners.keys())
    if (
      JSON.stringify(info(get(id))) !==
      JSON.stringify(info(copy.items.get(id)!))
    )
      throw Error('ambiguous-mapping')
  const created = acapCommitProposal(copy.doc.database, groups, 'simulation')
  const table = copy.doc.database.tables.blockTable
  const createdIds = new Set(created)
  for (const id of [...owners.keys(), ...createdIds]) {
    const e = table.getEntityById(id)
    if (!e && owners.has(id)) continue
    if (!e || (createdIds.has(id) && items.has(id)))
      throw Error('ambiguous-mapping')
    if (e instanceof AcDbLine && distance(e.startPoint, e.endPoint) === 0)
      throw Error('degenerate-line')
    if (
      refs.some(
        r =>
          r.purpose === 'preserve' &&
          (r.selection.bboxWcs || r.selection.pointWcs) &&
          matches(e, r.selection)
      )
    )
      throw Error('protected-region')
    if (createdIds.has(id) && !allowed(e, true)) throw Error('outside-target')
  }
  const diff = []
  const fits = toolBudget()
  const changedCount = owners.size + created.length
  for (const id of [...owners.keys(), ...created]) {
    const before = items.get(id),
      after = table.getEntityById(id)
    const entry = {
      id,
      before: before ? info(before) : null,
      after: after ? info(after) : null
    }
    // The byte budget limits output only. Always validate every operation.
    if (JSON.stringify(entry.before) === JSON.stringify(entry.after))
      throw Error('unchanged-or-unsupported')
    if (name === 'review' || (name === 'validate' && fits(entry)))
      diff.push(entry)
  }
  const summary = {
    units,
    changedCount,
    warnings: units === 0 ? ['unitless'] : [],
    errors: []
  }
  if (name === 'propose_changes') return summary
  return {
    ...summary,
    diff,
    ...(diff.length < changedCount ? { diffTruncated: true } : {})
  }
}
parentPort!.on('message', async ({ name, args }) => {
  try {
    parentPort!.postMessage({ value: await calculate(name, args) })
  } catch (error) {
    parentPort!.postMessage({
      error: error instanceof Error ? error.message : 'invalid-geometry'
    })
  }
})
