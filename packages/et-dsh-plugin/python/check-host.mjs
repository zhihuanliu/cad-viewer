/** Offline acceptance probe for a read-only plugin installation and its Python runtime. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const dir = resolve(process.argv[2])
const python = process.env.ET_CAD_PYTHON
if (process.platform === 'linux' && python === '/opt/et-cad-python/bin/python')
  delete process.env.ET_CAD_PYTHON
const { acapSplitPlan, acapSplitSnapshot } = await import(
  pathToFileURL(join(dir, 'host/split.js'))
)
const root = await mkdtemp(join(tmpdir(), 'cad-check-'))
try {
  const input = join(root, 'input.dxf')
  execFileSync(
    python,
    [
      '-I',
      '-B',
      '-X',
      'utf8',
      '-c',
      `import sys,ezdxf,matplotlib
assert sys.version_info[:2]==(3,12)
assert (ezdxf.__version__,matplotlib.__version__)==('1.4.5','3.11.2')
d=ezdxf.new()
m=d.modelspace()
m.add_lwpolyline([(0,0),(300,0),(300,200),(0,200)],close=True)
m.add_text('平面图',height=8).set_placement((50,60))
d.saveas(sys.argv[1])`,
      input
    ],
    { env: { ...process.env, MPLCONFIGDIR: join(root, 'mpl') } }
  )
  const bytes = await readFile(input)
  const source = {
    taskId: 'smoke',
    drawingId: 'sample',
    baselineVersion: 1,
    fingerprint: createHash('sha256').update(bytes).digest('hex')
  }
  const quote = { quoteId: 'frame', bboxWcs: [-1, -1, 301, 201] }
  const run = opts =>
    acapSplitSnapshot(
      acapSplitPlan(opts, [quote]),
      source,
      bytes,
      AbortSignal.timeout(180000),
      async () => root
    )
  assert.equal((await run({ mode: 'analyze' })).analysis.frame_count, 1)
  for (const opts of [
    { mode: 'rectangle', quoteId: 'frame' },
    { mode: 'keyword', keyword: '平面图' }
  ]) {
    const result = await run(opts)
    assert.equal(result.output_count, 1)
    assert.equal(result.preview_status, 'ok')
    assert.equal(
      JSON.parse(await readFile(join(root, result.manifest), 'utf8'))
        .fingerprint,
      source.fingerprint
    )
    assert.equal(
      (await readFile(join(root, result.previews[0])))
        .subarray(0, 8)
        .toString('hex'),
      '89504e470d0a1a0a'
    )
    execFileSync(python, [
      '-I',
      '-B',
      '-c',
      'import sys,ezdxf;assert len(ezdxf.readfile(sys.argv[1]).modelspace())>0',
      join(root, result.files[0])
    ])
    console.log(opts.mode, 'OK')
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
