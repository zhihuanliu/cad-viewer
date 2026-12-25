/**
 * 生成端侧验证用的示例 DXF：demo-panel.dxf（盖板面板）。
 * 内含：参考盖板（BOARD 层 0,0~10,4）、两块目标板（TARGET 层）、
 * 左侧保留块（KEEP 层 11,0~11,4）。
 *
 * 用法：node scripts/make-demo-dxf.mjs
 * 输出：static/cad-data/data/demo-panel.dxf（可直接拖进 DSH 会话上传）。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AcDbDatabase,
  AcDbLayerTableRecord,
  AcDbLine,
  AcDbPolyline,
  AcGePoint2d
} from '@mlightcad/data-model'

import { exportDxfBytes } from '../viewer/changes.js'

const root = fileURLToPath(new URL('..', import.meta.url))

const db = new AcDbDatabase()
const modelSpace = db.tables.blockTable.modelSpace
for (const name of ['BOARD', 'TARGET', 'KEEP']) {
  db.tables.layerTable.add(new AcDbLayerTableRecord({ name }))
}
function rectangle(x1, y1, x2, y2, layer) {
  const quad = new AcDbPolyline()
  for (const [index, point] of [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 }
  ].entries()) {
    quad.addVertexAt(index, new AcGePoint2d(point.x, point.y))
  }
  quad.closed = true
  quad.layer = layer
  modelSpace.appendEntity(quad)
}
function line(x1, y1, x2, y2, layer) {
  const entity = new AcDbLine({ x: x1, y: y1, z: 0 }, { x: x2, y: y2, z: 0 })
  entity.layer = layer
  modelSpace.appendEntity(entity)
}

rectangle(0, 0, 10, 4, 'BOARD') // 参考盖板
line(12, 1, 14, 1, 'TARGET') // 目标板 1
line(12, 3, 14, 3, 'TARGET') // 目标板 2
line(11, 0, 11, 4, 'KEEP') // 左边保留块

const out = join(root, '../cad-workbench-core/static', 'cad-data', 'data', 'demo-panel.dxf')
await mkdir(dirname(out), { recursive: true })
await writeFile(out, exportDxfBytes(db))
console.log(`written: ${out}`)
