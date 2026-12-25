import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'

import { writeJsonAtomically } from '../dist/package/host/storage.js'

test('atomic replacement tolerates short Windows file locks and preserves the old record on failure', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'et-storage-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'task.json')
  await writeJsonAtomically(path, { value: 1 })
  const rename = fs.rename
  const errors = ['EPERM', 'EBUSY']
  const replacement = t.mock.method(fs, 'rename', async (temp, target) => {
    const code = errors.shift()
    if (code) throw Object.assign(new Error(code), { code })
    return rename(temp, target)
  })
  syncBuiltinESMExports()
  t.after(() => {
    replacement.mock.restore()
    syncBuiltinESMExports()
  })
  t.mock.property(process, 'platform', 'win32')
  await writeJsonAtomically(path, { value: 2 })
  assert.equal(replacement.mock.callCount(), 3)
  errors.push('EIO')
  await assert.rejects(writeJsonAtomically(path, {}), { code: 'EIO' })
  assert.equal(replacement.mock.callCount(), 4)
  assert.deepEqual(JSON.parse(await fs.readFile(path, 'utf8')), { value: 2 })
  assert.deepEqual(await fs.readdir(dir), ['task.json'])
})
