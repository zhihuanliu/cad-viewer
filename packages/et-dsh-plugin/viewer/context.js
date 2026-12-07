/** 从当前模型空间提取可交给 DSH 的批注坐标和图元标识。 */

export const MAX_OBJECT_IDS = 200

/**
 * 计算有面积批注几何的轴对齐包围盒，供 selectedBounds 使用。
 * 这里只镜像 cad-simple-viewer 中 markupGeometryBounds 的“扩点成盒”语义
 * （line/arrow/rect/cloud/highlight/circle/callout 取控制点并集，附随引线
 * tip/anchor 也并入；点状批注 text/stamp/symbol 无面积），
 * 以便 context.js 在浏览器外也能被 Node 单元测试直接加载。
 * @param {object | undefined} geometry 批注几何。
 * @returns {object | undefined} { min: {x, y}, max: {x, y} } 或没有矩形。
 */
function markupBounds(geometry) {
  if (!geometry) return undefined
  const points = []
  const push = point => {
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      points.push(point)
    }
  }
  switch (geometry.type) {
    case 'line':
    case 'arrow':
      push(geometry.start)
      push(geometry.end)
      break
    case 'rect':
    case 'cloud':
    case 'highlight':
      push(geometry.corner1)
      push(geometry.corner2)
      if (geometry.callout) {
        push(geometry.callout.tip)
        push(geometry.callout.anchor)
      }
      break
    case 'circle':
      if (
        geometry.center &&
        Number.isFinite(geometry.center.x) &&
        Number.isFinite(geometry.center.y) &&
        Number.isFinite(geometry.radius)
      ) {
        push({
          x: geometry.center.x - geometry.radius,
          y: geometry.center.y - geometry.radius
        })
        push({
          x: geometry.center.x + geometry.radius,
          y: geometry.center.y + geometry.radius
        })
      }
      if (geometry.callout) {
        push(geometry.callout.tip)
        push(geometry.callout.anchor)
      }
      break
    case 'callout':
      push(geometry.tip)
      push(geometry.anchor)
      break
    default:
      return undefined
  }
  if (points.length < 2) return undefined
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  return {
    min: { x: Math.min(...xs), y: Math.min(...ys) },
    max: { x: Math.max(...xs), y: Math.max(...ys) }
  }
}

/**
 * 读取选中有面积批注的 WCS 包围盒。点状批注（text/stamp/symbol）退化
 * 为单点，没有可发送的矩形，返回 undefined。
 * @param {object | undefined} record 当前文档中选中的批注。
 * @param {string} layoutId 当前模型空间的块表记录 ID。
 * @returns {number[] | undefined} 归一化的 [minX, minY, maxX, maxY]，
 *   或没有可用矩形。
 */
export function selectedBounds(record, layoutId) {
  if (!record || record.layoutId !== layoutId) return
  const box = markupBounds(record.geometry)
  if (!box || !(box.min.x < box.max.x && box.min.y < box.max.y)) return
  return [box.min.x, box.min.y, box.max.x, box.max.y]
}

/**
 * 只保留模型空间内已解析的图元。临时图元（TEMP_ 前缀）和布局外对象
 * 不属于当前布局，不应该交给 DSH。
 * @param {string[]} ids 当前选中集的图元 ID。
 * @param {{ getEntityById: (id: string) => object | undefined }} blockTable
 *   块表记录表，用于解析图元所属布局。
 * @param {string} layoutId 当前模型空间的块表记录 ID。
 * @returns {string[]} 模型空间中已解析图元的 ID。
 */
export function selectedObjectIds(ids, blockTable, layoutId) {
  return ids.filter(
    id =>
      !id.startsWith('TEMP_') &&
      blockTable.getEntityById(id)?.ownerId === layoutId
  )
}

/** 返回可作为点引用的批注插入坐标。 */
export function selectedPoint(record, layoutId) {
  if (
    record?.layoutId !== layoutId ||
    !['stamp', 'text', 'symbol'].includes(record?.geometry?.type)
  )
    return
  const point = record.geometry.position
  if (Number.isFinite(point?.x) && Number.isFinite(point?.y))
    return [point.x, point.y]
}
