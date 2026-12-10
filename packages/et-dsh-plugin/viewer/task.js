/**
 * 任务相关画布逻辑：任务绑定、带用途引用定位、结构化改动的几何换算。
 * 纯函数部分可在 Node 中单测（tests/task-geometry.test.mjs）。
 */

/**
 * 由模型空间图元 ID 计算 WCS 轴对齐包围盒。
 * 这里只依赖 blockTable.getEntityById 返回的 geometricExtents（{min, max} 角点），
 * 以便浏览器外的单元测试用记录模拟。
 * @param {string[]} ids 模型空间图元 ID。
 * @param {{ getEntityById: (id: string) => object | undefined }} blockTable
 * @returns {{min: {x: number, y: number}, max: {x: number, y: number}} | undefined}
 */
export function entityBounds(ids, blockTable) {
  let box
  for (const id of ids) {
    const entity = blockTable.getEntityById(id)
    const extents = entity?.geometricExtents
    // 实体包围盒角点同时可能是 {min,max} 或 {minPoint,maxPoint}，两种形状都收。
    const min = extents?.min ?? extents?.minPoint
    const max = extents?.max ?? extents?.maxPoint
    if (!min || !max || !Number.isFinite(min.x) || !Number.isFinite(max.y)) {
      continue
    }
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
  if (!box || !(box.min.x < box.max.x && box.min.y < box.max.y)) return undefined
  return box
}

/**
 * 把引用选区换算成可缩放的包围盒；单点退化为小方框。
 * @param {object} selection cad-context/v1 选区：bboxWcs | pointWcs | objectIds。
 * @param {{ getEntityById: (id: string) => object | undefined }} blockTable
 * @returns {{min: {x: number, y: number}, max: {x: number, y: number}} | undefined}
 */
export function referenceBounds(selection, blockTable) {
  if (!selection) return undefined
  if (Array.isArray(selection.bboxWcs) && selection.bboxWcs.length === 4) {
    const [minX, minY, maxX, maxY] = selection.bboxWcs
    if (minX < maxX && minY < maxY) return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } }
  }
  if (Array.isArray(selection.pointWcs) && selection.pointWcs.length === 2) {
    const [x, y] = selection.pointWcs
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const pad = 1
      return { min: { x: x - pad, y: y - pad }, max: { x: x + pad, y: y + pad } }
    }
  }
  if (Array.isArray(selection.objectIds) && selection.objectIds.length) {
    return entityBounds(selection.objectIds, blockTable)
  }
  return undefined
}
