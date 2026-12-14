/** 测试扩展（行业 Skill/MCP 占位）验证盖板替换与布灯两条结构化改动路径。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  addTaskRef,
  adoptCandidate,
  createTask,
  getTask
} from '../dist/package/host/vault.js'
import { generateStructuredCandidate } from '../dist/package/host/test-extension.js'

const SMALL_DXF = `0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n`
const V2_DXF = `0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nOBJECT\n10\n0.0\n20\n0.0\n11\n10.0\n21\n0.0\n0\nENDSEC\n0\nEOF\n`

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'et-dsh-ext-'))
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

test('cover-replace groups the deletion and insertion and keeps preserved objects', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'board.dxf',
      source: { attachmentId: 'a1' },
      readBytes: async () => Buffer.from(SMALL_DXF)
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'target',
      sourceAttachmentId: 'a1',
      selection: { objectIds: ['old-1', 'old-2'] },
      label: '框内更换对象'
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'reference',
      sourceAttachmentId: 'a1',
      selection: { bboxWcs: [0, 0, 10, 10] },
      label: '参照盖板'
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'preserve',
      sourceAttachmentId: 'a1',
      selection: { objectIds: ['keep-1'] },
      label: '左边保留块'
    })

    const candidate = await generateStructuredCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      kind: 'cover-replace'
    })
    assert.equal(candidate.source, 'structured')
    assert.equal(candidate.generatedBy, 'cover-replace')
    const group = candidate.changes[0]
    assert.equal(group.intent, 'replace')
    assert.deepEqual(
      group.ops.find(op => op.op === 'erase').objectIds,
      ['old-1', 'old-2']
    )
    const added = group.ops.find(op => op.op === 'add')
    assert.equal(added.type, 'rectangle')
    assert.equal(added.layer, 'COVER')
    assert.ok(candidate.summary.includes('盖板'))

    const adopted = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: candidate.candidateId,
      bytes: V2_DXF,
      fileName: 'board-cover.dxf'
    })
    assert.equal(adopted.version, 2)

    // 保留对象被破坏性改动命中时，Host 拒绝采用。
    const badTask = await createTask({
      sessionId: 's2',
      drawingId: task.drawingId,
      requirement: '不该动保留对象'
    })
    await addTaskRef({
      taskId: badTask.taskId,
      sessionId: 's2',
      purpose: 'target',
      sourceAttachmentId: 'a1',
      selection: { objectIds: ['old-1'] }
    })
    await addTaskRef({
      taskId: badTask.taskId,
      sessionId: 's2',
      purpose: 'preserve',
      sourceAttachmentId: 'a1',
      selection: { objectIds: ['old-1'] }
    })
    await addTaskRef({
      taskId: badTask.taskId,
      sessionId: 's2',
      purpose: 'reference',
      sourceAttachmentId: 'a1',
      selection: { bboxWcs: [0, 0, 10, 10] }
    })
    const risky = await generateStructuredCandidate({
      taskId: badTask.taskId,
      sessionId: 's2',
      kind: 'cover-replace'
    })
    await assert.rejects(
      adoptCandidate({
        taskId: badTask.taskId,
        sessionId: 's2',
        candidateId: risky.candidateId,
        bytes: V2_DXF,
        fileName: 'bad.dxf'
      }),
      error => error.message.includes('preserved objects')
    )
  }))

test('light-placement adds LIGHT circles inside the region and skips preserved areas', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'cabin.dxf',
      source: { attachmentId: 'a1' },
      readBytes: async () => Buffer.from(SMALL_DXF)
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'target',
      sourceAttachmentId: 'a1',
      selection: { bboxWcs: [0, 0, 12, 8] },
      label: '布灯区域'
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'preserve',
      sourceAttachmentId: 'a1',
      selection: { bboxWcs: [5, 3, 7, 5] },
      label: '门口两盏'
    })

    const candidate = await generateStructuredCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      kind: 'light-placement'
    })
    assert.equal(candidate.source, 'structured')
    const group = candidate.changes[0]
    assert.equal(group.intent, 'add')
    assert.ok(group.ops.length > 0)
    for (const op of group.ops) {
      assert.equal(op.op, 'add')
      assert.equal(op.type, 'circle')
      assert.equal(op.layer, 'LIGHT')
      const { x, y } = op.data.center
      const radius = op.data.radius
      assert.ok(x >= 0 && x <= 12 && y >= 0 && y <= 8, 'light inside region')
      // 灯位圆与保留区域（门口两盏）相交时必须在生成阶段被跳过。
      const nearestX = Math.max(5, Math.min(x, 7))
      const nearestY = Math.max(3, Math.min(y, 5))
      const distance = Math.hypot(x - nearestX, y - nearestY)
      assert.ok(distance > radius, 'no light overlaps preserved area')
    }
    const adopted = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: candidate.candidateId,
      bytes: V2_DXF,
      fileName: 'cabin-lights.dxf'
    })
    assert.equal(adopted.version, 2)
    const fresh = await getTask(task.taskId)
    assert.equal(fresh.adopted.version, 2)
  }))
