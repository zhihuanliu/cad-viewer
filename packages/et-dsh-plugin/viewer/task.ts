/**
 * 任务相关画布逻辑:任务绑定、带用途引用定位、结构化改动的几何换算。
 * 纯函数部分可在 Node 中单测。
 */

/** 图元几何的 {min, max} 角点形状(data-model geometricExtents)。 */
type Point2d = { x: number; y: number }

export interface ExtentsBox {
  min: Point2d
  max: Point2d
}

type EntityExtents = ExtentsBox | { minPoint: Point2d; maxPoint: Point2d }

/**
 * 由模型空间图元 ID 计算 WCS 轴对齐包围盒。
 * 这里只依赖 blockTable.getEntityById 返回的 geometricExtents({min, max} 角点),
 * 以便浏览器外的单元测试用记录模拟。
 */
export function entityBounds(
  ids: string[],
  blockTable: {
    getEntityById: (
      id: string
    ) => { geometricExtents?: EntityExtents } | undefined
  }
): ExtentsBox | undefined {
  let box: ExtentsBox | undefined
  for (const id of ids) {
    const entity = blockTable.getEntityById(id)
    const extents = entity?.geometricExtents
    // 实体包围盒角点同时可能是 {min,max} 或 {minPoint,maxPoint},两种形状都收。
    if (!extents) continue
    const min = 'min' in extents ? extents.min : extents.minPoint
    const max = 'max' in extents ? extents.max : extents.maxPoint
    if (
      !min ||
      !max ||
      min.x > max.x ||
      min.y > max.y ||
      ![min.x, min.y, max.x, max.y].every(Number.isFinite)
    )
      continue
    box = box
      ? {
          min: {
            x: Math.min(box.min.x, min.x),
            y: Math.min(box.min.y, min.y)
          },
          max: {
            x: Math.max(box.max.x, max.x),
            y: Math.max(box.max.y, max.y)
          }
        }
      : { min: { x: min.x, y: min.y }, max: { x: max.x, y: max.y } }
  }
  if (!box) return undefined
  const width = box.max.x - box.min.x,
    height = box.max.y - box.min.y
  // A point is valid geometry. referenceBounds pads it in both axes for zoom.
  if (!width && !height) return box
  // A single horizontal or vertical line still needs a nonempty zoom window.
  if (!width) {
    box.min.x -= height * 0.025
    box.max.x += height * 0.025
  }
  if (!height) {
    box.min.y -= width * 0.025
    box.max.y += width * 0.025
  }
  return box
}

/** cad-context/v1 选区:bboxWcs | pointWcs | objectIds。 */
export interface ContextSelection {
  bboxWcs?: number[]
  pointWcs?: number[]
  objectIds?: string[]
}

/**
 * 把引用选区换算成可缩放的包围盒;单点退化为小方框。
 */
export function referenceBounds(
  selection: ContextSelection | undefined,
  blockTable: Parameters<typeof entityBounds>[1],
  padding = 1
): ExtentsBox | undefined {
  if (!selection) return undefined
  const pad = Number.isFinite(padding) && padding > 0 ? padding : 1
  if (Array.isArray(selection.bboxWcs) && selection.bboxWcs.length === 4) {
    const [minX, minY, maxX, maxY] = selection.bboxWcs
    if (selection.bboxWcs.every(Number.isFinite) && minX < maxX && minY < maxY)
      return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } }
  }
  if (Array.isArray(selection.pointWcs) && selection.pointWcs.length === 2) {
    const [x, y] = selection.pointWcs
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return {
        min: { x: x - pad, y: y - pad },
        max: { x: x + pad, y: y + pad }
      }
    }
  }
  if (Array.isArray(selection.objectIds) && selection.objectIds.length) {
    const box = entityBounds(selection.objectIds, blockTable)
    if (!box) return undefined
    for (const axis of ['x', 'y'] as const) {
      if (box.min[axis] === box.max[axis]) {
        box.min[axis] -= pad
        box.max[axis] += pad
      }
    }
    return box
  }
  return undefined
}
