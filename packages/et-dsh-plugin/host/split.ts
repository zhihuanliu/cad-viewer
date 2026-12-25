import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdtemp,
  realpath,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'

import { AcApWorker } from './compute.js'
import type { AcApQuote } from './quotes.js'
import { acapRunPythonSkill } from './skill-runtime.js'
import { forbidden } from './storage.js'

/** Only a submitted rectangle can specify a local extraction. */
export function acapSplitPlan(
  args: Record<string, unknown>,
  quotes: AcApQuote[]
) {
  const { mode, quoteId, keyword, maxDim } = args
  if (mode === 'rectangle') {
    const matches = quotes.filter(q => q.quoteId === quoteId)
    const box = matches[0]?.bboxWcs
    if (
      !box ||
      matches.length !== 1 ||
      keyword !== undefined ||
      maxDim !== undefined
    )
      throw Error('Choose one submitted rectangle quoteId.')
    return {
      mode,
      quoteId: matches[0].quoteId,
      box,
      flags: ['--bbox=' + box.join(',')]
    }
  }
  if ((mode !== 'analyze' && mode !== 'keyword') || quoteId !== undefined)
    throw Error('Invalid split mode')
  if (
    keyword !== undefined &&
    (typeof keyword !== 'string' ||
      !keyword.trim() ||
      keyword.length > 256 ||
      /[\0\r\n]/.test(keyword))
  )
    throw Error('Invalid keyword')
  if (mode === 'keyword' && !keyword) throw Error('Keyword required')
  if (
    maxDim !== undefined &&
    (mode !== 'keyword' ||
      typeof maxDim !== 'number' ||
      !Number.isFinite(maxDim) ||
      maxDim <= 0)
  )
    throw Error('Invalid maximum frame size')
  return {
    mode,
    flags: [
      ...(mode === 'analyze' ? ['--analyze'] : []),
      ...(keyword ? ['--keyword=' + keyword] : []),
      ...(maxDim ? ['--max-dim=' + maxDim] : [])
    ]
  }
}

interface SplitResult {
  output_files?: string[]
  output_count?: number
  visual_validation_samples?: { png: string }[]
  preview_status?: string
  result?: { entity_count?: number; boundary?: unknown }
}

/** Run the shipped skill on immutable bytes and publish verified files only after rechecking access. */
export async function acapSplitSnapshot(
  plan: ReturnType<typeof acapSplitPlan>,
  source: {
    taskId: string
    drawingId: string
    baselineVersion: number
    fingerprint: string
  },
  bytes: Buffer,
  signal: AbortSignal,
  check: () => Promise<string>,
  activeWorker?: AcApWorker
) {
  signal.throwIfAborted()
  if (createHash('sha256').update(bytes).digest('hex') !== source.fingerprint)
    throw forbidden()
  const temp = await mkdtemp(join(tmpdir(), 'et-cad-'))
  try {
    signal.throwIfAborted()
    const input = join(temp, 'snapshot.dxf')
    await writeFile(input, bytes, { flag: 'wx', mode: 0o600 })
    // ezdxf cannot compute ACIS extents. Use only the verified snapshot's
    // coordinates, never file paths or geometry supplied by the model.
    let boundsFile: string | undefined
    if (bytes.includes('ACDSDATA')) {
      const worker = activeWorker ?? new AcApWorker(bytes, [], [])
      try {
        const { bounds } = await worker.run('split_bounds', {}, signal)
        boundsFile = join(temp, 'bounds.json')
        await writeFile(boundsFile, JSON.stringify(bounds), {
          flag: 'wx',
          mode: 0o600
        })
      } finally {
        if (!activeWorker) worker.close()
      }
    }
    const stdout = await acapRunPythonSkill(
      'dxf-subdrawing-splitter',
      [input, '--output-root', temp, ...plan.flags],
      temp,
      signal,
      boundsFile
    )
    const match = /^__DXF_SPLIT_RESULT__\r?$/m.exec(stdout)
    if (!match) throw Error('Missing split manifest')
    const result: SplitResult = JSON.parse(
      stdout.slice(match.index + match[0].length)
    )
    const root = await check()
    signal.throwIfAborted()
    if (plan.mode === 'analyze') return { ...source, analysis: result }
    const files = result.output_files
    const previews =
      result.visual_validation_samples?.map(sample => sample.png) ?? []
    if (
      !Array.isArray(files) ||
      files.length !== result.output_count ||
      files.length > 128 ||
      previews.length > 3
    )
      throw Error('Invalid split output or file count exceeded')
    if (!files.length || result.result?.entity_count === 0)
      return { ...source, output_count: 0 }
    const base = await realpath(temp)
    let size = 0
    const checked = await Promise.all(
      [...files, ...previews].map(async (path, i) => {
        const file = await realpath(path)
        const rel = relative(base, file)
        const info = await lstat(file)
        if (
          isAbsolute(rel) ||
          rel.split(sep)[0] === '..' ||
          !info.isFile() ||
          !info.size ||
          extname(file) !== (i < files.length ? '.dxf' : '.png') ||
          (size += info.size) > 256 * 1024 * 1024
        )
          throw Error('Invalid split artifact or size exceeded')
        return file
      })
    )
    const dest = await mkdtemp(join(root, 'cad-split-'))
    try {
      const names = checked.map(file => basename(file))
      for (const file of checked) {
        signal.throwIfAborted()
        await copyFile(
          file,
          join(dest, basename(file)),
          constants.COPYFILE_EXCL
        )
      }
      if ((await check()) !== root) throw forbidden()
      signal.throwIfAborted()
      const manifest = {
        ...source,
        mode: plan.mode,
        quoteId: plan.quoteId,
        bbox: plan.box,
        output_count: files.length,
        files: names.slice(0, files.length),
        previews: names.slice(files.length),
        preview_status: result.preview_status,
        boundary: result.result?.boundary,
        entity_count: result.result?.entity_count
      }
      await writeFile(
        join(dest, 'split_manifest.json'),
        JSON.stringify(manifest, null, 2),
        { flag: 'wx', mode: 0o600 }
      )
      const output = (file: string) => basename(dest) + '/' + file
      return {
        ...manifest,
        files: manifest.files.map(output),
        previews: manifest.previews.map(output),
        manifest: output('split_manifest.json')
      }
    } catch (error) {
      await rm(dest, { recursive: true, force: true })
      throw error
    }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
