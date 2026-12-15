import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  readBundledSkills,
  registerBundledSkills
} from '../dist/package/host/skills.js'

test('strict build, isolated runtime failure, resource path and disposal', t => {
  const root = mkdtempSync(join(tmpdir(), '技能 路径 '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (name, metadata, body = '正文') => {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'SKILL.md'),
      ['---', metadata, 'description: 示例', '---', body].join('\r\n')
    )
  }
  write('good', 'name: good')
  for (const [field, body] of [
    ['name: good'],
    ['name: bad', ' '],
    ['name: bad\nunknown: true'],
    ['name: bad\nname: bad'],
    ['name: Bad']
  ]) {
    write('bad', field, body)
    assert.throws(() => readBundledSkills(root))
  }
  const errors = []
  t.mock.method(console, 'error', (...args) => errors.push(args))
  const active = new Set()
  let dispose
  const ctx = {
    effect(fn) {
      dispose = fn()
    },
    skills: {
      register(skill) {
        active.add(skill)
        return () => active.delete(skill)
      }
    }
  }
  registerBundledSkills(ctx, join(root, 'missing'))
  for (let i = 0; i < 2; i++) {
    registerBundledSkills(ctx, root)
    assert.equal(active.size, 1)
    const [skill] = active
    assert.equal(skill.source, 'bundled')
    assert.equal(skill.path, join(root, 'good', 'SKILL.md'))
    assert.deepEqual(skill.resourceBase, {
      kind: 'directory',
      path: join(root, 'good')
    })
    assert.deepEqual(skill.invocation, {
      modelInvocable: true,
      userInvocable: true
    })
    assert.equal(skill.content, '正文')
    dispose()
    assert.equal(active.size, 0)
  }
  assert.equal(errors.length, 3)
})
