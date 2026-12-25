/** Offline acceptance probe for a read-only plugin installation and its Python runtime. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const dir = resolve(process.argv[2])
const dev = resolve(
  'python/.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
)
if (!process.env.ET_CAD_PYTHON && existsSync(dev))
  process.env.ET_CAD_PYTHON = dev
const python =
  process.env.ET_CAD_PYTHON ||
  (process.platform === 'win32' ? 'python.exe' : 'python3')
const prepare = `import runpy,sys
root,lock=runpy.run_path(sys.argv.pop(1))['prepare']()
import ezdxf, fontTools, pyparsing, typing_extensions, numpy, PIL
assert all('modules.zip' in m.__file__ for m in (ezdxf,fontTools,pyparsing,typing_extensions))
assert ezdxf.__version__=='1.4.5'
if ${process.env.ET_CAD_CHECK_FLASH === '1' ? 'True' : 'False'}:
 assert numpy.__version__==lock['host']['numpy'] and PIL.__version__==lock['host']['pillow']
print('Runtime', sys.version.split()[0], numpy.__version__, PIL.__version__)
`
const launcher = join(dir, 'runtime/launch.py')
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
      prepare +
        `d=ezdxf.new()
m=d.modelspace()
m.add_lwpolyline([(0,0),(300,0),(300,200),(0,200)],close=True)
m.add_text('平面图',height=8).set_placement((50,60))
d.saveas(sys.argv[1])`,
      launcher,
      input
    ],
    { stdio: 'inherit' }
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
  await assert.rejects(
    acapSplitSnapshot(
      acapSplitPlan({ mode: 'analyze' }, []),
      { ...source, fingerprint: '0'.repeat(64) },
      bytes,
      AbortSignal.timeout(1000),
      async () => root
    ),
    /forbidden/
  )
  assert.equal(
    (await run({ mode: 'analyze', keyword: '__DXF_SPLIT_RESULT__' })).analysis
      .frame_count,
    1
  )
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
      prepare +
        `from PIL import Image
doc=ezdxf.readfile(sys.argv[1])
assert len(doc.modelspace())>0 and not doc.audit().errors
with Image.open(sys.argv[2]) as im:
 assert im.size==(2000,1400) and im.getextrema()==(0,255)
`,
      launcher,
      join(root, result.files[0]),
      join(root, result.previews[0])
    ])
    console.log(opts.mode, 'OK')
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
