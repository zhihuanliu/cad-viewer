/**
 * 结构化改动执行引擎：只依赖 @mlightcad/data-model，可在 Node 中直接单测。
 *
 * 支持首版通用执行路径：新增基础图元（line/circle/rectangle/polyline/point/text）、
 * 删除、移动、旋转、改图层。改动组按顺序应用；采用时宿主再次校验保留对象。
 */
import {
  AcDbCircle,
  AcDbLayerTableRecord,
  AcDbLine,
  AcDbMText,
  AcDbPoint,
  AcDbPolyline,
  AcGeMatrix3d,
  AcGePoint2d
} from '@mlightcad/data-model'

/** 把 {x,y} 归一化为 data-model 可用的点。 */
function pointOf(value) {
  if (!value) return undefined
  return { x: value.x, y: value.y, z: value.z ?? 0 }
}

/** 确保图层存在（setLayer / add 指定图层时使用）。 */
export function ensureLayer(db, name) {
  if (typeof name !== 'string' || !name) return
  const table = db.tables.layerTable
  if (table.has(name)) return
  table.add(new AcDbLayerTableRecord({ name }))
}

/**
 * 按操作类型构造图元并追加到模型空间。
 * @returns {string} 新图元的 objectId。
 */
export function appendEntity(db, op) {
  const modelSpace = db.tables.blockTable.modelSpace
  let entity
  const data = op.data ?? {}
  switch (op.type) {
    case 'line': {
      const start = pointOf(data.start)
      const end = pointOf(data.end)
      if (!start || !end) throw new Error('line add op needs start and end')
      entity = new AcDbLine(start, end)
      break
    }
    case 'circle': {
      const center = pointOf(data.center)
      if (!center || !Number.isFinite(data.radius)) {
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
      data.points.forEach((item, index) => {
        polyline.addVertexAt(index, new AcGePoint2d(item.x, item.y))
      })
      polyline.closed = data.closed === true
      entity = polyline
      break
    }
    case 'rectangle': {
      const corner1 = pointOf(data.corner1)
      const corner2 = pointOf(data.corner2)
      if (!corner1 || !corner2) {
        throw new Error('rectangle add op needs corner1 and corner2')
      }
      const minX = Math.min(corner1.x, corner2.x)
      const maxX = Math.max(corner1.x, corner2.x)
      const minY = Math.min(corner1.y, corner2.y)
      const maxY = Math.max(corner1.y, corner2.y)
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
      const position = pointOf(data.position)
      if (!position) throw new Error('point add op needs position')
      const point = new AcDbPoint()
      point.position = position
      entity = point
      break
    }
    case 'text': {
      const position = pointOf(data.position)
      if (!position || typeof data.text !== 'string') {
        throw new Error('text add op needs position and text')
      }
      const mtext = new AcDbMText()
      mtext.location = position
      mtext.contents = data.text
      mtext.height = Number.isFinite(data.height) && data.height > 0
        ? data.height
        : 2.5
      if (Number.isFinite(data.rotationDeg)) {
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

function modelEntity(db,id) {
 const entity=db.openEntityForWrite(id)
 if(!entity || entity.ownerId !== db.tables.blockTable.modelSpace.objectId) throw new Error("Missing model-space entity: "+id)
 return entity
}

function transformById(db, objectId, matrix) {
  const entity = modelEntity(db,objectId)
  entity.transformBy(matrix)
  return true
}

/** 应用单个操作；抛错时由组级 try/catch 把组标记为失败。 */
function applyOp(db, op) {
  switch (op.op) {
    case 'add':
      return appendEntity(db, op)
    case 'erase':
      for (const id of op.objectIds ?? []) {
        modelEntity(db,id).erase()
      }
      return op.objectIds?.length ?? 0
    case 'move': {
      if (!Number.isFinite(op.dx) || !Number.isFinite(op.dy)) {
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
        .multiply(new AcGeMatrix3d().makeTranslation(-center.x, -center.y, -center.z))
      for (const id of op.objectIds ?? []) transformById(db, id, matrix)
      return op.objectIds?.length ?? 0
    }
    case 'setLayer': {
      if (typeof op.layer !== 'string' || !op.layer) {
        throw new Error('setLayer op needs a layer name')
      }
      ensureLayer(db, op.layer)
      for (const id of op.objectIds ?? []) {
        modelEntity(db,id).layer = op.layer
      }
      return op.objectIds?.length ?? 0
    }
    default:
      throw new Error(`unsupported op ${op.op}`)
  }
}

/**
 * 在数据库上应用一个改动组。组内任一步失败时整组回滚式失败：
 * 返回错误而不是留下半应用的改动。
 * @returns {{groupId: string, createdIds: string[], error?: string}}
 */
export function applyChangeGroup(db, group) {
  const createdIds = []
  const tx = db.transactionManager
  tx.startTransaction()
  try {
    for (const op of group.ops ?? []) {
      const created = applyOp(db, op)
      if (op.op === 'add' && created) createdIds.push(created)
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
 * 按给定的已接受组 ID 顺序应用结构化改动。
 * @returns {{createdIds: string[], applied: string[], failed: Array<{groupId: string, error: string}>}}
 */
export function applyChanges(db, changes, acceptedGroupIds) {
  const createdIds = []
  const applied = []
  const failed = []
  const accepted = new Set(acceptedGroupIds ?? [])
  for (const group of changes ?? []) {
    if (!accepted.has(group.groupId)) continue
    const result = applyChangeGroup(db, group)
    createdIds.push(...result.createdIds)
    if (result.error) failed.push({ groupId: group.groupId, error: result.error })
    else applied.push(group.groupId)
  }
  return { createdIds, applied, failed }
}

/**
 * 导出当前数据库为 DXF 字节（Uint8Array）。
 */
export function exportDxfBytes(db) {
  const raw = db.dxfOut(undefined, 6)
  if (typeof raw === 'string') return new TextEncoder().encode(raw)
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw)
}
