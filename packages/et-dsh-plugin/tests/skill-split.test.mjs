import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { promisify } from 'node:util'

const python = process.env.ET_CAD_PYTHON
test(
  'DXF split, analyze and concurrent keywords',
  {
    skip: python
      ? false
      : 'Set ET_CAD_PYTHON to the interpreter with requirements.txt installed'
  },
  async t => {
    const root = mkdtempSync(join(tmpdir(), 'ET 中文 '))
    const skill = join(root, 'plugin/skills/split')
    await cp('skills/dxf-subdrawing-splitter', skill, { recursive: true })
    const input = join(root, '示例 图.dxf')
    const scripts = globSync('scripts/*.py', { cwd: skill }).map(file =>
      join(skill, file)
    )
    t.after(() => {
      for (const file of scripts) chmodSync(file, 0o644)
      rmSync(root, { recursive: true, force: true })
    })
    assert.ok(scripts.includes(join(skill, 'scripts/run_dxf_split.py')))
    for (const file of scripts) chmodSync(file, 0o444)
    const run = (...args) =>
      promisify(execFile)(python, ['-B', ...args], {
        cwd: root,
        env: { ...process.env, PYTHONUTF8: '1' }
      })
    await run(
      '-c',
      `import ezdxf,sys
doc=ezdxf.new()
m=doc.modelspace()
for x,label in [(0,'平面图'),(400,'汇总表')]:
 m.add_lwpolyline([(x,0),(x+300,0),(x+300,200),(x,200)],close=True)
 m.add_text(label,height=8).set_placement((x+50,60))
doc.saveas(sys.argv[1])`,
      input
    )
    const hashes = () =>
      [input, ...scripts].map(file =>
        createHash('sha256').update(readFileSync(file)).digest('hex')
      )
    const before = hashes()
    async function split(...args) {
      const script = join(skill, 'scripts/run_dxf_split.py')
      // Force both processes onto one clock tick, even on high-resolution clocks.
      const cli = args.includes('--keyword')
        ? [
            '-c',
            `import sys, os
from datetime import datetime
sys.path.insert(0,os.path.dirname(sys.argv.pop(1)))
import run_dxf_split as split
class Clock(datetime):
 @classmethod
 def now(cls, tz=None):
  return cls(2026,1,2,3,4,5,tzinfo=tz)
split.datetime=Clock
raise SystemExit(split.main())`,
            script
          ]
        : [script]
      const { stdout } = await run(
        ...cli,
        input,
        '--output-root',
        join(root, 'dxf_split_results'),
        ...args
      )
      const result = JSON.parse(stdout.split('__DXF_SPLIT_RESULT__')[1])
      if (result.output_directory) {
        assert.deepEqual(
          JSON.parse(
            readFileSync(join(result.output_directory, 'split_manifest.json'))
          ),
          result
        )
        assert.equal(result.preview_status, 'ok')
      }
      return result
    }
    const analysis = await split('--analyze', '--keyword', '平面图')
    assert.equal(analysis.frame_count, 2)
    assert.equal(analysis.has_frames, true)
    assert.equal(analysis.status, 'ok')
    assert.equal((await split('--bbox=-10,-10,310,210')).output_count, 1)
    const [one, two] = await Promise.all([
      split('--keyword', '汇总表'),
      split('--keyword', '平面图,汇总表', '--max-dim', '800')
    ])
    assert.notEqual(one.output_directory, two.output_directory)
    assert.equal(one.output_count, 1)
    assert.equal(two.output_count, 2)
    await assert.rejects(split('--keyword', '不存在'), /未找到/)
    assert.deepEqual(hashes(), before)
    assert.deepEqual(globSync('**/*.pyc', { cwd: skill }), [])
  }
)
