/**
 * 从当前模型空间提取批注坐标和图元标识。
 */
import type {
  AcApMarkupGeometry,
  AcApMarkupRecord
} from '@mlightcad/cad-simple-viewer'

/** Maximum selection size for a portable reference. */
export const acapMaxObjectIds = 200

/** 有面积批注的可发送包围盒;缩柱 {min,max} 角点形状。 */
export interface AcApWcsBox {
  min: { x: number; y: number }
  max: { x: number; y: number }
}

/**
 * 计算有面积批注几何的轴对齐包围盒,供 acapSelectedBounds 使用。
 * 这里只镜像 cad-simple-viewer 中 markupGeometryBounds 的“扩点成盒”语义
 * (line/arrow/rect/cloud/highlight/circle/callout 取控制点并集,附随引线
 * tip/anchor 也并入;点状批注 text/stamp/symbol 无面积),
 * 以便 context 在浏览器外也能被 Node 单元测试直接加载。
 */
function markupBounds(
  geometry: AcApMarkupGeometry | undefined
): AcApWcsBox | undefined {
  if (!geometry) return undefined
  const points: Array<{ x: number; y: number }> = []
  const push = (point: { x?: number; y?: number } | undefined) => {
    if (
      point &&
      typeof point.x === 'number' &&
      typeof point.y === 'number' &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y)
    ) {
      points.push({ x: point.x, y: point.y })
    }
  }
  // 引线 tip/anchor 只出现在带 callout 的几何上(rect/cloud/highlight/circle)。
  const calloutOf = (candidate: AcApMarkupGeometry) =>
    (
      candidate as {
        callout?: {
          tip?: { x?: number; y?: number }
          anchor?: { x?: number; y?: number }
        }
      }
    ).callout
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
      {
        const callout = calloutOf(geometry)
        if (callout) {
          push(callout.tip)
          push(callout.anchor)
        }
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
      {
        const callout = calloutOf(geometry)
        if (callout) {
          push(callout.tip)
          push(callout.anchor)
        }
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
 * 读取选中有面积批注的 WCS 包围盒。点状批注(text/stamp/symbol)退化
 * 为单点,没有可发送的矩形,返回 undefined。
 * @returns 归一化的 [minX, minY, maxX, maxY],或没有可用矩形。
 */
export function acapSelectedBounds(
  record: AcApMarkupRecord | undefined,
  layoutId: string
): number[] | undefined {
  if (!record || record.layoutId !== layoutId) return undefined
  const box = markupBounds(record.geometry)
  if (!box || !(box.min.x < box.max.x && box.min.y < box.max.y))
    return undefined
  return [box.min.x, box.min.y, box.max.x, box.max.y]
}

/**
 * 只保留模型空间内已解析的图元。临时图元(TEMP_ 前缀)和布局外对象
 * 不属于当前布局,不应作为选中项返回。
 * @param ids 当前选中集的图元 ID。
 * @param blockTable 块表记录表,用于解析图元所属布局。
 * @param layoutId 当前模型空间的块表记录 ID。
 * @returns 模型空间中已解析图元的 ID。
 */
export function acapSelectedObjectIds(
  ids: string[],
  blockTable: {
    getEntityById: (id: string) => { ownerId?: string } | undefined
  },
  layoutId: string
): string[] {
  return ids.filter(
    id =>
      !id.startsWith('TEMP_') &&
      blockTable.getEntityById(id)?.ownerId === layoutId
  )
}

/** 返回可作为点引用的批注插入坐标。 */
export function acapSelectedPoint(
  record: AcApMarkupRecord | undefined,
  layoutId: string
): number[] | undefined {
  const geometry = record?.geometry
  if (
    record?.layoutId !== layoutId ||
    !geometry ||
    (geometry.type !== 'stamp' &&
      geometry.type !== 'text' &&
      geometry.type !== 'symbol')
  )
    return undefined
  const point = geometry.position
  if (
    typeof point?.x === 'number' &&
    typeof point?.y === 'number' &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y)
  )
    return [point.x, point.y]
  return undefined
}
