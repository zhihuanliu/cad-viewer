import { parentPort, workerData } from 'node:worker_threads'

import {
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
import type { TaskRefSelection } from '../host/vault.js'
import { acapCommitProposal, type ChangeGroup } from '../viewer/changes.ts'

const {
  bytes,
  refs,
  locked
}: {
  bytes: Uint8Array
  refs: { purpose: string; selection: TaskRefSelection }[]
  locked: string[]
} = workerData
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
  for (const { selection } of refs)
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
    return { area: Math.PI * e.radius ** 2, length: 2 * Math.PI * e.radius }
  if (e instanceof AcDbPolyline && e.closed) return { area: e.area }
  throw Error('unsupported-measurement')
}
type Args = {
  units?: number
  changes?: ChangeGroup[]
  points?: Point[]
  detailOffset?: number
  offset?: number
  limit?: number
  type?: string
  layer?: string
} & TaskRefSelection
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
  if (name === 'get_context')
    return {
      units,
      coordinates: 'WCS',
      currentLayer: db.clayer,
      layers: doc.layerStore.getLayers(),
      count: items.size,
      refs: refs.map(r =>
        r.selection.hit
          ? {
              ...r,
              selection: {
                ...r.selection,
                hit: info(get(r.selection.hit.objectId))
              }
            }
          : r
      ),
      locked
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
      (box &&
        (box.length !== 4 ||
          !box.every(Number.isFinite) ||
          box[0] > box[2] ||
          box[1] > box[3]))
    )
      throw Error('invalid-range')
    // A DWG can contain empty block definitions. Their references have no
    // finite extents. Only a read-only query may return partial coverage.
    let unlocatedCount = 0
    const rows = (a.objectIds?.map(get) ?? [...items.values()]).filter(e => {
      if (
        (a.type && e.type.toLowerCase() !== a.type.toLowerCase()) ||
        (a.layer && e.layer !== a.layer)
      )
        return false
      if (!box) return true
      try {
        return intersects(e, box)
      } catch (error) {
        if (!missingBounds(error)) throw error
        unlocatedCount++
        return false
      }
    })
    return {
      units,
      total: rows.length,
      ...(unlocatedCount ? { partial: true, unlocatedCount } : {}),
      items: rows.slice(offset, offset + limit).map(e => {
        try {
          return info(e, a.detailOffset)
        } catch (error) {
          if (!missingBounds(error)) throw error
          return {
            id: e.objectId,
            type: e.type,
            layer: e.layer,
            boundsUnavailable: true
          }
        }
      })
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
      if (b) return { units, boundsOverlap: intersects(x, b) }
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
  const targets = refs.filter(r => r.purpose === 'target')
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
          (targets.length && !targets.some(r => targetMatches(e, r.selection)))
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
    if (
      targets.length &&
      createdIds.has(id) &&
      !targets.some(r => targetMatches(e, r.selection, true))
    )
      throw Error('outside-target')
  }
  const diff = [...owners.keys(), ...created].map(id => {
    const before = items.get(id),
      after = table.getEntityById(id)
    return {
      id,
      before: before ? info(before) : null,
      after: after ? info(after) : null
    }
  })
  if (diff.some(d => JSON.stringify(d.before) === JSON.stringify(d.after)))
    throw Error('unchanged-or-unsupported')
  return { units, diff, warnings: units === 0 ? ['unitless'] : [], errors: [] }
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
