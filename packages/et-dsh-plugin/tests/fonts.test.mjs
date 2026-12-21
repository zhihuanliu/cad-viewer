import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import { acapSiteFonts } from '../host/fonts.ts'

const base = resolve(import.meta.dirname, '../static/cad-data')
const path = 'cad-data/fonts/'

test('site fonts reject unknown routes, relative paths and same-size unverified files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'et-site-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'gost.shx'), Buffer.alloc(27844))
  const read = acapSiteFonts(base, dir)
  assert.equal(await acapSiteFonts(base, '.')(path + 'fonts.json'), undefined)
  assert.equal(await read(path + '../gost.shx'), undefined)
  assert.equal(await read(path + 'fonts.json'), undefined)
  assert.equal(await read(path + 'gost.shx'), undefined)
  assert.equal(await read(path + 'simsun.woff'), undefined)
})

if (process.env.ET_CAD_CHECK_ORIGINAL_FONTS === '1') {
  test('site fonts extend only this host and return the verified SHX and MTEXT bytes', async () => {
    const dir = process.env.ET_CAD_FONT_DIR
    assert.ok(dir)
    const read = acapSiteFonts(base, dir)
    const before = await readFile(join(base, 'fonts/fonts.json'), 'utf8')
    const names = [
      'cs_gost2304.shx',
      'gost.shx',
      'romrust.shx',
      'gost_common.ttf'
    ]
    const [catalog, ...actual] = await Promise.all(
      ['fonts.json', ...names].map(file => read(path + file))
    )
    const extra = JSON.parse(catalog).slice(JSON.parse(before).length)
    assert.deepEqual(
      extra.map(row => row.file),
      names
    )
    assert.deepEqual(extra.at(-1).name, ['GOST Common'])
    assert.deepEqual(
      extra.map(row => row.type),
      ['shx', 'shx', 'shx', 'mesh']
    )
    for (const [i, file] of names.entries())
      assert.deepEqual(actual[i], await readFile(join(dir, file)))
    assert.equal(await readFile(join(base, 'fonts/fonts.json'), 'utf8'), before)
    assert.equal(
      await acapSiteFonts(base, join(dir, 'empty'))(path + 'fonts.json'),
      undefined
    )
  })
}
