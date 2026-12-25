import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'

import { readBundledSkills } from '../dist/package/host/skills.js'

test('manifest includes only distributable skill resources', () => {
  const manifest = JSON.parse(readFileSync('package.json'))
  const files = globSync(
    manifest.files
      .filter(x => x.startsWith('dist/package/skills/'))
      .map(x => x.slice('dist/package/'.length))
  )
    .map(x => x.replaceAll('\\', '/'))
    .sort()
  const base = 'skills/dxf-subdrawing-splitter/'
  for (const file of [
    'SKILL.md',
    'requirements.txt',
    'scripts/run_dxf_split.py',
    'scripts/separate.py',
    'scripts/source_dxf.py',
    'scripts/render_dxf_preview.py'
  ])
    assert.ok(files.includes(base + file))
  assert.ok(readBundledSkills(resolve('skills')).length)
  if (process.env.ET_TEST_ARCHIVE) {
    const list = execFileSync('tar', ['-tf', process.env.ET_TEST_ARCHIVE], {
      encoding: 'utf8'
    })
      .split(/\r?\n/)
      .filter(x => x.startsWith('package/skills/') && !x.endsWith('/'))
    assert.deepEqual(
      list.sort(),
      files.map(x => 'package/' + x)
    )
  }
})

test('Flash has exact native pins and portable Python modules with licenses', () => {
  const manifest = JSON.parse(readFileSync('package.json'))
  assert.deepEqual(manifest.wanwu.runtimeRequirements, [
    { kind: 'python', name: 'numpy', version: '2.5.5' },
    { kind: 'python', name: 'pillow', version: '12.3.0' }
  ])
  for (const file of [
    'runtime/modules.zip',
    'runtime/launch.py',
    'runtime/lock.json'
  ])
    assert.ok(manifest.files.includes('dist/package/' + file))
  const zip = 'dist/package/runtime/modules.zip'
  const files = execFileSync(
    process.env.ET_CAD_BUILD_PYTHON ||
      process.env.ET_CAD_PYTHON ||
      (process.platform === 'win32' ? 'python.exe' : 'python3'),
    [
      '-I',
      '-c',
      'import sys,zipfile;print(*zipfile.ZipFile(sys.argv[1]).namelist(),sep=chr(10))',
      zip
    ],
    { encoding: 'utf8' }
  ).split(/\r?\n/)
  for (const module of ['ezdxf', 'fontTools', 'pyparsing'])
    assert.ok(files.includes(module + '/__init__.py'))
  assert.ok(files.includes('typing_extensions.py'))
  assert.equal(files.filter(file => file.endsWith('/LICENSE')).length, 4)
  assert.ok(
    files.every(file => !file || /\.py$|\/licenses\/LICENSE/.test(file))
  )
})
