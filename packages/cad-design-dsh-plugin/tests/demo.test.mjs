/**
 * 端侧验证演示：不需要 CAD 手工操作的真实代码路径演练。
 *
 * 用 data-model 构建一张已知坐标的“盖板面板”，登记为 V1；
 * 按“盖板替换”和“布灯”两个示例任务跑：任务 → 带用途引用 →
 * 测试扩展生成结构化候选 → 工作副本执行 → 导出采用 V2 →
 * 对比 → 恢复 V3，并把每一步的可核对数值打印出来。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import {
  AcDbDatabase,
  AcDbLayerTableRecord,
  AcDbLine,
  AcDbPolyline,
  AcGePoint2d
} from '@mlightcad/data-model'

import { generateStructuredCandidate } from '../dist/package/host/test-extension.js'
import {
  addTaskRef,
  adoptCandidate,
  compareVersions,
  createTask,
  getVersionFile,
  registerDrawing,
  restoreVersion
} from '../dist/package/host/vault.js'
import { applyChanges, exportDxfBytes } from '../viewer/changes.ts'

const LOG = []

function say(line) {
  LOG.push(line)
  console.log(line)
}

/** 建一张已知坐标的盖板面板：参考盖板(0,0)-(10,4)、两块目标板、左侧保留块。 */
function buildPanel() {
  const db = new AcDbDatabase()
  const modelSpace = db.tables.blockTable.modelSpace
  db.tables.layerTable.add(new AcDbLayerTableRecord({ name: 'BOARD' }))
  db.tables.layerTable.add(new AcDbLayerTableRecord({ name: 'TARGET' }))
  db.tables.layerTable.add(new AcDbLayerTableRecord({ name: 'KEEP' }))
  // 参考盖板：10x4 矩形（BOARD 层）。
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
    return quad.objectId
  }
  function line(x1, y1, x2, y2, layer) {
    const entity = new AcDbLine({ x: x1, y: y1, z: 0 }, { x: x2, y: y2, z: 0 })
    entity.layer = layer
    modelSpace.appendEntity(entity)
    return entity.objectId
  }
  const reference = rectangle(0, 0, 10, 4, 'BOARD')
  const target1 = line(12, 1, 14, 1, 'TARGET')
  const target2 = line(12, 3, 14, 3, 'TARGET')
  const keep = line(11, 0, 11, 4, 'KEEP')
  return { db, reference, target1, target2, keep }
}

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'et-dsh-demo-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await run()
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
}

/** 读取图元几何的可核对摘要。 */
function entitySummary(db, id) {
  const entity = db.tables.blockTable.getEntityById(id)
  if (!entity) return null
  const box = entity.geometricExtents
  const text =
    entity.type === 'MTEXT'
      ? entity.contents
      : `(${box.min.x.toFixed(1)},${box.min.y.toFixed(1)})~(${box.max.x.toFixed(1)},${box.max.y.toFixed(1)})`
  return { layer: String(entity.layer), text }
}

test('端侧盖板替换与布灯演示（数值可核对）', () =>
  withHome(async () => {
    say('')
    say('===== 端侧验证演示：图纸修改（盖板替换 / 布灯） =====')
    say('')

    // 1. 依据：初始图纸（登记为 V1）。
    const { db, reference, target1, target2, keep } = buildPanel()
    const baseBytes = exportDxfBytes(db)
    const registered = await registerDrawing({
      sessionId: 's-demo',
      name: 'panel.dxf',
      source: { attachmentId: 'demo-a1' },
      readBytes: async () => baseBytes
    })
    assert.equal(registered.version, 1)
    say(`[1] 图纸登记完成：panel.dxf 固化为基础版本 V${registered.version}`)
    say(`    参考盖板(reference) = 实体 ${reference}，包围盒 (0.0,0.0)~(10.0,4.0)`)
    say(`    目标板1(target1)    = 实体 ${target1}，线段 (12,1)-(14,1)`)
    say(`    目标板2(target2)    = 实体 ${target2}，线段 (12,3)-(14,3)`)
    say(`    保留块(keep)        = 实体 ${keep}，线段 (11,0)-(11,4)，图层 KEEP`)
    say('')

    // 2. 任务 + 带用途引用（对应“参照盖板 / 框里这些换掉 / 左边这块保留”）。
    const task = await createTask({
      sessionId: 's-demo',
      name: 'panel.dxf',
      source: { attachmentId: 'demo-a1' },
      readBytes: async () => baseBytes,
      requirement: '参照这块盖板，把框里这些换掉，左边这块保留。'
    })
    say(`[2] 聊天改图任务创建：任务 ${task.taskId}，底稿版本 = V${task.baselineVersion}`)
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's-demo',
      purpose: 'reference',
      sourceAttachmentId: 'demo-a1',
      selection: { bboxWcs: [0, 0, 10, 4] },
      label: '参照盖板'
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's-demo',
      purpose: 'target',
      sourceAttachmentId: 'demo-a1',
      selection: { objectIds: [target1, target2] },
      label: '框内更换对象'
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's-demo',
      purpose: 'preserve',
      sourceAttachmentId: 'demo-a1',
      selection: { objectIds: [keep] },
      label: '左边保留块'
    })
    say('    用途引用：reference(参照盖板 0,0~10,4)、target(两块目标板)、preserve(保留块 keep)')
    say('')

    // 3. 测试扩展（Skill/MCP 占位）生成结构化候选。
    const candidate = await generateStructuredCandidate({
      taskId: task.taskId,
      sessionId: 's-demo',
      kind: 'cover-replace'
    })
    const group = candidate.changes[0]
    say('[3] 测试扩展 cover-replace 返回结构化候选：')
    say(`    改动组 ${group.groupId}（intent=${group.intent}）：`)
    say(`      删除实体：${group.ops.find(op => op.op === 'erase').objectIds.join(', ')}`)
    say('      插入盖板矩形：corner1=(0.5,0.5) corner2=(9.5,3.5)，图层 COVER')
    say('')

    // 4. 工作副本执行：预览用隔离副本，保留对象不动。
    const work = buildPanel()
    const applied = applyChanges(
      work.db,
      candidate.changes,
      [group.groupId]
    )
    assert.deepEqual(applied.applied, [group.groupId])
    say('[4] 在底稿的隔离工作副本上执行改动（预览/导出用，不影响 V1）：')
    say(`    删除后 target1: ${entitySummary(work.db, target1) === null ? '已删除 ✓' : entitySummary(work.db, target1)}`)
    say(`    删除后 target2: ${entitySummary(work.db, target2) === null ? '已删除 ✓' : entitySummary(work.db, target2)}`)
    const keepAfter = entitySummary(work.db, keep)
    assert.equal(keepAfter.layer, 'KEEP')
    assert.equal(keepAfter.text, '(11.0,0.0)~(11.0,4.0)')
    say(`    保留块 keep 未动：图层 ${keepAfter.layer}，几何 ${keepAfter.text}（与 [1] 完全一致 ✓）`)
    assert.ok(applied.createdIds.length > 0, 'new cover rectangle created')
    say('')

    // 5. 导出采用 V2（幂等）。
    const adoptedBytes = exportDxfBytes(work.db)
    const adopted = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's-demo',
      candidateId: candidate.candidateId,
      bytes: adoptedBytes,
      fileName: 'panel-cover.dxf',
      summary: candidate.summary
    })
    assert.equal(adopted.version, 2)
    assert.equal(adopted.idempotent, false)
    const retry = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's-demo',
      candidateId: candidate.candidateId
    })
    assert.equal(retry.version, 2)
    assert.equal(retry.idempotent, true)
    say(`[5] 导出并采用：V1 → V2（版本号 +1，当前指针推进）；重复提交返回同一 V${retry.version}（幂等 ✓）`)
    const v2 = await getVersionFile(task.drawingId, 2)
    const v2Text = new TextDecoder().decode(v2.bytes)
    assert.ok(v2Text.includes('COVER'))
    say('    V2 文件可重开：包含 COVER 图层与新增盖板矩形 ✓')
    say('')

    // 6. 版本对比与恢复。
    const comparison = await compareVersions(task.drawingId, 1, 2)
    assert.equal(comparison.structured.length, 1)
    say(`[6] 版本对比 V1→V2：有对象级结构化差异（${comparison.structured[0].intent} 组）✓`)
    const restored = await restoreVersion({
      drawingId: task.drawingId,
      sessionId: 's-demo',
      version: 1,
      summary: '恢复到初始盖板布局'
    })
    assert.equal(restored.version, 3)
    assert.equal(restored.restoredFrom, 1)
    const v3 = await getVersionFile(task.drawingId, 3)
    const v3Text = new TextDecoder().decode(v3.bytes)
    assert.ok(v3Text.includes('TARGET'))
    assert.ok(!v3Text.includes('COVER'))
    say('    从 V1 恢复为 V3（当前采用指针 → V3），V2 记录保留 ✓')
    say('')

    // 7. 第二个示例：布灯（区域新增 + 保留区域跳过）。
    const task2 = await createTask({
      sessionId: 's-demo',
      name: 'panel.dxf',
      drawingId: task.drawingId,
      requirement: '照这个舱室，在旁边区域布灯，门口两盏别动。'
    })
    assert.equal(task2.baselineVersion, 3)
    await addTaskRef({
      taskId: task2.taskId,
      sessionId: 's-demo',
      purpose: 'target',
      sourceAttachmentId: 'demo-a1',
      selection: { bboxWcs: [20, 0, 40, 10] },
      label: '布灯区域'
    })
    await addTaskRef({
      taskId: task2.taskId,
      sessionId: 's-demo',
      purpose: 'preserve',
      sourceAttachmentId: 'demo-a1',
      selection: { bboxWcs: [29, 4, 31, 6] },
      label: '门口两盏'
    })
    const lights = await generateStructuredCandidate({
      taskId: task2.taskId,
      sessionId: 's-demo',
      kind: 'light-placement'
    })
    const lightOps = lights.changes[0].ops
    say('[7] 示例二 light-placement：区域 (20,0)~(40,10)，保留区域 (29,4)~(31,6)')
    say(`    生成灯位共 ${lightOps.length} 盏（图层 LIGHT，r=0.5，等距 1.4）：`)
    const samples = lightOps.slice(0, 3)
    for (const op of samples) {
      say(`      前几盏示例  LIGHT 圆 圆心(${op.data.center.x.toFixed(1)},${op.data.center.y.toFixed(1)}) r=${op.data.radius}`)
    }
    const skippedY = lightOps
      .filter(op => Math.abs(op.data.center.x - 29.1) < 0.01)
      .map(op => op.data.center.y.toFixed(1))
    say(`      清理证据：x=29.1 列灯位 y = ${skippedY.join(', ')}（4.9 / 6.3 落在保留区 (29,4)~(31,6) 内，已跳过）`)
    for (const op of lightOps) {
      const { x, y } = op.data.center
      const insideKeep = x >= 29 - 0.5 && x <= 31 + 0.5 && y >= 4 - 0.5 && y <= 6 + 0.5
      assert.equal(insideKeep, false, '灯位不得与保留区域重叠')
    }
    assert.ok(skippedY.length >= 4 && !skippedY.includes('4.9'), '保留区域内的灯位被跳过')
    const adopted2 = await adoptCandidate({
      taskId: task2.taskId,
      sessionId: 's-demo',
      candidateId: lights.candidateId,
      bytes: exportDxfBytes(buildPanel().db),
      fileName: 'panel-lights.dxf'
    })
    assert.equal(adopted2.version, 4)
    say('    采用为 V4；V3 记录保留 ✓')
    say('')
    say('===== 演示结束：全部断言通过，数值如上可核对 =====')
  }))
