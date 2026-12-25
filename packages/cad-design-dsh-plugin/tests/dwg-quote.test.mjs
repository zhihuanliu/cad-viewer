import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  AcDbDatabase,
  AcDbDatabaseConverterManager,
  AcDbFileType,
  acdbHostApplicationServices
} from '@mlightcad/data-model'
import { AcDbLibreDwgMainThreadConverter } from '@mlightcad/libredwg-converter/node'

import { AcApWorker } from '../dist/package/host/compute.js'
import { exportDxfBytes } from '../viewer/changes.ts'

function payloads(db) {
  const records = new Map()
  for (const block of db.tables.blockTable.newIterator()) {
    for (const entity of block.newIterator())
      if (entity.sabBytes?.length && !entity.acisData)
        records.set(entity.objectId, Buffer.from(entity.sabBytes))
  }
  return records
}

test('a DWG quote preserves every binary solid in model space and nested block definitions without changing the open document', async () => {
  AcDbDatabaseConverterManager.instance.register(
    AcDbFileType.DWG,
    new AcDbLibreDwgMainThreadConverter({ convertByEntityType: false })
  )
  const db = new AcDbDatabase()
  acdbHostApplicationServices().workingDatabase = db
  const fileName = 'canteen.dwg'
  const bytes = await readFile(
    new URL('../../cad-workbench-core/static/cad-data/data/' + fileName, import.meta.url)
  )
  await db.read(new Uint8Array(bytes).buffer, { fileName }, AcDbFileType.DWG)
  const originalVersion = db.version.name
  const original = payloads(db)
  assert.equal(original.size, 161)
  const records = [...db.objects.xrecord.entries()].map(([, record]) => [
    record,
    record.data
  ])
  const snapshot = exportDxfBytes(db)
  for (const [record, originalData] of records)
    assert.equal(record.data, originalData)
  assert.equal(
    Buffer.from(snapshot).includes('[object Object]'),
    false,
    'XRECORD points must be emitted as coordinate groups'
  )
  assert.equal(db.version.name, originalVersion)
  assert.deepEqual(payloads(db), original)
  const copy = new AcDbDatabase()
  acdbHostApplicationServices().workingDatabase = copy
  await copy.read(
    new Uint8Array(snapshot).buffer,
    { fileName: 'quote.dxf' },
    AcDbFileType.DXF
  )
  assert.equal(copy.version.name, 'AC1027')
  const restored = payloads(copy)
  assert.equal(restored.size, original.size)
  for (const [id, bytes] of original)
    assert.ok(bytes.equals(restored.get(id)), id)
  const worker = new AcApWorker(snapshot, [], [])
  const signal = AbortSignal.timeout(30000)
  try {
    const ctx = await worker.run('get_context', {}, signal)
    assert.equal(ctx.count, 25123)
    const found = await worker.run(
      'query',
      { bboxWcs: [470, -4260, 64515, 26256], limit: 5 },
      signal
    )
    assert.ok(found.total > 0)
    assert.equal(found.unlocatedCount, 72)
    assert.equal(found.partial, true)
    assert.equal(found.items.length, 5)
    const empty = await worker.run('query', { objectIds: ['A185E'] }, signal)
    assert.equal(empty.items[0].boundsUnavailable, true)
    await assert.rejects(
      worker.run('measure', { objectIds: ['A185E', 'A185E'] }, signal),
      /non-finite-geometry/
    )
  } finally {
    worker.close()
  }
})

test('ordinary old DXF files keep their original export version', async () => {
  const db = new AcDbDatabase()
  acdbHostApplicationServices().workingDatabase = db
  const bytes = await readFile(
    new URL(
      '../../cad-editor-demo/e2e/fixtures/minimal-line.dxf',
      import.meta.url
    )
  )
  await db.read(
    new Uint8Array(bytes).buffer,
    { fileName: 'line.dxf' },
    AcDbFileType.DXF
  )
  const version = db.version.name
  assert.ok(db.version.value < 31)
  const snapshot = Buffer.from(exportDxfBytes(db)).toString()
  assert.ok(snapshot.includes(version))
  assert.ok(!snapshot.includes('ACDSDATA'))
})
