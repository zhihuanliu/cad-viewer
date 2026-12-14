/**
 * 结构化改动执行引擎:只依赖 @mlightcad/data-model,可在 Node 中直接单测。
 *
 * 支持首版通用执行路径:新增基础图元(line/circle/rectangle/polyline/point/text)、
 * 删除、移动、旋转、改图层。改动组按顺序应用;采用时宿主再次校验保留对象。
 */
import type { AcDbDatabase } from '@mlightcad/data-model'
import {
  AcDbCircle,
  AcDbEntity,
  AcDbLayerTableRecord,
  AcDbLine,
  AcDbMText,
  AcDbPoint,
  AcDbPolyline,
  AcGeMatrix3d,
  AcGePoint2d
} from '@mlightcad/data-model'

/** 结构化改动的操作类型。 */
export interface ChangeOp {
  op: string
  type?: string
  layer?: string
  objectIds?: string[]
  data?: Record<string, unknown>
  dx?: number
  dy?: number
  center?: PointLike
  angleDeg?: number
}

export interface ChangeGroup {
  groupId: string
  intent: string
  label?: string
  ops: ChangeOp[]
}

/** data-model 可用的点形状。 */
interface PointLike {
  x?: number
  y?: number
  z?: number
}

/** 把 {x,y} 归一化为 data-model 可用的点(调用方已校验必填字段)。 */
function pointOf(value: PointLike | undefined) {
  if (!value) return undefined
  return { x: value.x!, y: value.y!, z: value.z ?? 0 }
}

function pointData(value: unknown): PointLike | undefined {
  return value && typeof value === 'object' ? (value as PointLike) : undefined
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 确保图层存在(setLayer / add 指定图层时使用)。 */
export function ensureLayer(db: AcDbDatabase, name: unknown) {
  if (typeof name !== 'string' || !name) return
  const table = db.tables.layerTable
  if (table.has(name)) return
  table.add(new AcDbLayerTableRecord({ name }))
}

/**
 * 按操作类型构造图元并追加到模型空间。
 * @returns 新图元的 objectId。
 */
export function appendEntity(db: AcDbDatabase, op: ChangeOp) {
  const modelSpace = db.tables.blockTable.modelSpace
  let entity: AcDbEntity
  const data = op.data ?? {}
  switch (op.type) {
    case 'line': {
      const start = pointOf(pointData(data.start))
      const end = pointOf(pointData(data.end))
      if (!start || !end) throw new Error('line add op needs start and end')
      entity = new AcDbLine(start, end)
      break
    }
    case 'circle': {
      const center = pointOf(pointData(data.center))
      if (!center || !finiteNumber(data.radius)) {
        throw new Error('circle add op needs center and radius')
      }
      entity = new AcDbCircle(center, data.radius)
      break
    }
    case 'polyline': {
      if (!Array.isArray(data.points) || data.points.length < 2) {
        throw new Error('polyline add op needs at least two points')
      }
      const polyline = new AcDbPolyline()
      ;(data.points as PointLike[]).forEach((item, index) => {
        polyline.addVertexAt(index, new AcGePoint2d(item.x ?? 0, item.y ?? 0))
      })
      polyline.closed = data.closed === true
      entity = polyline
      break
    }
    case 'rectangle': {
      const corner1 = pointOf(pointData(data.corner1))
      const corner2 = pointOf(pointData(data.corner2))
      if (!corner1 || !corner2) {
        throw new Error('rectangle add op needs corner1 and corner2')
      }
      const minX = Math.min(corner1.x ?? 0, corner2.x ?? 0)
      const maxX = Math.max(corner1.x ?? 0, corner2.x ?? 0)
      const minY = Math.min(corner1.y ?? 0, corner2.y ?? 0)
      const maxY = Math.max(corner1.y ?? 0, corner2.y ?? 0)
      const quad = new AcDbPolyline()
      const corners = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY }
      ]
      corners.forEach((item, index) => {
        quad.addVertexAt(index, new AcGePoint2d(item.x, item.y))
      })
      quad.closed = true
      entity = quad
      break
    }
    case 'point': {
      const position = pointOf(pointData(data.position))
      if (!position) throw new Error('point add op needs position')
      const point = new AcDbPoint()
      point.position = position
      entity = point
      break
    }
    case 'text': {
      const position = pointOf(pointData(data.position))
      if (!position || typeof data.text !== 'string') {
        throw new Error('text add op needs position and text')
      }
      const mtext = new AcDbMText()
      mtext.location = position
      mtext.contents = data.text
      mtext.height =
        finiteNumber(data.height) && data.height > 0 ? data.height : 2.5
      if (finiteNumber(data.rotationDeg)) {
        mtext.rotation = (data.rotationDeg * Math.PI) / 180
      }
      entity = mtext
      break
    }
    default:
      throw new Error(`unsupported add type ${op.type}`)
  }
  if (op.layer && typeof op.layer === 'string') {
    ensureLayer(db, op.layer)
    entity.layer = op.layer
  }
  modelSpace.appendEntity(entity)
  return entity.objectId
}

function modelEntity(db: AcDbDatabase, id: string) {
  const entity = db.openEntityForWrite(id)
  if (!entity || entity.ownerId !== db.tables.blockTable.modelSpace.objectId)
    throw new Error('Missing model-space entity: ' + id)
  return entity
}

function transformById(
  db: AcDbDatabase,
  objectId: string,
  matrix: AcGeMatrix3d
) {
  const entity = modelEntity(db, objectId)
  entity.transformBy(matrix)
  return true
}

/** 应用单个操作;抛错时由组级 try/catch 把组标记为失败。 */
function applyOp(db: AcDbDatabase, op: ChangeOp) {
  switch (op.op) {
    case 'add':
      return appendEntity(db, op)
    case 'erase':
      for (const id of op.objectIds ?? []) {
        modelEntity(db, id).erase()
      }
      return op.objectIds?.length ?? 0
    case 'move': {
      if (
        typeof op.dx !== 'number' ||
        typeof op.dy !== 'number' ||
        !Number.isFinite(op.dx) ||
        !Number.isFinite(op.dy)
      ) {
        throw new Error('move op needs dx and dy')
      }
      const matrix = new AcGeMatrix3d().makeTranslation(op.dx, op.dy, 0)
      for (const id of op.objectIds ?? []) transformById(db, id, matrix)
      return op.objectIds?.length ?? 0
    }
    case 'rotate': {
      const center = pointOf(op.center)
      if (!center || typeof op.angleDeg !== 'number') {
        throw new Error('rotate op needs center and angleDeg')
      }
      const angleRad = (op.angleDeg * Math.PI) / 180
      const matrix = new AcGeMatrix3d()
        .makeTranslation(center.x, center.y, center.z)
        .multiply(new AcGeMatrix3d().makeRotationZ(angleRad))
        .multiply(
          new AcGeMatrix3d().makeTranslation(-center.x, -center.y, -center.z)
        )
      for (const id of op.objectIds ?? []) transformById(db, id, matrix)
      return op.objectIds?.length ?? 0
    }
    case 'setLayer': {
      if (typeof op.layer !== 'string' || !op.layer) {
        throw new Error('setLayer op needs a layer name')
      }
      ensureLayer(db, op.layer)
      for (const id of op.objectIds ?? []) {
        modelEntity(db, id).layer = op.layer
      }
      return op.objectIds?.length ?? 0
    }
    default:
      throw new Error(`unsupported op ${op.op}`)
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
      const created = applyOp(db, op)
      // add 操作返回图元 objectId(string),其余操作返回计数。
      if (op.op === 'add' && created) createdIds.push(created as string)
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

/**
 * 导出当前数据库为 DXF 字节(Uint8Array)。
 */
export function exportDxfBytes(db: AcDbDatabase) {
  const raw = db.dxfOut(undefined, 6)
  if (typeof raw === 'string') return new TextEncoder().encode(raw)
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw)
}
