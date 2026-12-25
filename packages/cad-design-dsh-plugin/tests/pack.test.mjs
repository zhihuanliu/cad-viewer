import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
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
  const tgz = join(dir, 'local-cad-design-dsh-plugin-1.1.0-preview.1-universal.tgz')
  const before = await readFile(tgz)
  assert.notEqual(run().status, 0)
  assert.deepEqual(await readFile(tgz), before)
})

test('the plugin release has its own version and an explicit Host and documentation list', async () => {
  const manifest = JSON.parse(await readFile('package.json', 'utf8'))
  assert.match(manifest.pluginVersion, /^\d+\.\d+\.\d+$/)
  assert.ok(!manifest.files.includes('dist/package/host/*.js'))
  assert.ok(!manifest.files.includes('docs/*.md'))
  assert.ok(manifest.files.includes('dist/package/host/geometry.js'))
  if (process.env.ET_TEST_ARCHIVE) {
    const tar = (...args) => execFileSync('tar', args, { encoding: 'utf8' })
    const archive = process.env.ET_TEST_ARCHIVE
    const published = JSON.parse(tar('-xOf', archive, 'package/package.json'))
    assert.equal(
      published.version,
      process.env.ET_CAD_CANDIDATE_VERSION ?? manifest.pluginVersion
    )
    assert.equal(published.scripts, undefined)
    assert.equal(published.devDependencies, undefined)
    const files = tar('-tf', archive)
      .split(/\r?\n/)
      .filter(f => f.startsWith('package/') && !f.endsWith('/'))
      .map(f => f.slice(8))
    assert.ok(!files.includes('host/test-extension.js'))
    assert.ok(!files.some(f => f.startsWith('docs/ai-editing-')))
    const catalog = JSON.parse(
      tar('-xOf', archive, 'package/static/cad-data/fonts/fonts.json')
    )
    const fonts = new Set(['fonts.json'])
    for (const { file, sliced } of catalog) {
      fonts.add(file)
      if (!sliced) continue
      fonts.add(sliced.manifest)
      for (let i = 0; i < sliced.count; i++)
        fonts.add(sliced.slices.replace('{nn}', String(i).padStart(2, '0')))
    }
    const prefix = 'static/cad-data/fonts/'
    assert.deepEqual(
      files.filter(f => f.startsWith(prefix)).sort(),
      [...fonts].map(f => prefix + f).sort()
    )
  }
})

test('workspace package versions agree and production file list excludes sample drawings', async () => {
  const read = async pkg =>
    JSON.parse(
      await readFile(
        resolve(import.meta.dirname, '../..', pkg, 'package.json'),
        'utf8'
      )
    )
  const plugin = await read('cad-design-dsh-plugin')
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
