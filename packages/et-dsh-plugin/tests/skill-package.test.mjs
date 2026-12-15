import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { readBundledSkills } from '../dist/package/host/skills.js'
import { resolve } from 'node:path'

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
