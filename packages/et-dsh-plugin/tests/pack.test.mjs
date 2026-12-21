import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  glob,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'

test('archive refuses site fonts and refuses overwriting an existing version', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'et-cad-pack-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const script = join(dir, 'scripts/pack-universal.mjs')
  const root = join(dir, 'dist/package')
  const font = join(root, 'static/cad-data/fonts/ROMRUST.SHX')
  await mkdir(join(dir, 'scripts'))
  await mkdir(join(root, 'static/cad-data/fonts'), { recursive: true })
  await copyFile(
    resolve(import.meta.dirname, '../scripts/pack-universal.mjs'),
    script
  )
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ version: '1.0.0', files: ['static/cad-data/**'] })
  )
  await writeFile(font, 'private')
  const run = () =>
    spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: { ...process.env, ET_CAD_CANDIDATE_VERSION: '1.1.0-preview.1' }
    })
  const rejected = run()
  assert.notEqual(rejected.status, 0)
  assert.match(rejected.stderr, /site font/i)
  await rm(font)
  await writeFile(join(root, 'static/cad-data/fonts/fonts.json'), '[]')
  assert.equal(run().status, 0)
  const tgz = join(dir, 'local-et-dsh-plugin-1.1.0-preview.1-universal.tgz')
  const before = await readFile(tgz)
  assert.notEqual(run().status, 0)
  assert.deepEqual(await readFile(tgz), before)
})

test('workspace package versions agree and production file list excludes sample drawings', async () => {
  const read = async pkg =>
    JSON.parse(
      await readFile(
        resolve(import.meta.dirname, '../..', pkg, 'package.json'),
        'utf8'
      )
    )
  const plugin = await read('et-dsh-plugin')
  for await (const file of glob('*/package.json', {
    cwd: resolve(import.meta.dirname, '../..')
  })) {
    const entry = JSON.parse(
      await readFile(resolve(import.meta.dirname, '../..', file), 'utf8')
    )
    assert.equal(entry.version, plugin.version, entry.name)
  }
  assert.ok(!plugin.files.includes('dist/package/static/cad-data/**'))
  assert.ok(plugin.files.includes('dist/package/static/cad-data/fonts/**'))
  assert.ok(plugin.files.includes('dist/package/static/cad-data/templates/**'))
})
