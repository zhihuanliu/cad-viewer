/**
 * 结构化改动执行引擎:只依赖 @mlightcad/data-model,可在 Node 中直接单测。
 *
 * 支持首版通用执行路径:新增基础图元(line/circle/rectangle/polyline/point/text)、
 * 删除、移动、旋转、改图层。改动组按顺序应用;采用时宿主再次校验保留对象。
 */
import type { AcDbDatabase } from '@mlightcad/data-model'
import {
  AcDbCircle,
  AcDbDwgVersion,
  AcDbEntity,
  AcDbLayerTableRecord,
  AcDbLine,
  AcDbMText,
  AcDbPoint,
  AcDbPolyline,
  AcDbResultBuffer,
  AcGeMatrix3d,
  AcGePoint2d
} from '@mlightcad/data-model'

import {
  type AcApValidatedChange,
  acapValidOperation,
  type ChangeGroup
} from '../host/change-schema.ts'
export type { ChangeGroup, ChangeOp } from '../host/change-schema.ts'

/** Apply the same protection to source and destination layers. */
export function acapWritableLayer(db: AcDbDatabase, name: string) {
  const layer = db.tables.layerTable.getAt(name)
  return !!layer && !layer.isOff && !layer.isFrozen && !layer.isLocked
}
function requireWritable(db: AcDbDatabase, name: string) {
  if (!acapWritableLayer(db, name)) throw Error('Protected layer: ' + name)
}
function pointOf({ x, y, z = 0 }: { x: number; y: number; z?: number }) {
  return { x, y, z }
}
function polyline(
  points: { x: number; y: number; z?: number }[],
  closed: boolean
) {
  const entity = new AcDbPolyline()
  points.forEach(({ x, y }, index) =>
    entity.addVertexAt(index, new AcGePoint2d(x, y))
  )
  entity.elevation = points[0].z ?? 0
  entity.closed = closed
  return entity
}
/** 确保图层存在(setLayer / add 指定图层时使用)。 */
export function ensureLayer(db: AcDbDatabase, name: unknown) {
  if (typeof name !== 'string' || !name) return
  const table = db.tables.layerTable
  if (table.has(name)) return
  table.add(new AcDbLayerTableRecord({ name }))
}

type Addition = Extract<AcApValidatedChange, { op: 'add' }>
function createEntity(op: Addition): AcDbEntity {
  switch (op.type) {
    case 'line':
      return new AcDbLine(pointOf(op.data.start), pointOf(op.data.end))
    case 'circle':
      return new AcDbCircle(pointOf(op.data.center), op.data.radius)
    case 'polyline':
      return polyline(op.data.points, op.data.closed === true)
    case 'rectangle': {
      const { corner1: a, corner2: b } = op.data
      const minX = Math.min(a.x, b.x),
        maxX = Math.max(a.x, b.x)
      const minY = Math.min(a.y, b.y),
        maxY = Math.max(a.y, b.y)
      return polyline(
        [
          { x: minX, y: minY, z: a.z },
          { x: maxX, y: minY, z: a.z },
          { x: maxX, y: maxY, z: a.z },
          { x: minX, y: maxY, z: a.z }
        ],
        true
      )
    }
    case 'point': {
      const entity = new AcDbPoint()
      entity.position = pointOf(op.data.position)
      return entity
    }
    case 'text': {
      const { position, text, height = 2.5, rotationDeg = 0 } = op.data
      const entity = new AcDbMText()
      entity.location = pointOf(position)
      entity.contents = text
      entity.height = height
      entity.rotation = (rotationDeg * Math.PI) / 180
      return entity
    }
  }
}

function modelEntity(db: AcDbDatabase, id: string) {
  const entity =
    db.tables.blockTable.modelSpace.getIdAt(id) && db.openEntityForWrite(id)
  if (!entity) throw Error('Missing model-space entity: ' + id)
  requireWritable(db, entity.layer)
  return entity
}

function applyOp(db: AcDbDatabase, op: AcApValidatedChange) {
  if (op.op === 'add' || op.op === 'setLayer') {
    const layer = op.layer ?? db.clayer
    ensureLayer(db, layer)
    requireWritable(db, layer)
    if (op.op === 'add') {
      const entity = createEntity(op)
      entity.layer = layer
      db.tables.blockTable.modelSpace.appendEntity(entity)
      return entity.objectId
    }
  }
  const entities = op.objectIds.map(id => modelEntity(db, id))
  switch (op.op) {
    case 'erase':
      for (const entity of entities)
        if (!entity.erase()) throw Error('Erase failed: ' + entity.objectId)
      break
    case 'setLayer':
      for (const entity of entities) entity.layer = op.layer
      break
    case 'move': {
      const matrix = new AcGeMatrix3d().makeTranslation(op.dx, op.dy, 0)
      for (const entity of entities) entity.transformBy(matrix)
      break
    }
    case 'rotate': {
      const { x, y, z } = pointOf(op.center)
      const matrix = new AcGeMatrix3d()
        .makeTranslation(x, y, z)
        .multiply(
          new AcGeMatrix3d().makeRotationZ((op.angleDeg * Math.PI) / 180)
        )
        .multiply(new AcGeMatrix3d().makeTranslation(-x, -y, -z))
      for (const entity of entities) entity.transformBy(matrix)
      break
    }
  }
}

/**
 * 在数据库上应用一个改动组。组内任一步失败时整组回滚式失败:
 * 返回错误而不是留下半应用的改动。
 */
export function applyChangeGroup(db: AcDbDatabase, group: ChangeGroup) {
  const createdIds: string[] = []
  const tx = db.transactionManager
  tx.startTransaction()
  try {
    for (const op of group.ops ?? []) {
      if (!acapValidOperation(op)) throw Error('Invalid operation: ' + op?.op)
      const created = applyOp(db, op)
      if (created) createdIds.push(created)
    }
    tx.commitTransaction()
    return { groupId: group.groupId, createdIds, error: undefined }
  } catch (error) {
    tx.abortTransaction()
    return {
      groupId: group.groupId,
      createdIds: [],
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

/**
 * 按原始改动顺序应用结构化改动，已接受组 ID 只用于筛选。
 */
export function applyChanges(
  db: AcDbDatabase,
  changes: ChangeGroup[] | undefined | null,
  acceptedGroupIds: string[] | undefined | null
) {
  const createdIds: string[] = []
  const applied: string[] = []
  const failed: Array<{ groupId: string; error: string }> = []
  const accepted = new Set(acceptedGroupIds ?? [])
  for (const group of changes ?? []) {
    if (!accepted.has(group.groupId)) continue
    const result = applyChangeGroup(db, group)
    createdIds.push(...result.createdIds)
    if (result.error)
      failed.push({ groupId: group.groupId, error: result.error })
    else applied.push(group.groupId)
  }
  return { createdIds, applied, failed }
}

const binaryModelVersion = new AcDbDwgVersion('AC1027')

function exportVersion(db: AcDbDatabase) {
  // The DWG converter can populate SAB-only REGIONs even when the database
  // reports a pre-2013 format. DXF needs ACDSDATA to keep their binary bodies.
  if (db.version.value < binaryModelVersion.value) {
    for (const block of db.tables.blockTable.newIterator()) {
      for (const entity of block.newIterator()) {
        if (
          'sabBytes' in entity &&
          entity.sabBytes &&
          'acisData' in entity &&
          !entity.acisData
        )
          return binaryModelVersion
      }
    }
  }
  return db.version
}

/** Export a DXF snapshot without changing the version of the open drawing. */
export function exportDxfBytes(db: AcDbDatabase) {
  // LibreDWG returns one point object for an XRECORD group 10–18. The
  // writer expands XDATA points only, so provide scalar tags for this
  // synchronous export and always restore the original result buffers.
  const restore: Array<() => void> = []
  try {
    for (const [, record] of db.objects.xrecord.entries()) {
      const data = record.data
      if (!data) continue
      const values = data.toArray()
      if (
        !values.some(
          ({ code, value }) =>
            code >= 10 && code <= 18 && value && typeof value === 'object'
        )
      )
        continue
      const buffer = new AcDbResultBuffer(
        values.flatMap(item => {
          const { code, value } = item
          if (
            code < 10 ||
            code > 18 ||
            !value ||
            typeof value !== 'object' ||
            !('x' in value) ||
            !('y' in value)
          )
            return [item]
          const coordinates = [value.x, value.y]
          if ('z' in value) coordinates.push(value.z)
          if (!coordinates.every(Number.isFinite))
            throw Error('non-finite-geometry')
          return coordinates.map((v, i) => ({ code: code + 10 * i, value: v }))
        })
      )
      restore.push(() => {
        record.data = data
      })
      record.data = buffer
    }
    const raw = db.dxfOut(undefined, 6, exportVersion(db))
    if (typeof raw === 'string') return new TextEncoder().encode(raw)
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw)
  } finally {
    for (const reset of restore) reset()
  }
}

/** All reviewed groups share a single rollback boundary and native undo mark. */
export function acapCommitProposal(
  db: AcDbDatabase,
  groups: ChangeGroup[],
  label: string,
  runEdit = (database: AcDbDatabase, name: string, fn: () => void) =>
    database.runDatabaseEdit(name, fn)
) {
  if (!groups.length || db.transactionManager.hasTransaction())
    throw Error('Invalid transaction')
  const ids: string[] = []
  runEdit(db, label, () => {
    for (const group of groups) {
      for (const op of group.ops) {
        if (!acapValidOperation(op)) throw Error('Invalid operation')
        const created = applyOp(db, op)
        if (created) ids.push(created)
      }
    }
  })
  return ids
}
