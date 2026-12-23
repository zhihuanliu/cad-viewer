import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import { UnifiedRenderer as BaseRenderer } from '@mlightcad/mtext-renderer'

import { acapSiteFonts } from '../host/fonts.ts'
import { UnifiedRenderer } from '../viewer/AcTrPreviewTextRenderer.ts'

const base = resolve(import.meta.dirname, '../static/cad-data')
const path = 'cad-data/fonts/'

test('a fast open waits for the local font catalog before workers request fonts', async t => {
  const renderer = new UnifiedRenderer('main')
  t.mock.method(renderer, 'getDefaultMode', () => 'worker')
  const catalog = Promise.withResolvers()
  t.mock.method(BaseRenderer.prototype, 'setFontUrl', () => catalog.promise)
  const requests = []
  t.mock.method(BaseRenderer.prototype, 'loadFonts', async (fonts, options) => {
    requests.push(options.scope)
    return { loaded: fonts }
  })
  const configured = renderer.setFontUrl(
    'http://localhost/et-dsh/viewer/cad-data/fonts/'
  )
  const loading = renderer.loadFonts(['simsun', 'hztxt'], { scope: 'all' })
  await Promise.resolve()
  const early = requests.slice()
  catalog.resolve()
  await configured
  assert.deepEqual((await loading).loaded, ['simsun', 'hztxt'])
  assert.deepEqual(early, [])
  assert.deepEqual(
    requests,
    navigator.hardwareConcurrency === 1 ? ['all'] : ['one', 'all']
  )
})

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
