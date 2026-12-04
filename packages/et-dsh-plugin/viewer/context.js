/** 从当前模型空间提取可交给 DSH 的批注坐标和图元标识。 */

export const MAX_OBJECT_IDS = 200

/**
 * 读取选中的矩形批注。CAD 已将点存为 WCS，此处只规范化两个对角点。
 * @param {object | undefined} record 当前文档中选中的批注。
 * @param {string} layoutId 当前模型空间的块表记录 ID。
 * @returns {number[] | undefined} 归一化的矩形，或没有可用矩形。
 */
export function selectedBounds(record, layoutId) {
  if (record?.geometry.type !== 'rect' || record.layoutId !== layoutId) return
  const { corner1, corner2 } = record.geometry
  const { x: x1, y: y1 } = corner1
  const { x: x2, y: y2 } = corner2
  if (![x1, y1, x2, y2].every(Number.isFinite) || x1 === x2 || y1 === y2) return
  return [
    Math.min(x1, x2),
    Math.min(y1, y2),
    Math.max(x1, x2),
    Math.max(y1, y2)
  ]
}

/**
 * 过滤临时对象和其他空间的对象，只发送原图模型空间块表中的选中图元。
 * @param {string[]} ids 当前视图选集。
 * @param {object} blockTable 当前图纸数据库的块表。
 * @param {string} layoutId 当前模型空间的块表记录 ID。
 * @returns {string[]} 可回查的实际图元 ID。
 */
export function selectedObjectIds(ids, blockTable, layoutId) {
  return ids.filter(
    id =>
      !id.startsWith('TEMP_') &&
      blockTable.getEntityById(id)?.ownerId === layoutId
  )
}
