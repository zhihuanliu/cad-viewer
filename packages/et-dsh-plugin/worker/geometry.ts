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
    for (const id of selection.objectIds ?? [])
      if (!items.has(id)) throw Error('unmapped-target')
  return { doc, items }
}
type Point = { x: number; y: number; z?: number }
const xyz = ({ x, y, z = 0 }: Point) => ({ x, y, z })
function info(e: AcDbEntity) {
  const b = e.geometricExtents
  const bounds = b ? [b.min.x, b.min.y, b.max.x, b.max.y] : undefined
  const base = { id: e.objectId, type: e.type, layer: e.layer, bounds }
  if (e instanceof AcDbLine)
    return { ...base, start: xyz(e.startPoint), end: xyz(e.endPoint) }
  if (e instanceof AcDbCircle)
    return { ...base, center: xyz(e.center), radius: e.radius }
  if (e instanceof AcDbPoint) return { ...base, position: xyz(e.position) }
  if (e instanceof AcDbMText)
    return {
      ...base,
      position: xyz(e.location),
      text: e.contents.slice(0, 512)
    }
  if (e instanceof AcDbPolyline)
    return {
      ...base,
      closed: e.closed,
      vertices: e.numberOfVertices,
      points: Array.from({ length: Math.min(64, e.numberOfVertices) }, (_, i) =>
        xyz(e.getPoint2dAt(i))
      )
    }
  return base
}
function intersects(e: AcDbEntity, box: number[]) {
  const b = info(e).bounds
  if (!b || !b.every(Number.isFinite)) throw Error('unmapped-bounds')
  return b[2] >= box[0] && b[0] <= box[2] && b[3] >= box[1] && b[1] <= box[3]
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
  if (name === 'get_context')
    return {
      units,
      coordinates: 'WCS',
      currentLayer: db.clayer,
      layers: doc.layerStore.getLayers(),
      count: items.size,
      refs,
      locked
    }
  if (name === 'query') {
    const { offset = 0, limit = 50, bboxWcs: box } = a
    if (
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
    const rows = (a.objectIds?.map(get) ?? [...items.values()]).filter(
      e =>
        (!a.type || e.type.toLowerCase() === a.type.toLowerCase()) &&
        (!a.layer || e.layer === a.layer) &&
        (!box || intersects(e, box))
    )
    return {
      units,
      total: rows.length,
      items: rows.slice(offset, offset + limit).map(info)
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
      const b = info(y).bounds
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
        if (
          locked.includes(id) ||
          refs.some(r => r.purpose === 'preserve' && matches(e, r.selection)) ||
          (targets.length && !targets.some(r => matches(e, r.selection)))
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
  for (const id of created) {
    const e = table.getEntityById(id)
    if (!e || items.has(id)) throw Error('ambiguous-mapping')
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
      targets.every(r => !!r.selection.bboxWcs) &&
      !targets.some(r => matches(e, r.selection))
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
