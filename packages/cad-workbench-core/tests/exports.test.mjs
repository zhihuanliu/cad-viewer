import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
test('each environment has an explicit export, without a mixed root entry', async () => {
  const { exports } = JSON.parse(await readFile(new URL('../package.json', import.meta.url)))
  for (const entry of ['editor','drawing','dsh/client','dsh/host']) {
    assert.ok(exports['./' + entry], entry)
  }
  assert.equal(exports['.'], undefined)
})
