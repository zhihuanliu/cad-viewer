/** 结构化改动执行引擎的头less 单元测试（真实 data-model 数据库）。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  AcDbCircle,
  AcDbDatabase,
  AcDbLine,
  AcGeMatrix3d
} from '@mlightcad/data-model'

import {
  acapCommitProposal,
  applyChangeGroup,
  applyChanges,
  ensureLayer,
  exportDxfBytes
} from '../viewer/changes.ts'
import { entityBounds } from '../viewer/task.ts'

function makeDatabase() {
  const db = new AcDbDatabase()
  return { db, modelSpace: db.tables.blockTable.modelSpace }
}

function lineCoords(db, id) {
  const entity = db.tables.blockTable.getEntityById(id)
  assert.ok(entity, 'entity still present')
  const box = entity.geometricExtents
  assert.ok(box?.min && box?.max, 'extents available')
  return {
    minX: box.min.x,
    minY: box.min.y,
    maxX: box.max.x,
    maxY: box.max.y
  }
}

test('add ops create entities on the chosen layer', () => {
  const { db } = makeDatabase()
  const result = applyChangeGroup(db, {
    groupId: 'g1',
    intent: 'add',
    ops: [
      {
        op: 'add',
        type: 'line',
        data: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
        layer: 'OBJECT'
      },
      {
        op: 'add',
        type: 'circle',
        data: { center: { x: 5, y: 5 }, radius: 2 },
        layer: 'LIGHT'
      },
      {
        op: 'add',
        type: 'rectangle',
        data: { corner1: { x: 1, y: 1 }, corner2: { x: 4, y: 3 } }
      },
      {
        op: 'add',
        type: 'polyline',
        data: {
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 2, y: 0 }
          ],
          closed: true
        }
      },
      { op: 'add', type: 'point', data: { position: { x: 9, y: 9 } } },
      {
        op: 'add',
        type: 'text',
        data: { position: { x: 0, y: 9 }, text: 'L1' }
      }
    ]
  })
  assert.equal(result.error, undefined)
  assert.equal(result.createdIds.length, 6)
  assert.equal(db.tables.layerTable.has('LIGHT'), true)
  const light = db.tables.blockTable.getEntityById(result.createdIds[1])
  assert.equal(String(light.layer).toUpperCase(), 'LIGHT')
  for (const id of result.createdIds) {
    assert.ok(db.tables.blockTable.getEntityById(id), 'created id resolves')
  }
})

test('erase removes, move and rotate transform, setLayer reassigns', () => {
  const { db, modelSpace } = makeDatabase()
  const line = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 })
  modelSpace.appendEntity(line)
  const id = line.objectId

  applyChangeGroup(db, {
    groupId: 'm',
    intent: 'move',
    ops: [{ op: 'move', objectIds: [id], dx: 5, dy: 2 }]
  })
  let box = lineCoords(db, id)
  assert.equal(box.minX, 5)
  assert.equal(box.minY, 2)

  applyChangeGroup(db, {
    groupId: 'r',
    intent: 'rotate',
    ops: [
      { op: 'rotate', objectIds: [id], center: { x: 5, y: 2 }, angleDeg: 90 }
    ]
  })
  box = lineCoords(db, id)
  // 绕 (5,2) 旋转 90°：横线变竖线，跨度保持不变。
  assert.ok(Math.abs(box.maxX - box.minX) < 1e-9)
  assert.ok(Math.abs(box.maxY - box.minY - 10) < 1e-9)

  ensureLayer(db, 'LIGHT')
  applyChangeGroup(db, {
    groupId: 'l',
    intent: 'layer',
    ops: [{ op: 'setLayer', objectIds: [id], layer: 'LIGHT' }]
  })
  assert.equal(
    db.tables.blockTable.getEntityById(id).layer.toUpperCase(),
    'LIGHT'
  )

  applyChangeGroup(db, {
    groupId: 'e',
    intent: 'erase',
    ops: [{ op: 'erase', objectIds: [id] }]
  })
  const after = db.tables.blockTable.getEntityById(id)
  assert.ok(after === undefined || after.isErased === true, 'entity erased')
})

test('accepted-group filtering applies only chosen groups', () => {
  const { db, modelSpace } = makeDatabase()
  const line = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 })
  modelSpace.appendEntity(line)
  const id = line.objectId
  const changes = [
    {
      groupId: 'skip',
      intent: 'move',
      ops: [{ op: 'move', objectIds: [id], dx: 100, dy: 0 }]
    },
    {
      groupId: 'keep',
      intent: 'move',
      ops: [{ op: 'move', objectIds: [id], dx: 7, dy: 0 }]
    }
  ]
  const applied = applyChanges(db, changes, ['keep'])
  assert.deepEqual(applied.applied, ['keep'])
  const box = lineCoords(db, id)
  assert.equal(box.minX, 7)
  assert.equal(box.maxX, 17)
})

test('accepted groups keep their original execution order', () => {
  const { db } = makeDatabase()
  const changes = ['first', 'second'].map(groupId => ({ groupId, ops: [] }))
  assert.deepEqual(applyChanges(db, changes, ['second', 'first']).applied, [
    'first',
    'second'
  ])
})

test('entity bounds merge both formats and ignore invalid coordinates', () => {
  const extents = {
    first: { min: { x: 0, y: 0 }, max: { x: 2, y: 2 } },
    second: { minPoint: { x: 1, y: 1 }, maxPoint: { x: 5, y: 3 } },
    invalid: { min: { x: 0, y: NaN }, max: { x: 20, y: 20 } }
  }
  assert.deepEqual(
    entityBounds(Object.keys(extents), {
      getEntityById: id => ({ geometricExtents: extents[id] })
    }),
    { min: { x: 0, y: 0 }, max: { x: 5, y: 3 } }
  )
})

test('a failing group reports an error and does not stop later independent groups', () => {
  const { db, modelSpace } = makeDatabase()
  const line = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })
  modelSpace.appendEntity(line)
  const id = line.objectId
  const broken = applyChangeGroup(db, {
    groupId: 'boom',
    intent: 'move',
    ops: [{ op: 'move', objectIds: [id], dx: NaN, dy: 0 }]
  })
  assert.ok(broken.error)
  const ok = applyChangeGroup(db, {
    groupId: 'fine',
    intent: 'move',
    ops: [{ op: 'move', objectIds: [id], dx: 3, dy: 0 }]
  })
  assert.equal(ok.error, undefined)
  assert.equal(lineCoords(db, id).minX, 3)
})

test('export produces readable DXF text', () => {
  const { db, modelSpace } = makeDatabase()
  const circle = new AcDbCircle({ x: 5, y: 5, z: 0 }, 3)
  modelSpace.appendEntity(circle)
  const bytes = exportDxfBytes(db)
  const text = new TextDecoder().decode(bytes)
  assert.ok(text.includes('SECTION'))
  assert.ok(text.includes('CIRCLE'))
  assert.ok(bytes.byteLength > 0)
})

test('transform matrix helpers compose like the agent executor', () => {
  const matrix = new AcGeMatrix3d()
    .makeTranslation(10, 20, 0)
    .multiply(new AcGeMatrix3d().makeRotationZ(0))
  assert.ok(matrix instanceof AcGeMatrix3d)
})

test('a failed replacement restores the original geometry', () => {
  const { db, modelSpace } = makeDatabase()
  const line = new AcDbLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })
  modelSpace.appendEntity(line)
  const result = applyChangeGroup(db, {
    groupId: 'replace',
    ops: [
      { op: 'erase', objectIds: [line.objectId] },
      { op: 'add', type: 'circle', data: {} }
    ]
  })
  assert.ok(result.error)
  assert.equal(lineCoords(db, line.objectId).minX, 0)
})

test('protected layers reject source and destination edits atomically', () => {
  for (const flag of ['isLocked', 'isOff', 'isFrozen']) {
    const { db, modelSpace } = makeDatabase()
    ensureLayer(db, 'protected')
    const line = new AcDbLine({ x: 1, y: 2 }, { x: 3, y: 4 })
    line.layer = 'protected'
    modelSpace.appendEntity(line)
    db.tables.layerTable.getAt('protected')[flag] = true
    for (const op of [
      { op: 'move', objectIds: [line.objectId], dx: 1, dy: 1 },
      { op: 'erase', objectIds: [line.objectId] },
      {
        op: 'add',
        type: 'point',
        layer: 'protected',
        data: { position: { x: 1, y: 1 } }
      }
    ]) {
      const result = applyChangeGroup(db, {
        groupId: 'x',
        intent: 'edit',
        ops: [op]
      })
      assert.ok(result.error, flag + ' ' + op.op)
    }
    assert.equal(lineCoords(db, line.objectId).minX, 1)
  }
})
test('malformed geometry never creates fallback entities at the origin', () => {
  const { db, modelSpace } = makeDatabase()
  for (const [type, data] of [
    ['rectangle', { corner1: {}, corner2: { x: 1, y: 2 } }],
    ['polyline', { points: [{}, { x: 1, y: 1 }] }],
    ['circle', { center: { x: 1, y: 2 }, radius: -1 }],
    ['point', { position: { x: NaN, y: 3 } }],
    ['line', { start: { x: 2, y: 3 }, end: { x: 2, y: 3 } }]
  ]) {
    assert.ok(
      applyChangeGroup(db, {
        groupId: 'bad',
        intent: 'add',
        ops: [{ op: 'add', type, data }]
      }).error,
      type
    )
  }
  assert.equal([...modelSpace.newIterator()].length, 0)
})
test('one AI proposal is atomic and consumes one undo record', () => {
  const { db } = makeDatabase()
  const tx = db.transactionManager
  const add = {
    groupId: 'a',
    ops: [{ op: 'add', type: 'point', data: { position: { x: 1, y: 2 } } }]
  }
  const bad = { groupId: 'b', ops: [{ op: 'erase', objectIds: ['missing'] }] }
  assert.throws(() => acapCommitProposal(db, [add, bad], 'AI'))
  assert.equal([...db.tables.blockTable.modelSpace.newIterator()].length, 0)
  assert.equal(tx.canUndo(), false)
  const ids = acapCommitProposal(db, [add, { ...add, groupId: 'b' }], 'AI')
  assert.equal(ids.length, 2)
  const present = () =>
    ids.map(id => !!db.tables.blockTable.modelSpace.getIdAt(id))
  assert.deepEqual(present(), [true, true])
  assert.equal(tx.undo(), true)
  assert.deepEqual(present(), [false, false])
  assert.equal(tx.canUndo(), false)
  assert.equal(tx.redo(), true)
  assert.deepEqual(present(), [true, true])
})
