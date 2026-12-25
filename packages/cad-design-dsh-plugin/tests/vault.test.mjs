/** 工作区图纸登记、版本条件采用、幂等、恢复、对比与任务权限的单元测试。 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import {
  acapTaskSnapshot,
  addCandidate,
  addTaskRef,
  adoptCandidate,
  compareVersions,
  createTask,
  getDrawing,
  getTask,
  getVersionFile,
  importLegacyWorkspace,
  inWorkspace,
  listDrawings,
  publicDrawing,
  publishWorkspaceDrawing,
  rebaseTask,
  registerDrawing,
  restoreVersion,
  saveManualVersion,
  taskBrief,
  validateDrawingBytes,
  VaultError
} from '../dist/package/host/vault.js'

const SMALL_DXF = '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'
const V2_DXF =
  '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nOBJECT\n10\n0.0\n20\n0.0\n11\n10.0\n21\n0.0\n0\nENDSEC\n0\nEOF\n'

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'et-dsh-vault-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await run(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
}

const readBytes = value => async () => Buffer.from(value)

test('candidate rounds reject invalid numbers and store only requested rounds in order', () =>
  withHome(async () => {
    const sessionId = 's1'
    const { taskId } = await createTask({
      sessionId,
      source: { attachmentId: 'a1' },
      name: 'drawing.dxf',
      readBytes: readBytes(SMALL_DXF)
    })
    const add = round =>
      addCandidate({ sessionId, taskId, round, source: 'suggestion' })
    for (const round of [0, -1, 1.5, NaN])
      await assert.rejects(add(round), { code: 'invalid' })
    await add(1000)
    await add(4)
    await add()
    const task = await getTask(taskId)
    assert.equal(task.currentRound, 1000)
    assert.deepEqual(
      task.rounds.map(r => [r.round, r.candidates.length]),
      [
        [1, 0],
        [4, 1],
        [1000, 2]
      ]
    )
    await assert.rejects(add(Number.MAX_SAFE_INTEGER + 1), { code: 'invalid' })
  }))

for (const attachmentId of [undefined, 'a1'])
  test(`moved ${attachmentId ? 'upload' : 'copy'} keeps its path reserved for its own history`, () =>
    withHome(async root => {
      const input = {
        root,
        sessionId: 's1',
        requestId: 'original',
        name: 'floor.dxf',
        bytes: Buffer.from(SMALL_DXF)
      }
      const original = await publishWorkspaceDrawing({ ...input, attachmentId })
      await saveManualVersion(original.drawingId, 1, 's1', 'edit', Buffer.from(V2_DXF))
      await rm(original.path)
      await assert.rejects(
        publishWorkspaceDrawing({ ...input, requestId: 'copy' }),
        { code: 'conflict' }
      )
      const upload = await publishWorkspaceDrawing({ ...input, attachmentId: 'a2' })
      assert.equal(upload.name, 'floor-2.dxf')
      assert.notEqual(upload.drawingId, original.drawingId)
      assert.equal((await getDrawing(original.drawingId)).currentVersion, 2)
      await assert.rejects(readFile(original.path), { code: 'ENOENT' })
    }))

test('manual versions, archived uploads and named copies retain distinct baselines', () =>
  withHome(async root => {
    const input = {
      root,
      sessionId: 's1',
      name: 'floor.dxf',
      requestId: 'upload',
      attachmentId: 'a1',
      bytes: Buffer.from(SMALL_DXF)
    }
    const original = await publishWorkspaceDrawing(input)
    assert.deepEqual(await publishWorkspaceDrawing(input), original)
    const pathOpen = await registerDrawing({
      sessionId: 's1',
      name: input.name,
      source: { path: original.path }
    })
    assert.equal(pathOpen.drawingId, original.drawingId)
    const other = await publishWorkspaceDrawing({
      ...input,
      attachmentId: 'a2'
    })
    assert.equal(other.name, 'floor-2.dxf')
    const versions = await Promise.allSettled(
      ['one', 'two'].map(request =>
        saveManualVersion(
          original.drawingId,
          1,
          's1',
          request,
          Buffer.from(V2_DXF)
        )
      )
    )
    assert.equal(versions.filter(v => v.status === 'fulfilled').length, 1)
    const request = versions[0].status === 'fulfilled' ? 'one' : 'two'
    assert.equal(
      (
        await saveManualVersion(
          original.drawingId,
          1,
          's1',
          request,
          Buffer.from(V2_DXF)
        )
      ).version,
      2
    )
    assert.equal(
      (await getVersionFile(original.drawingId, 1)).bytes.toString(),
      SMALL_DXF
    )
    const copy = {
      ...input,
      name: 'export.dxf',
      attachmentId: undefined,
      requestId: 'copy',
      bytes: Buffer.from(V2_DXF)
    }
    const exported = await publishWorkspaceDrawing(copy)
    assert.notEqual(exported.drawingId, original.drawingId)
    assert.equal(
      publicDrawing(await getDrawing(exported.drawingId)).history[0].origin,
      'manual'
    )
    assert.deepEqual(await publishWorkspaceDrawing(copy), exported)
    await assert.rejects(
      publishWorkspaceDrawing({ ...copy, requestId: 'other' }),
      { code: 'conflict' }
    )
    assert.equal(await readFile(exported.path, 'utf8'), V2_DXF)
    const task = await createTask({
      sessionId: 's1',
      drawingId: exported.drawingId,
      name: exported.name
    })
    assert.equal(task.baselineVersion, 1)
    assert.equal(task.drawingId, exported.drawingId)
  }))

test('stored records reject missing collections and remain intact', () =>
  withHome(async home => {
    const drawingDir = join(home, 'et-cad', 'drawings')
    const taskDir = join(home, 'et-cad', 'tasks')
    await mkdir(drawingDir, { recursive: true })
    await mkdir(taskDir, { recursive: true })
    const drawingId = 'd-0123456789abcdef0123'
    const taskId = 't-0123456789ab'
    const drawingFile = join(drawingDir, `${drawingId}.json`)
    const taskFile = join(taskDir, `${taskId}.json`)
    const drawing = JSON.stringify({ drawingId, currentVersion: 1 })
    const task = JSON.stringify({ taskId, sessionId: 's1', drawingId })
    await writeFile(drawingFile, drawing)
    await writeFile(taskFile, task)
    await assert.rejects(getDrawing(drawingId), /Invalid stored drawing/)
    await assert.rejects(getTask(taskId), /Invalid stored task/)
    assert.equal(await readFile(drawingFile, 'utf8'), drawing)
    assert.equal(await readFile(taskFile, 'utf8'), task)
  }))

test('legacy drawings and tasks remain readable after workspace import', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'legacy.dxf',
      source: { attachmentId: 'legacy' },
      readBytes: readBytes(SMALL_DXF),
      requirement: '保留历史任务'
    })
    await inWorkspace('workspace-1', async () => {
      await importLegacyWorkspace('workspace-1', async sessionId =>
        sessionId === 's1' ? 'workspace-1' : null
      )
      assert.equal((await getDrawing(task.drawingId)).currentVersion, 1)
      assert.equal((await getTask(task.taskId)).requirement, '保留历史任务')
    })
  }))

test('validateDrawingBytes accepts real-looking files and rejects garbage', () => {
  assert.deepEqual(
    validateDrawingBytes('a.dxf', Buffer.from(SMALL_DXF)).ok,
    true
  )
  assert.equal(validateDrawingBytes('a.dxf', Buffer.from('garbage')).ok, false)
  assert.equal(validateDrawingBytes('a.dxf', Buffer.alloc(0)).ok, false)
  assert.equal(validateDrawingBytes('a.png', Buffer.from(SMALL_DXF)).ok, false)
  assert.equal(
    validateDrawingBytes('a.dwg', Buffer.from('AC1015' + 'x'.repeat(20))).ok,
    true
  )
  assert.equal(validateDrawingBytes('a.dwg', Buffer.from('short')).ok, false)
})

test('registering stores the original content as V1 and re-registration is a no-op', () =>
  withHome(async () => {
    const one = await registerDrawing({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    assert.equal(one.registered, true)
    assert.equal(one.version, 1)
    assert.equal(one.currentVersion, 1)

    const again = await registerDrawing({
      sessionId: 's2',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes('0\nSECOND CONTENT\n')
    })
    assert.equal(again.registered, false)
    assert.equal(again.version, null)
    const file = await getVersionFile(one.drawingId, 1)
    assert.equal(file.bytes.toString(), SMALL_DXF)
  }))

test('same-name uploads with different attachment ids are different drawings', () =>
  withHome(async () => {
    const a = await registerDrawing({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const b = await registerDrawing({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a2' },
      readBytes: readBytes(V2_DXF)
    })
    assert.notEqual(a.drawingId, b.drawingId)
    assert.equal((await listDrawings()).length, 2)
  }))

test('registering from a path freezes V1 even when the original file is later overwritten', () =>
  withHome(async () => {
    const path = join(process.env.DSH_HOME, 'plans', 'site.dxf')
    await mkdir(join(process.env.DSH_HOME, 'plans'), { recursive: true })
    await writeFile(path, SMALL_DXF)
    const registered = await registerDrawing({
      sessionId: 's1',
      name: 'site.dxf',
      source: { path },
      readBytes: () => readFile(path)
    })
    await writeFile(path, '0\nOVERWRITTEN LATER\n')
    const file = await getVersionFile(registered.drawingId, 1)
    assert.equal(file.bytes.toString(), SMALL_DXF)
  }))

test('createTask binds the current version as baseline and registers V1 on first use', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF),
      requirement: '参照盖板，替换框内对象，保留左侧。'
    })
    assert.equal(task.baselineVersion, 1)
    assert.equal(task.drawingId.startsWith('d-'), true)
    assert.equal(task.refs.length, 0)
    assert.equal(task.drawing.currentVersion, 1)
    assert.equal(task.currentRound, 1)

    // 跨聊天基于同一张工作区图纸直接绑定，不重复登记。
    const second = await createTask({
      sessionId: 's2',
      drawingId: task.drawingId
    })
    assert.equal(second.drawingId, task.drawingId)
    assert.equal(second.baselineVersion, 1)
  }))

test('task refs carry purpose and are session-scoped', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const withRefs = await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'preserve',
      selection: { objectIds: ['p1', 'p2'] },
      label: '门口气管'
    })
    assert.equal(withRefs.refs.length, 1)
    assert.equal(withRefs.refs[0].refId, 'r-1')
    await assert.rejects(
      addTaskRef({
        taskId: task.taskId,
        sessionId: 'other',
        purpose: 'target',
        selection: { objectIds: ['x'] }
      }),
      error => error instanceof VaultError && error.code === 'forbidden'
    )
    await assert.rejects(
      addTaskRef({
        taskId: task.taskId,
        sessionId: 's1',
        purpose: 'surprise',
        selection: { objectIds: ['x'] }
      }),
      error => error instanceof VaultError && error.code === 'invalid'
    )
    // 其他会话既不能读任务，任务列表也只返回本会话。
    await assert.rejects(
      getTask(task.taskId + '!'),
      error => error instanceof VaultError && error.code === 'not-found'
    )
    await assert.rejects(
      taskBrief(task.taskId, 'other'),
      error => error instanceof VaultError && error.code === 'forbidden'
    )
    const { listTasks } = await import('../dist/package/host/vault.js')
    assert.equal((await listTasks('s1')).length, 1)
    assert.equal((await listTasks('nobody')).length, 0)
  }))

test('candidates never advance the version pointer and later rounds are kept separate', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const first = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 1,
      source: 'whole-dxf',
      fileName: 'revised.dxf',
      bytes: V2_DXF,
      summary: '整图修订候选 A'
    })
    assert.equal(first.round, 1)
    const second = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 2,
      source: 'whole-dxf',
      fileName: 'revised2.dxf',
      bytes: V2_DXF,
      summary: '第二轮候选 B'
    })
    assert.equal(second.round, 2)
    const fresh = await getTask(task.taskId)
    assert.equal(fresh.currentRound, 2)
    assert.equal(fresh.rounds.length, 2)
    assert.equal(fresh.rounds[0].candidates.length, 1)
    assert.equal(fresh.rounds[1].candidates.length, 1)
    const drawing = await getDrawing(task.drawingId)
    assert.equal(
      drawing.currentVersion,
      1,
      'candidates must not consume versions'
    )
  }))

test('adoption is conditional, idempotent, and stores the result file first', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const candidate = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 1,
      source: 'whole-dxf',
      fileName: 'site-revised.dxf',
      bytes: V2_DXF,
      summary: '替换盖板'
    })
    const adopted = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: candidate.candidateId
    })
    assert.equal(adopted.version, 2)
    assert.equal(adopted.idempotent, false)
    const drawing = await getDrawing(task.drawingId)
    assert.equal(drawing.currentVersion, 2)
    assert.equal(drawing.versions.length, 2)
    assert.equal(drawing.versions[1].parentVersion, 1)
    assert.equal(drawing.versions[1].sourceTaskId, task.taskId)

    // 重复提交返回已经生成的版本，不重复改图。
    const retry = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: candidate.candidateId
    })
    assert.equal(retry.version, 2)
    assert.equal(retry.idempotent, true)
    assert.equal((await getDrawing(task.drawingId)).currentVersion, 2)

    // 版本内容可重现。
    const file = await getVersionFile(task.drawingId, 2)
    assert.equal(file.bytes.toString(), V2_DXF)
  }))

test('a stale baseline cannot be adopted and rebasing lets the redo proceed', () =>
  withHome(async () => {
    const taskA = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const taskB = await createTask({
      sessionId: 's2',
      drawingId: taskA.drawingId
    })
    const candidateA = await addCandidate({
      taskId: taskA.taskId,
      sessionId: 's1',
      round: 1,
      source: 'whole-dxf',
      fileName: 'a-revised.dxf',
      bytes: V2_DXF
    })
    await adoptCandidate({
      taskId: taskA.taskId,
      sessionId: 's1',
      candidateId: candidateA.candidateId
    })
    // B 的底稿仍是 V1，当前已是 V2 → 冲突，并带出当前版本。
    const candidateB = await addCandidate({
      taskId: taskB.taskId,
      sessionId: 's2',
      round: 1,
      source: 'whole-dxf',
      fileName: 'b-revised.dxf',
      bytes: V2_DXF
    })
    await assert.rejects(
      adoptCandidate({
        taskId: taskB.taskId,
        sessionId: 's2',
        candidateId: candidateB.candidateId
      }),
      error =>
        error instanceof VaultError &&
        error.code === 'conflict' &&
        error.details.currentVersion === 2
    )
    // 基于 V4 重做：更新底稿后重做候选，再采用为下一版。
    await rebaseTask({
      taskId: taskB.taskId,
      sessionId: 's2',
      baselineVersion: 2
    })
    const redone = await addCandidate({
      taskId: taskB.taskId,
      sessionId: 's2',
      round: 2,
      source: 'whole-dxf',
      fileName: 'b-v2.dxf',
      bytes: V2_DXF
    })
    assert.equal(redone.baseVersion, 2)
    const adopted = await adoptCandidate({
      taskId: taskB.taskId,
      sessionId: 's2',
      candidateId: redone.candidateId
    })
    assert.equal(adopted.version, 3)
  }))

test('concurrent adoptions from the same baseline produce exactly one next version', () =>
  withHome(async () => {
    const taskA = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const taskB = await createTask({
      sessionId: 's2',
      drawingId: taskA.drawingId
    })
    const [candidateA, candidateB] = await Promise.all([
      addCandidate({
        taskId: taskA.taskId,
        sessionId: 's1',
        round: 1,
        source: 'whole-dxf',
        fileName: 'a.dxf',
        bytes: V2_DXF
      }),
      addCandidate({
        taskId: taskB.taskId,
        sessionId: 's2',
        round: 1,
        source: 'whole-dxf',
        fileName: 'b.dxf',
        bytes: V2_DXF
      })
    ])
    const results = await Promise.allSettled([
      adoptCandidate({
        taskId: taskA.taskId,
        sessionId: 's1',
        candidateId: candidateA.candidateId
      }),
      adoptCandidate({
        taskId: taskB.taskId,
        sessionId: 's2',
        candidateId: candidateB.candidateId
      })
    ])
    const fulfilled = results.filter(result => result.status === 'fulfilled')
    const rejected = results.filter(result => result.status === 'rejected')
    assert.equal(fulfilled.length, 1)
    assert.equal(fulfilled[0].value.version, 2)
    assert.equal(rejected.length, 1)
    assert.equal(rejected[0].reason.code, 'conflict')
    assert.equal((await getDrawing(taskA.drawingId)).currentVersion, 2)
  }))

test('structured candidates validate ops and preserve references from destructive edits', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    await addTaskRef({
      taskId: task.taskId,
      sessionId: 's1',
      purpose: 'preserve',
      selection: { objectIds: ['keep-1'] },
      label: '左边保留块'
    })
    const badOps = [
      {
        groupId: 'g0',
        intent: 'erase',
        ops: [{ op: 'explode', objectIds: ['x'] }]
      }
    ]
    await assert.rejects(
      addCandidate({
        taskId: task.taskId,
        sessionId: 's1',
        round: 1,
        source: 'structured',
        changes: badOps
      }),
      error => error instanceof VaultError && error.code === 'invalid'
    )
    const touchingPreserved = [
      {
        groupId: 'g1',
        intent: 'replace',
        ops: [{ op: 'erase', objectIds: ['keep-1', 'old-1'] }]
      }
    ]
    const candidate = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 1,
      source: 'structured',
      changes: touchingPreserved
    })
    await assert.rejects(
      adoptCandidate({
        taskId: task.taskId,
        sessionId: 's1',
        candidateId: candidate.candidateId
      }),
      error =>
        error instanceof VaultError &&
        error.code === 'invalid' &&
        error.message.includes('keep-1')
    )
    // 清理后通过：采用时传入查看器导出的字节。
    const clean = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 2,
      source: 'structured',
      changes: [
        {
          groupId: 'g2',
          intent: 'erase',
          ops: [{ op: 'erase', objectIds: ['old-1'] }]
        }
      ],
      summary: '删除旧对象'
    })
    for (const acceptedChangeIds of [['g2', 'g2'], ['g2', 'unknown'], []]) {
      await assert.rejects(
        adoptCandidate({
          taskId: task.taskId,
          sessionId: 's1',
          candidateId: clean.candidateId,
          acceptedChangeIds,
          bytes: V2_DXF,
          fileName: 'site-exported.dxf'
        }),
        { code: 'invalid' }
      )
    }
    const adopted = await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: clean.candidateId,
      acceptedChangeIds: ['g2'],
      bytes: V2_DXF,
      fileName: 'site-exported.dxf',
      summary: '结构化改动采用'
    })
    assert.equal(adopted.version, 2)
    const drawing = await getDrawing(task.drawingId)
    assert.equal(drawing.versions[1].structuredChangeGroups.length, 1)
    assert.equal(drawing.versions[1].summary, '结构化改动采用')
    assert.equal(drawing.versions[1].fileName, 'site-exported.dxf')
    assert.equal(adopted.deliveryPath.endsWith('2.dxf'), true)
  }))

test('restore creates a new version with the restored content and keeps later records', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const candidate = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 1,
      source: 'whole-dxf',
      fileName: 'v2.dxf',
      bytes: V2_DXF
    })
    await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: candidate.candidateId
    })
    const restored = await restoreVersion({
      drawingId: task.drawingId,
      sessionId: 's3',
      version: 1
    })
    assert.equal(restored.version, 3)
    assert.equal(restored.restoredFrom, 1)
    const drawing = await getDrawing(task.drawingId)
    assert.equal(drawing.currentVersion, 3)
    assert.equal(drawing.versions.length, 3)
    assert.equal(drawing.versions[2].restoredFrom, 1)
    assert.equal(drawing.versions[2].parentVersion, 2)
    const file = await getVersionFile(task.drawingId, 3)
    assert.equal(file.bytes.toString(), SMALL_DXF)
  }))

test('compare surfaces structured diffs only when reliable data exists', () =>
  withHome(async () => {
    const task = await createTask({
      sessionId: 's1',
      name: 'site.dxf',
      source: { attachmentId: 'a1' },
      readBytes: readBytes(SMALL_DXF)
    })
    const candidate = await addCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      round: 1,
      source: 'structured',
      changes: [
        {
          groupId: 'g1',
          intent: 'move',
          ops: [{ op: 'move', objectIds: ['e1'], dx: 10, dy: 0 }]
        }
      ]
    })
    await adoptCandidate({
      taskId: task.taskId,
      sessionId: 's1',
      candidateId: candidate.candidateId,
      bytes: V2_DXF,
      fileName: 'moved.dxf'
    })
    const comparison = await compareVersions(task.drawingId, 1, 2)
    assert.equal(comparison.from.version, 1)
    assert.equal(comparison.to.version, 2)
    assert.equal(comparison.structured.length, 1)
    assert.equal(comparison.structured[0].groupId, 'g1')
    await assert.rejects(
      compareVersions(task.drawingId, 2, 9),
      error => error instanceof VaultError && error.code === 'invalid'
    )
    const brief = await taskBrief(task.taskId, 's1')
    assert.equal(brief.type, 'cad-task-brief/v1')
    assert.equal(brief.target.baselineVersion, 1)
    assert.equal(brief.candidates.length, 1)
    await assert.rejects(
      taskBrief(task.taskId, 'stranger'),
      error => error instanceof VaultError && error.code === 'forbidden'
    )
  }))

test('whole-file adoption cannot silently discard protected geometry', () =>
  withHome(async () => {
    const sessionId = 'review'
    const task = await createTask({
      sessionId,
      name: 'a.dxf',
      source: { attachmentId: 'a' },
      readBytes: readBytes(V2_DXF)
    })
    const args = { sessionId, taskId: task.taskId }
    await addTaskRef({
      ...args,
      purpose: 'preserve',
      selection: { objectIds: ['AB'] }
    })
    const c = await addCandidate({
      ...args,
      source: 'whole-dxf',
      fileName: 'empty.dxf',
      bytes: SMALL_DXF
    })
    await assert.rejects(
      adoptCandidate({ ...args, candidateId: c.candidateId }),
      { code: 'invalid' }
    )
    assert.equal((await getDrawing(task.drawingId)).currentVersion, 1)
  }))
test('agent references and file metadata follow the immutable baseline', () =>
  withHome(async () => {
    const sessionId = 'review'
    const task = await createTask({
      sessionId,
      name: 'a.dwg',
      units: 4,
      currentLayer: 'WALL',
      source: { attachmentId: 'a' },
      readBytes: readBytes('AC102700000000')
    })
    const args = { sessionId, taskId: task.taskId }
    await addTaskRef({
      ...args,
      purpose: 'target',
      selection: { objectIds: ['AB'] }
    })
    await saveManualVersion(
      task.drawingId,
      1,
      sessionId,
      'manual',
      Buffer.from(V2_DXF)
    )
    assert.equal((await taskBrief(task.taskId, sessionId)).target.format, 'dwg')
    const before = await taskBrief(task.taskId, sessionId)
    assert.equal(before.units, 4)
    assert.equal(before.currentLayer, 'WALL')
    await rebaseTask({ ...args, baselineVersion: 2 })
    await assert.rejects(
      addTaskRef({
        ...args,
        baselineVersion: 1,
        purpose: 'target',
        selection: { objectIds: ['AB'] }
      }),
      { code: 'conflict' }
    )
    const brief = await taskBrief(task.taskId, sessionId)
    assert.equal(brief.target.format, 'dxf')
    assert.equal(brief.target.name, 'a.dxf')
    assert.deepEqual(brief.refs, [])
    assert.equal(brief.units, null)
    assert.equal(brief.currentLayer, undefined)
    await assert.rejects(
      addCandidate({
        ...args,
        source: 'structured',
        changes: [
          {
            groupId: 'bad',
            intent: 'add',
            ops: [
              {
                op: 'add',
                type: 'rectangle',
                data: { corner1: {}, corner2: { x: 1, y: 2 } }
              }
            ]
          }
        ]
      }),
      { code: 'invalid' }
    )
  }))

test('adoption uses the exported DXF name and format on a DWG baseline', () =>
  withHome(async () => {
    const sessionId = 'review'
    const task = await createTask({
      sessionId,
      name: 'floor.dwg',
      source: { attachmentId: 'original' },
      readBytes: readBytes('AC102700000000')
    })
    const args = { taskId: task.taskId, sessionId }
    const candidate = await addCandidate({
      ...args,
      source: 'structured',
      changes: [
        {
          groupId: 'g',
          intent: 'move',
          ops: [{ op: 'move', objectIds: ['AA'], dx: 2, dy: 0 }]
        }
      ]
    })
    const result = await adoptCandidate({
      ...args,
      candidateId: candidate.candidateId,
      bytes: V2_DXF
    })
    assert.equal(result.fileName, 'floor.dxf')
    const drawing = await getDrawing(task.drawingId)
    assert.deepEqual(
      drawing.versions.map(v => v.format),
      ['dwg', 'dxf']
    )
  }))

test('draft snapshot is session scoped and does not advance the drawing', () =>
  withHome(async () => {
    const original = await registerDrawing({
      sessionId: 's',
      name: 'draft.dxf',
      source: { attachmentId: 'draft' },
      readBytes: readBytes(SMALL_DXF)
    })
    const task = await createTask({
      sessionId: 's',
      drawingId: original.drawingId,
      baselineVersion: 1,
      snapshot: { id: 'a'.repeat(32), bytes: Buffer.from(V2_DXF) }
    })
    assert.equal(String(await acapTaskSnapshot(task.taskId, 's')), V2_DXF)
    await assert.rejects(acapTaskSnapshot(task.taskId, 'other'))
    assert.ok((await taskBrief(task.taskId, 's')).target.snapshotUrl)
    assert.equal((await getDrawing(original.drawingId)).currentVersion, 1)
  }))
