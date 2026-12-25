import { open, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { acapMaxDrawingBytes } from './limits.js'
import {
  dataDir,
  drawingFilePath,
  invalid,
  notFound,
  readJson,
  VaultError,
  versionFilePath
} from './storage.js'

interface Drawing {
  drawingId: string
  updatedAt: string
  currentVersion: number
  versions: { version: number; fileName: string; format: string }[]
}

/** 检查读写流程必需的字段，保留历史记录中的其他字段。 */
export async function acapReadDrawing<T extends Drawing = Drawing>(
  filePath: string
): Promise<T | null> {
  const record = await readJson(filePath)
  if (!record) return null
  if (
    typeof record.drawingId !== 'string' ||
    typeof record.currentVersion !== 'number' ||
    !Array.isArray(record.versions)
  )
    throw invalid('Invalid stored drawing')
  return record as unknown as T
}

/** Resolve only adopted metadata under the active, previously authorized workspace. */
export async function acapDrawingIndex<T extends Drawing = Drawing>() {
  const dir = join(dataDir(), 'drawings')
  const entries = await readdir(dir).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const drawings: T[] = []
  for (const entry of entries.sort()) {
    if (!/^d-[0-9a-f]{20}\.json$/.test(entry)) continue
    const drawing = await acapReadDrawing<T>(join(dir, entry))
    if (drawing && drawing.drawingId + '.json' === entry) drawings.push(drawing)
  }
  return drawings.sort((a, b) =>
    (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
  )
}

async function versionRecord(drawingId: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 1)
    throw invalid('Invalid drawing version')
  const drawing = await acapReadDrawing(drawingFilePath(drawingId))
  if (
    !drawing ||
    drawing.drawingId !== drawingId ||
    version > drawing.currentVersion
  )
    return
  const record = drawing?.versions.find(item => item.version === version)
  if (record && !['dwg', 'dxf'].includes(record.format))
    throw invalid('Invalid stored version')
  return record
}

/** Stream immutable versions from the handle used for size checks. HEAD never reads CAD data. */
export async function acapVersionDownload(
  drawingId: string,
  version: number,
  head: boolean
) {
  const record = await versionRecord(drawingId, version)
  if (!record) throw notFound()
  const file = await open(
    versionFilePath(drawingId, version, record.format),
    'r'
  ).catch(error => {
    if (error.code === 'ENOENT') throw notFound()
    throw error
  })
  try {
    const info = await file.stat()
    if (!info.isFile() || !info.size) throw invalid('Empty drawing version')
    if (info.size > acapMaxDrawingBytes)
      throw new VaultError('size-limit', 'Drawing too large')
    const body = head ? null : file.readableWebStream({ autoClose: true })
    if (head) await file.close()
    return {
      body,
      size: info.size,
      format: record.format,
      fileName: record.fileName
    }
  } catch (error) {
    await file.close()
    throw error
  }
}

/** 读取不可变版本内容,供完整性校验与工作副本使用。 */
export async function acapGetVersionFile(drawingId: string, version: number) {
  const record = await versionRecord(drawingId, version)
  if (!record) return null
  try {
    const bytes = await readFile(
      versionFilePath(drawingId, version, record.format)
    )
    return { bytes, fileName: record.fileName, format: record.format }
  } catch {
    return null
  }
}
