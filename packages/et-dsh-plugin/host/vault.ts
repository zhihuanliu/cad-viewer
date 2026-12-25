/**
 * 工作区图纸、不可变版本与聊天改图任务存储。
 *
 * 数据全部落在 $DSH_HOME/et-cad 下(DSH_HOME 未设置时退回 ~/.dsh),布局:
 *   drawings/<drawingId>.json            图纸登记与版本历史(一个文件原子读写)
 *   files/<drawingId>/<version>.<ext>    已采用版本的不可变内容
 *   files/<drawingId>/candidate-<id>.<ext> 整图候选的不可变内容(不占版本号)
 *   tasks/<taskId>.json                  聊天改图任务(要求、底稿、引用、轮次候选)
 *
 * 关键不变式:
 * - 版本号从 1 开始递增;候选和失败交付不推进当前指针。
 * - 同一物理图纸首次登记时保存原始内容为 V1,之后重复登记复用既有登记。
 * - 采用是条件更新:候选的 baseVersion 必须等于图纸当前版本,否则返回冲突,
 *   由调用方决定基于新版本重做;同一候选重复提交返回已生成的版本(幂等)。
 * - 采用时先持久化并校验成果文件,再一次性登记版本并推进当前指针。
 * - 任务记录按来源会话可见;已采用版本属于工作区(绘图层面),恢复与查看不受任务会话限制。
 */
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

import { type ChangeGroup, validateChangeGroups } from './change-schema.js'
import { acapValidDrawingName } from './drawing-name.js'
import { acapMaxDrawingBytes, acapMaxSnapshotBytes } from './limits.js'
import {
  candidateFilePath,
  conflict,
  dataDir,
  drawingFilePath,
  forbidden,
  homeDir,
  invalid,
  notFound,
  readJson,
  sha256Hex,
  taskFilePath,
  VaultError,
  versionFileDir,
  versionFilePath,
  withMutationLock,
  writeBytesAtomically,
  writeJsonAtomically
} from './storage.js'

export { inWorkspace, VaultError, type VaultErrorCode } from './storage.js'
export { type ChangeGroup, validateChangeGroups } from './change-schema.js'
const DRAWING_PREFIX = 'd-'
const TASK_PREFIX = 't-'
const CANDIDATE_PREFIX = 'c-'
const FORMATS = new Set(['dwg', 'dxf'])
const PURPOSES = new Set(['target', 'reference', 'preserve'])
const SOURCES = new Set(['structured', 'whole-dxf', 'suggestion'])

function normalizePath(path: string) {
  let normalized = path.replaceAll('\\', '/')
  while (normalized.endsWith('/')) normalized = normalized.slice(0, -1)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/** 图纸身份:同名上传(不同附件 ID)天然是不同图纸,路径身份跨会话稳定。 */
export function drawingIdentity(source?: {
  attachmentId?: string
  workspaceId?: string
  path?: string
}): string | null {
  if (source?.attachmentId) return `attachment:${source.attachmentId}`
  if (source?.workspaceId) return `workspace:${source.workspaceId}`
  if (source?.path) return `path:${normalizePath(source.path)}`
  return null
}

export function drawingIdOf(identity: string) {
  return `${DRAWING_PREFIX}${sha256Hex(identity).slice(0, 20)}`
}

function shortId(prefix: string) {
  return `${prefix}${randomUUID().replaceAll('-', '').slice(0, 12)}`
}

function formatOf(name = '') {
  const format = extname(name).toLowerCase().replace('.', '')
  return FORMATS.has(format) ? format : null
}

/** 可读性轻校验:只挡明显坏文件;深度校验由查看器重新打开完成。 */
export function validateDrawingBytes(
  fileName: string,
  bytes: Buffer | Uint8Array
) {
  const format = formatOf(fileName)
  if (!format)
    return {
      ok: false as const,
      error: `unsupported drawing format: ${fileName}`
    }
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (!buffer.length) return { ok: false as const, error: 'empty drawing file' }
  if (buffer.length > acapMaxDrawingBytes)
    return { ok: false as const, error: 'drawing file too large' }
  if (format === 'dxf') {
    const head = buffer.subarray(0, 8192).toString('utf8')
    if (!/SECTION|ENTITIES/.test(head))
      return { ok: false as const, error: 'dxf content is not readable' }
  } else if (
    buffer.length < 12 ||
    !buffer.subarray(0, 6).toString('latin1').startsWith('AC1')
  ) {
    return { ok: false as const, error: 'dwg content is not readable' }
  }
  return { ok: true as const }
}

interface DrawingVersion {
  manualRequestId?: string
  version: number
  fileName: string
  format: string
  parentVersion: number | null
  restoredFrom: number | null
  adoptedBy: { sessionId: string }
  sourceTaskId: string | null
  candidateId: string | null
  adoptedAt: string
  summary: string
  structuredChangeGroups: ChangeGroup[] | null
}

interface Drawing {
  drawingId: string
  identity: string
  name: string
  format: string | null
  createdAt: string
  updatedAt: string
  currentVersion: number
  versions: DrawingVersion[]
}

/** 引用选区:包围盒 / 单点 / 图元 ID 三选一。 */
export interface TaskRefSelection {
  hit?: { objectId: string }
  objectIds?: string[]
  bboxWcs?: number[]
  pointWcs?: number[]
}

interface TaskRef {
  refId: string
  purpose: string
  selection: TaskRefSelection
  sourceAttachmentId: string | null
  label: string
  addedAt: string
}

/** Fixed by the host when the user submits the turn, never supplied by a tool. */
export interface AcApEditScope {
  wholeDrawing: boolean
  quotes: TaskRefSelection[]
  targets: TaskRefSelection[]
}

interface TaskCandidate {
  scope?: AcApEditScope
  turn?: number
  validation?: Record<string, unknown>
  receipt?: { id: string; revision: string; groups: string[]; hash?: string }
  claim?: { digest: string; expires: number; groups: string[] }
  candidateId: string
  round: number
  source: string
  baseVersion: number
  status: string
  changes: ChangeGroup[] | null
  fileName: string
  fileRef: string | null
  summary: string
  extensionId: string | null
  adoptedVersion: number | null
  notes: string
  generatedBy?: string
}

interface TaskRound {
  round: number
  candidates: TaskCandidate[]
}

interface DrawingContext {
  editScope?: 'quote' | 'whole' | 'selection'
  readOnly?: boolean
  draftRevision?: string
  snapshotHash?: string
  units?: number
  currentLayer?: string
}
import { AcApWorker } from './compute.js'
import type { AcApDrawingReview } from './review.js'
interface Task extends DrawingContext {
  review?: AcApDrawingReview
  snapshotId?: string
  taskId: string
  sessionId: string
  drawingId: string
  name: string
  requirement: string
  baselineVersion: number
  refs: TaskRef[]
  lockedObjectIds: string[]
  currentRound: number
  rounds: TaskRound[]
  adopted: { candidateId: string; version: number; adoptedAt: string } | null
  createdAt: string
  updatedAt: string
}

/** 检查读写流程必需的字段，保留历史记录中的其他字段。 */
async function readDrawing(filePath: string): Promise<Drawing | null> {
  const record = await readJson(filePath)
  if (!record) return null
  if (
    typeof record.drawingId !== 'string' ||
    typeof record.currentVersion !== 'number' ||
    !Array.isArray(record.versions)
  )
    throw invalid('Invalid stored drawing')
  return record as unknown as Drawing
}

/** 在读取时拦截缺少任务归属或轮次的记录。 */
async function readTask(filePath: string): Promise<Task | null> {
  const record = await readJson(filePath)
  if (!record) return null
  if (
    typeof record.taskId !== 'string' ||
    typeof record.sessionId !== 'string' ||
    typeof record.drawingId !== 'string' ||
    !Array.isArray(record.rounds)
  )
    throw invalid('Invalid stored task')
  return record as unknown as Task
}

/** 把字节内容统一成 Buffer(字符串按文本内容解释,不做路径读取)。 */
function asBuffer(value: Buffer | Uint8Array | string | ArrayBuffer) {
  if (Buffer.isBuffer(value)) return value
  return Buffer.from(value as Uint8Array)
}

export function publicDrawing(drawing: Drawing) {
  return {
    drawingId: drawing.drawingId,
    name: drawing.name,
    format: drawing.format,
    currentVersion: drawing.currentVersion,
    createdAt: drawing.createdAt,
    updatedAt: drawing.updatedAt,
    history: drawing.versions
      .slice()
      .reverse()
      .map(
        ({
          version,
          fileName,
          parentVersion,
          restoredFrom,
          adoptedBy,
          adoptedAt,
          manualRequestId,
          sourceTaskId,
          summary,
          structuredChangeGroups
        }) => ({
          version,
          fileName,
          parentVersion,
          restoredFrom,
          adoptedBy,
          adoptedAt,
          origin: restoredFrom
            ? 'restore'
            : manualRequestId
              ? 'manual'
              : sourceTaskId
                ? 'ai'
                : 'upload',
          sourceTaskId,
          summary,
          hasStructuredDiff: Array.isArray(structuredChangeGroups)
        })
      )
  }
}

/**
 * 首次进入工作区时复制旧版本库。只导入所有历史版本均可归属该工作区的图纸。
 * 文件先就位,元数据后提交;重试不会覆盖已登记的版本或任务。
 */
export async function importLegacyWorkspace(
  workspaceId: string,
  resolveWorkspace: (sessionId: string) => Promise<string | null>
) {
  const dir = dataDir()
  const legacy = join(homeDir(), 'et-cad')
  if (dir === legacy) throw invalid('Workspace required')
  const marker = join(dir, 'legacy-import.json')
  if (await readJson(marker)) return
  await withMutationLock(dir, async () => {
    if (await readJson(marker)) return
    async function entries(folder: string): Promise<string[]> {
      try {
        return await readdirSorted(join(legacy, folder))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    }
    const members = new Map<string, Promise<boolean>>()
    function owns(sessionId: string): Promise<boolean> {
      if (!sessionId) return Promise.resolve(false)
      if (!members.has(sessionId))
        members.set(
          sessionId,
          resolveWorkspace(sessionId).then(id => id === workspaceId)
        )
      return members.get(sessionId)!
    }
    for (const name of await entries('drawings')) {
      const drawing = await readDrawing(join(legacy, 'drawings', name))
      if (
        !drawing?.versions?.length ||
        !(
          await Promise.all(
            drawing.versions.map(v => owns(v.adoptedBy?.sessionId ?? ''))
          )
        ).every(Boolean)
      )
        continue
      const id = drawing.drawingId
      if (await getDrawing(id)) continue
      await mkdir(versionFileDir(id), { recursive: true })
      for (const v of drawing.versions) {
        if (!FORMATS.has(v.format) || !Number.isSafeInteger(v.version))
          throw invalid('Invalid legacy version')
        await copyFile(
          join(legacy, 'files', id, `${v.version}.${v.format}`),
          versionFilePath(id, v.version, v.format)
        )
      }
      await writeJsonAtomically(drawingFilePath(id), drawing)
    }
    for (const name of await entries('tasks')) {
      const task = await readTask(join(legacy, 'tasks', name))
      if (
        !task ||
        !(await owns(task.sessionId)) ||
        !(await getDrawing(task.drawingId)) ||
        (await readTask(taskFilePath(task.taskId)))
      )
        continue
      for (const round of task.rounds) {
        for (const candidate of round.candidates) {
          if (!candidate.fileRef) continue
          const format = formatOf(candidate.fileRef)
          if (!format || !/^c-[a-f0-9]{12}$/.test(candidate.candidateId))
            throw invalid('Invalid legacy candidate')
          const target = candidateFilePath(
            task.drawingId,
            candidate.candidateId,
            format
          )
          await copyFile(
            join(
              legacy,
              'files',
              task.drawingId,
              `candidate-${candidate.candidateId}.${format}`
            ),
            target
          )
          candidate.fileRef = target
        }
      }
      await writeJsonAtomically(taskFilePath(task.taskId), task)
    }
    await writeJsonAtomically(marker, { completed: true })
  })
}

export interface RegisterDrawingInput {
  /** 另存副本的首版同样来自手工编辑。 */
  manualRequestId?: string
  sessionId: string
  name: string
  source?: { attachmentId?: string; workspaceId?: string; path?: string }
  readBytes?: () => Promise<Buffer | Uint8Array | string | ArrayBuffer>
}

/** registerDrawing 的返回值(重复登记时 version 为 null)。 */
export interface RegisteredDrawing {
  drawingId: string
  name: string
  format: string | null
  version: number | null
  registered: boolean
  currentVersion: number
}

function workspaceAlias(path: string) {
  return join(
    dataDir(),
    'workspace-paths',
    sha256Hex(normalizePath(path)) + '.json'
  )
}

/** Resolve aliases without creating a version when another tab only previews the file. */
export async function acapSourceDrawingId(
  source: RegisterDrawingInput['source']
) {
  let identity = drawingIdentity(source)
  if (source?.path && !source.attachmentId) {
    const alias = await readJson(workspaceAlias(source.path))
    if (typeof alias?.attachmentId === 'string')
      identity = drawingIdentity({ attachmentId: alias.attachmentId })
  }
  if (!identity) throw invalid('drawing source identity required')
  return { drawingId: drawingIdOf(identity), identity }
}

/**
 * 登记图纸。首次出现时把当前内容固化为 V1;重复登记返回既有登记,
 * 不覆盖已固化的历史版本。
 */
export async function registerDrawing({
  manualRequestId,
  sessionId,
  name,
  source,
  readBytes
}: RegisterDrawingInput): Promise<RegisteredDrawing> {
  const { drawingId, identity } = await acapSourceDrawingId(source)
  return withMutationLock(`drawing:${drawingId}`, async () => {
    const existing = await getDrawing(drawingId)
    if (existing) {
      return {
        drawingId,
        name: existing.name,
        format: existing.format,
        version: null,
        registered: false,
        currentVersion: existing.currentVersion
      }
    }
    if (typeof readBytes !== 'function') {
      throw invalid('registering a new drawing requires readBytes')
    }
    const bytes = asBuffer(await readBytes())
    // 之前已由 validateDrawingBytes 抛出 unsupported format,这里必非 null。
    const format = formatOf(name)!
    const validated = validateDrawingBytes(name, bytes)
    if (!validated.ok) throw invalid(validated.error)
    const now = new Date().toISOString()
    const drawing: Drawing = {
      drawingId,
      identity,
      name,
      format,
      createdAt: now,
      updatedAt: now,
      currentVersion: 1,
      versions: [
        {
          version: 1,
          fileName: name,
          format,
          parentVersion: null,
          restoredFrom: null,
          adoptedBy: { sessionId },
          sourceTaskId: null,
          candidateId: null,
          adoptedAt: now,
          manualRequestId,
          summary: manualRequestId ? '手工修改' : '初始底稿(V1 登记)',
          structuredChangeGroups: null
        }
      ]
    }
    await writeBytesAtomically(versionFilePath(drawingId, 1, format), bytes)
    await writeJsonAtomically(drawingFilePath(drawingId), drawing)
    return {
      drawingId,
      name,
      format,
      version: 1,
      registered: true,
      currentVersion: 1
    }
  })
}

/** 手工编辑从指定底稿提交，重试复用同一版本，过期底稿保留给另存入口。 */
export function saveManualVersion(
  drawingId: string,
  baseVersion: number,
  sessionId: string,
  requestId: string,
  bytes: Buffer,
  summary = ''
) {
  return withMutationLock(`drawing:${drawingId}`, async () => {
    const drawing = await getDrawing(drawingId)
    if (!drawing) throw notFound()
    const existing = drawing.versions.find(
      v =>
        v.manualRequestId === requestId && v.adoptedBy.sessionId === sessionId
    )
    if (existing) {
      const saved = await getVersionFile(drawingId, existing.version)
      if (existing.parentVersion !== baseVersion || !saved?.bytes.equals(bytes))
        throw conflict()
      return { drawingId, version: existing.version, name: existing.fileName }
    }
    if (drawing.currentVersion !== baseVersion)
      throw conflict({ currentVersion: drawing.currentVersion })
    const name = drawing.name.replace(/\.(dwg|dxf)$/i, '.dxf')
    const validated = validateDrawingBytes(name, bytes)
    if (!validated.ok) throw invalid(validated.error)
    const version = baseVersion + 1
    const now = new Date().toISOString()
    await writeBytesAtomically(
      versionFilePath(drawingId, version, 'dxf'),
      bytes
    )
    drawing.versions.push({
      version,
      parentVersion: baseVersion,
      fileName: name,
      format: 'dxf',
      adoptedAt: now,
      adoptedBy: { sessionId },
      manualRequestId: requestId,
      sourceTaskId: null,
      candidateId: null,
      restoredFrom: null,
      structuredChangeGroups: null,
      summary: summary.trim().slice(0, 500) || '手工修改'
    })
    drawing.currentVersion = version
    drawing.updatedAt = now
    await writeJsonAtomically(drawingFilePath(drawingId), drawing)
    return { drawingId, version, name }
  })
}

/** Check the durable copy receipt before applying the live draft precondition. */
export async function acapHasCopyReceipt(session: string, request: string) {
  const key = sha256Hex(JSON.stringify([session, request]))
  return !!(await readJson(join(dataDir(), 'workspace-files', key + '.json')))
}

// Moving a file does not remove its attachment alias or its version history.
async function workspaceNames(directory: string) {
  const entries = await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const names = new Set(entries.map(name => name.toLowerCase()))
  return async (name: string) => {
    if (names.has(name.toLowerCase())) return false
    const { identity, drawingId } = await acapSourceDrawingId({
      path: join(directory, name)
    })
    if (identity.startsWith('attachment:')) return false
    try {
      await stat(drawingFilePath(drawingId))
      return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
      throw error
    }
  }
}

/** Check both visible files and paths already bound to a drawing. */
export async function acapWorkspaceNameAvailable(root: string, name: string) {
  if (!acapValidDrawingName(name)) return false
  const available = await workspaceNames(join(await realpath(root), 'drawings'))
  return available(name)
}

/** 先写完整临时文件再独占发布；同一上传或另存请求重试时只补登记。 */
export async function publishWorkspaceDrawing(options: {
  sourceDrawing?: string
  baseVersion?: number
  root: string
  name: string
  bytes: Buffer
  sessionId: string
  requestId: string
  attachmentId?: string
}) {
  const { root, name, bytes, sessionId, requestId, attachmentId } = options
  if (
    basename(name) !== name ||
    !acapValidDrawingName(name) ||
    (!attachmentId && extname(name).toLowerCase() !== '.dxf')
  )
    throw invalid('Invalid filename')
  const validation = validateDrawingBytes(name, bytes)
  if (!validation.ok) throw invalid(validation.error)
  const directory = join(await realpath(root), 'drawings')
  await mkdir(directory, { recursive: true })
  if (normalizePath(await realpath(directory)) !== normalizePath(directory))
    throw forbidden()
  const operation = sha256Hex(
    JSON.stringify(
      attachmentId ? ['upload', attachmentId] : [sessionId, requestId]
    )
  )
  const receipt = join(dataDir(), 'workspace-files', operation + '.json')
  return withMutationLock(receipt, async () => {
    let published = await readJson(receipt)
    if (!published) {
      const temp = join(directory, '.' + randomUUID() + '.tmp')
      await writeFile(temp, bytes, { flag: 'wx' })
      try {
        const available = await workspaceNames(directory)
        const extension = extname(name)
        for (let suffix = 1; ; suffix++) {
          const candidate =
            suffix === 1
              ? name
              : name.slice(0, -extension.length) + '-' + suffix + extension
          if (!(await available(candidate))) {
            if (attachmentId) continue
            throw new VaultError('conflict', 'Filename already exists')
          }
          try {
            await copyFile(
              temp,
              join(directory, candidate),
              constants.COPYFILE_EXCL
            )
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
            if (attachmentId) continue
            throw new VaultError('conflict', 'Filename already exists')
          }
          published = attachmentId
            ? { name: candidate }
            : {
                name: candidate,
                source: options.sourceDrawing,
                base: options.baseVersion,
                hash: sha256Hex(bytes)
              }
          await writeJsonAtomically(receipt, published)
          break
        }
      } finally {
        await rm(temp, { force: true })
      }
    }
    if (
      typeof published.name !== 'string' ||
      basename(published.name) !== published.name
    )
      throw invalid('Invalid file receipt')
    if (
      !attachmentId &&
      (published.name !== name ||
        published.source !== options.sourceDrawing ||
        published.base !== options.baseVersion ||
        published.hash !== sha256Hex(bytes))
    )
      throw conflict()
    const path = join(directory, published.name)
    if (attachmentId)
      await writeJsonAtomically(workspaceAlias(path), { attachmentId })
    const drawing = await registerDrawing({
      sessionId,
      name: published.name,
      source: attachmentId ? { attachmentId } : { path },
      manualRequestId: attachmentId ? undefined : requestId,
      readBytes: async () => bytes
    })
    return {
      drawingId: drawing.drawingId,
      name: published.name,
      path,
      version: 1
    }
  })
}

export function getDrawing(drawingId: string): Promise<Drawing | null> {
  return readDrawing(drawingFilePath(drawingId))
}

export async function listDrawings() {
  const dir = join(dataDir(), 'drawings')
  let entries: string[]
  try {
    entries = await readdirSorted(dir)
  } catch {
    return []
  }
  const drawings = []
  for (const entry of entries) {
    const drawing = await readDrawing(join(dir, entry))
    if (drawing) drawings.push(publicDrawing(drawing))
  }
  return drawings.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
}

async function readdirSorted(dir: string) {
  const entries = await readdir(dir)
  return entries.filter(entry => entry.endsWith('.json')).sort()
}

/** Hash immutable versions from one metadata snapshot, newest matching save first. */
export async function acapMatchVersion(
  drawingId: string,
  versions: DrawingVersion[],
  expected: string,
  signal: AbortSignal
) {
  for (const version of versions) {
    signal.throwIfAborted()
    const file = versionFilePath(drawingId, version.version, version.format)
    const hash = createHash('sha256')
    try {
      for await (const chunk of createReadStream(file, { signal }))
        hash.update(chunk)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    const sha256 = hash.digest('hex')
    if (!expected || sha256 === expected) return { version, sha256 }
  }
}

async function versionRecord(drawingId: string, version: number) {
  const drawing = await getDrawing(drawingId)
  const record = drawing?.versions.find(item => item.version === version)
  if (record && !FORMATS.has(record.format))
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
export async function getVersionFile(drawingId: string, version: number) {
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

function taskSummary(publicOnly = false) {
  return (task: Task) => ({
    taskId: task.taskId,
    ...(task.editScope ? { editScope: task.editScope } : {}),
    ...(task.units !== undefined ? { units: task.units } : {}),
    ...(task.readOnly ? { readOnly: true } : {}),
    ...(task.draftRevision
      ? { draftRevision: task.draftRevision, snapshotHash: task.snapshotHash }
      : {}),
    ...(task.snapshotId ? { snapshotId: task.snapshotId } : {}),
    sessionId: task.sessionId,
    drawingId: task.drawingId,
    name: task.name,
    requirement: task.requirement,
    baselineVersion: task.baselineVersion,
    currentRound: task.currentRound,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    adopted: task.adopted,
    ...(publicOnly
      ? {}
      : {
          ...(task.review ? { review: task.review } : {}),
          refs: task.refs,
          lockedObjectIds: task.lockedObjectIds,
          rounds: task.rounds
        })
  })
}

/** 任务引用的入参(校验后落成 TaskRef)。 */
export interface TaskRefInput {
  purpose: string
  selection: TaskRefSelection
  sourceAttachmentId?: string
  label?: string
}

export interface CreateTaskInput extends DrawingContext {
  checkOverlap?: boolean
  signal?: AbortSignal
  snapshot?: { id: string; bytes: Uint8Array }
  baselineVersion?: number
  sessionId: string
  name?: string
  source?: { attachmentId?: string; workspaceId?: string; path?: string }
  drawingId?: string | null
  readBytes?: () => Promise<Buffer | Uint8Array | string | ArrayBuffer>
  requirement?: string
  refs?: TaskRefInput[]
}

/**
 * 创建聊天改图任务:绑定目标图纸并把其当前版本固化为底稿。
 * 图纸尚未登记时立即登记(V1);`drawingId` 给出时直接绑定工作区既有图纸
 * (跨聊天继续、从版本历史发起),后续并发采用从该底稿开始条件推进。
 */
export async function createTask({
  checkOverlap,
  signal,
  editScope,
  snapshot,
  draftRevision,
  readOnly,
  sessionId,
  name,
  source,
  drawingId,
  readBytes,
  requirement,
  baselineVersion,
  units,
  currentLayer,
  refs
}: CreateTaskInput) {
  if (!sessionId) throw invalid('sessionId required')
  // Existing drawings contain internal identities and the entire revision log.
  let drawing: RegisteredDrawing | Drawing
  if (drawingId) {
    const record = await getDrawing(drawingId)
    if (!record) throw notFound()
    drawing = record
  } else {
    drawing = await registerDrawing({
      sessionId,
      name: name ?? '',
      source,
      readBytes
    })
  }
  const record =
    'versions' in drawing ? drawing : await getDrawing(drawing.drawingId)
  const version = baselineVersion ?? drawing.currentVersion
  const baseline = record?.versions.find(v => v.version === version)
  if (!baseline) throw invalid('Unknown drawing version')
  const taskId = shortId(TASK_PREFIX)
  const now = new Date().toISOString()
  if (snapshot) {
    if (snapshot.bytes.byteLength > acapMaxSnapshotBytes)
      throw invalid('snapshot-limit')
    if (
      !drawingId ||
      !baselineVersion ||
      !/^[a-f0-9-]{32,36}$/.test(snapshot.id) ||
      !validateDrawingBytes('snapshot.dxf', snapshot.bytes).ok
    )
      throw invalid('Invalid draft snapshot')
  }
  if (
    draftRevision &&
    (!snapshot ||
      draftRevision !== snapshot.id ||
      (!readOnly && version !== drawing.currentVersion))
  )
    throw conflict()
  const task: Task = {
    editScope,
    ...(readOnly ? { readOnly: true } : {}),
    ...(draftRevision && snapshot
      ? { draftRevision, snapshotHash: sha256Hex(snapshot.bytes) }
      : {}),
    ...(snapshot ? { snapshotId: snapshot.id } : {}),
    taskId,
    sessionId,
    drawingId: drawing.drawingId,
    name: snapshot
      ? baseline.fileName.replace(/\.dwg$/i, '.dxf')
      : baseline.fileName,
    ...(baselineVersion !== undefined || version === 1
      ? { units, currentLayer }
      : {}),
    requirement: typeof requirement === 'string' ? requirement : '',
    baselineVersion: version,
    refs: [],
    lockedObjectIds: [],
    currentRound: 1,
    rounds: [{ round: 1, candidates: [] }],
    adopted: null,
    createdAt: now,
    updatedAt: now
  }
  for (const ref of Array.isArray(refs) ? refs : []) {
    appendRef(task, ref)
  }
  if (checkOverlap) {
    if (!snapshot || !readOnly || !draftRevision || task.refs.length)
      throw invalid('invalid-review-snapshot')
    const worker = new AcApWorker(snapshot.bytes, [], [])
    try {
      task.review = (await worker.run(
        'check_overlap',
        {},
        signal ?? AbortSignal.timeout(30000)
      )) as unknown as AcApDrawingReview
    } finally {
      worker.close()
    }
  }
  if (snapshot)
    await writeBytesAtomically(taskFilePath(taskId) + '.dxf', snapshot.bytes)
  await writeJsonAtomically(taskFilePath(taskId), task)
  return {
    ...taskSummary()(task),
    drawing:
      'versions' in drawing
        ? {
            drawingId: drawing.drawingId,
            name: drawing.name,
            format: drawing.format,
            currentVersion: drawing.currentVersion,
            createdAt: drawing.createdAt,
            updatedAt: drawing.updatedAt
          }
        : drawing
  }
}

function appendRef(task: Task, ref: TaskRefInput) {
  if (!PURPOSES.has(ref?.purpose))
    throw invalid('ref purpose must be target | reference | preserve')
  if (!ref?.selection) throw invalid('ref selection required')
  const source = ref.sourceAttachmentId
  if (
    source?.startsWith('version:') &&
    source !== 'version:' + task.drawingId + ':' + task.baselineVersion
  )
    throw conflict({ currentVersion: task.baselineVersion })
  task.refs.push({
    refId: `r-${task.refs.length + 1}`,
    purpose: ref.purpose,
    selection: ref.selection,
    sourceAttachmentId:
      typeof ref.sourceAttachmentId === 'string'
        ? ref.sourceAttachmentId
        : null,
    label: typeof ref.label === 'string' ? ref.label : '',
    addedAt: new Date().toISOString()
  })
  task.updatedAt = new Date().toISOString()
}

async function readTaskOrThrow(taskId: string): Promise<Task> {
  const task = await readTask(taskFilePath(taskId))
  if (!task) throw notFound(`task ${taskId}`)
  return task
}

export function acapMutateTask<T>(
  taskId: string,
  mutator: (task: Task) => Promise<T> | T
) {
  return withMutationLock(`task:${taskId}`, async () => {
    const task = await readTaskOrThrow(taskId)
    const result = await mutator(task)
    await writeJsonAtomically(taskFilePath(taskId), task)
    return result
  })
}

export async function acapTaskSnapshot(taskId: string, sessionId: string) {
  const task = await readTaskOrThrow(taskId)
  if (task.sessionId !== sessionId) throw forbidden('task is session-scoped')
  if (!task.snapshotId) throw notFound()
  const bytes = await readFile(taskFilePath(taskId) + '.dxf')
  if (task.snapshotHash && sha256Hex(bytes) !== task.snapshotHash)
    throw conflict()
  return bytes
}
export async function getTask(taskId: string) {
  return readTaskOrThrow(taskId).then(taskSummary())
}

export async function listTasks(sessionId: string) {
  const dir = join(dataDir(), 'tasks')
  let entries: string[]
  try {
    entries = await readdirSorted(dir)
  } catch {
    return []
  }
  const tasks = []
  for (const entry of entries) {
    const task = await readTask(join(dir, entry))
    if (task?.sessionId === sessionId) tasks.push(taskSummary(true)(task))
  }
  return tasks.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
}

/** 给任务追加带用途的引用(目标/参考/保留),仅来源会话可改。 */
export function addTaskRef({
  taskId,
  sessionId,
  purpose,
  selection,
  label,
  sourceAttachmentId,
  baselineVersion
}: {
  baselineVersion?: number
  taskId: string
  sessionId: string
  purpose: string
  selection: TaskRef['selection']
  label?: string
  sourceAttachmentId?: string
}) {
  return acapMutateTask(taskId, task => {
    if (task.sessionId !== sessionId)
      throw forbidden('task refs are visible to the source session only')
    if (
      baselineVersion !== undefined &&
      baselineVersion !== task.baselineVersion
    )
      throw conflict({ currentVersion: task.baselineVersion })
    appendRef(task, { purpose, selection, label, sourceAttachmentId })
    return taskSummary()(task)
  })
}

/** 返回指定会话中已登记的整图候选,用于独立预览。 */
export async function getCandidateFile(
  taskId: string,
  sessionId: string,
  id: string
) {
  const task = await readTaskOrThrow(taskId)
  if (task.sessionId !== sessionId) throw forbidden('private candidate')
  const candidate = task.rounds
    .flatMap(item => item.candidates)
    .find(item => item.candidateId === id)
  if (candidate?.source !== 'whole-dxf' || !candidate.fileRef)
    throw notFound('candidate file')
  return readFile(candidate.fileRef)
}

/** 基于新版本重做:更新任务底稿,供并发冲突后的重新验证与生成。 */
export function rebaseTask({
  taskId,
  sessionId,
  baselineVersion
}: {
  taskId: string
  sessionId: string
  baselineVersion: number
}) {
  return acapMutateTask(taskId, async task => {
    if (task.sessionId !== sessionId) throw forbidden('task is session-scoped')
    const drawing = await getDrawing(task.drawingId)
    if (
      !drawing ||
      !Number.isInteger(baselineVersion) ||
      baselineVersion < 1 ||
      !drawing.versions.some(item => item.version === baselineVersion)
    )
      throw invalid(`baselineVersion ${baselineVersion} is not in history`)
    if (task.snapshotId)
      throw conflict({ currentVersion: drawing.currentVersion })
    if (task.baselineVersion !== baselineVersion) {
      // Handles can refer to unrelated geometry after a replacement.
      task.name = drawing.versions.find(
        v => v.version === baselineVersion
      )!.fileName
      delete task.units
      delete task.currentLayer
      task.refs = []
      task.lockedObjectIds = []
      task.baselineVersion = baselineVersion
    }
    task.updatedAt = new Date().toISOString()
    return taskSummary()(task)
  })
}

export interface AddCandidateInput {
  native?: {
    turn: number
    validation: Record<string, unknown>
    scope: AcApEditScope
  }
  taskId: string
  sessionId: string
  round?: number
  baseVersion?: number
  source: string
  changes?: ChangeGroup[] | null
  fileName?: string
  bytes?: Buffer | Uint8Array | string | ArrayBuffer
  summary?: string
  extensionId?: string
}

/** 保存扩展返回的候选(结构化改动 / 整图修订 / 建议),不占用版本号。 */
export function addCandidate({
  native,
  taskId,
  sessionId,
  round,
  baseVersion,
  source,
  changes,
  fileName,
  bytes,
  summary,
  extensionId
}: AddCandidateInput) {
  return acapMutateTask(taskId, async task => {
    if (task.sessionId !== sessionId)
      throw forbidden('candidates are visible to the source session only')
    if (Boolean(task.draftRevision) !== Boolean(native)) throw forbidden()
    if (!SOURCES.has(source))
      throw invalid(
        'candidate source must be structured | whole-dxf | suggestion'
      )
    if (baseVersion !== undefined && baseVersion !== task.baselineVersion)
      throw conflict({
        currentVersion: task.baselineVersion,
        candidateBaseVersion: baseVersion
      })
    const roundNumber = round === undefined ? task.currentRound : round
    if (!Number.isSafeInteger(roundNumber) || roundNumber < 1)
      throw invalid('Invalid candidate round')
    const candidateId = shortId(CANDIDATE_PREFIX)
    let fileRef: string | null = null
    if (source === 'whole-dxf') {
      if (bytes === undefined || !fileName || formatOf(fileName) !== 'dxf')
        throw invalid('DXF file required')
      const buffer = asBuffer(bytes)
      const validated = validateDrawingBytes(fileName, buffer)
      if (!validated.ok) throw invalid(validated.error)
      fileRef = candidateFilePath(task.drawingId, candidateId, 'dxf')
      await writeBytesAtomically(fileRef, buffer)
    } else if (bytes !== undefined)
      throw invalid('File bytes belong to whole-dxf candidates')
    if (source === 'structured') {
      const checked = validateChangeGroups(changes)
      if (!checked.ok)
        throw invalid(
          `structured changes invalid: ${checked.errors.join('; ')}`
        )
    }
    const candidate: TaskCandidate = {
      candidateId,
      round: roundNumber,
      source,
      baseVersion: baseVersion ?? task.baselineVersion,
      status: native ? 'computing' : 'pending',
      ...native,
      changes: source === 'structured' ? (changes ?? null) : null,
      fileName: fileName ?? task.name,
      fileRef,
      summary: typeof summary === 'string' ? summary : '',
      extensionId: typeof extensionId === 'string' ? extensionId : null,
      adoptedVersion: null,
      notes: ''
    }
    // Extension round numbers can be sparse or arrive out of order.
    const index = task.rounds.findIndex(item => item.round >= roundNumber)
    if (task.rounds[index]?.round === roundNumber)
      task.rounds[index].candidates.push(candidate)
    else
      task.rounds.splice(index < 0 ? task.rounds.length : index, 0, {
        round: roundNumber,
        candidates: [candidate]
      })
    task.currentRound = Math.max(task.currentRound, roundNumber)
    task.updatedAt = new Date().toISOString()
    return { ...candidate, round: roundNumber }
  })
}

/** 破坏性操作不得命中任务保留对象(保留引用与锁定对象)。 */
function preservedObjectIds(task: Task) {
  const preserved = new Set<string>(task.lockedObjectIds ?? [])
  for (const ref of task.refs ?? []) {
    if (ref.purpose !== 'preserve') continue
    for (const id of ref.selection?.objectIds ?? []) preserved.add(id)
  }
  return preserved
}

/** The host independently checks the selection against the persisted candidate. */
function selectCandidateGroups(
  task: Task,
  candidate: TaskCandidate,
  ids?: string[] | null
) {
  const preserved = preservedObjectIds(task)
  if (candidate.source === 'whole-dxf') {
    if (preserved.size || task.refs.some(ref => ref.purpose === 'preserve'))
      throw invalid('Unverifiable preserved geometry')
    return null
  }
  if (!candidate.changes || (ids != null && !Array.isArray(ids)))
    throw invalid('Invalid accepted groups')
  const requested = ids ? new Set(ids) : null
  const groups = requested
    ? candidate.changes.filter(group => requested.has(group.groupId))
    : candidate.changes
  if (!groups.length || (ids && groups.length !== ids.length))
    throw invalid('Invalid accepted groups')
  for (const group of groups) {
    for (const op of group.ops) {
      const hit = op.objectIds?.filter(id => preserved.has(id))
      if (hit?.length)
        throw invalid(
          `preserved objects would be modified: ${hit.join(', ')}`,
          { preserved: hit }
        )
    }
  }
  return groups
}

// Validate again at confirmation time, including preserve references added during review.
export async function acapReviewCandidate(
  taskId: string,
  sessionId: string,
  candidateId: string,
  ids: string[]
) {
  const task = await readTaskOrThrow(taskId)
  if (task.sessionId !== sessionId) throw forbidden('task is session-scoped')
  const candidate = task.rounds
    .flatMap(r => r.candidates)
    .find(c => c.candidateId === candidateId)
  if (
    !candidate ||
    candidate.status !== 'pending' ||
    candidate.baseVersion !== task.baselineVersion ||
    !Array.isArray(ids)
  )
    throw invalid('Invalid candidate')
  return {
    drawingId: task.drawingId,
    version: task.baselineVersion,
    snapshotId: task.snapshotId,
    groups: selectCandidateGroups(task, candidate, ids),
    summary: candidate.summary
  }
}
export interface AdoptCandidateInput {
  taskId: string
  sessionId: string
  candidateId: string
  acceptedChangeIds?: string[] | null
  bytes?: Buffer | Uint8Array | string | ArrayBuffer
  fileName?: string
  summary?: string
  adoptionKey?: string
}

/**
 * 采用候选并登记版本,条件更新 + 幂等。
 * 字节来源依次为:显式 bytes(结构化路径由查看器导出)> 候选整图文件。
 * @throws {VaultError} code=conflict 当底稿已过期(另一方已推进版本)。
 */
export function adoptCandidate({
  taskId,
  sessionId,
  candidateId,
  acceptedChangeIds,
  bytes,
  fileName,
  summary
}: AdoptCandidateInput) {
  return withMutationLock(`task:${taskId}`, async () => {
    const task = await readTaskOrThrow(taskId)
    if (task.sessionId !== sessionId)
      throw forbidden('adoption is session-scoped')
    if (task.snapshotId)
      throw invalid('Draft proposals require the active editor')
    let candidate: TaskCandidate | null = null
    for (const round of task.rounds) {
      candidate =
        round.candidates.find(item => item.candidateId === candidateId) ??
        candidate
    }
    if (!candidate) throw notFound(`candidate ${candidateId}`)
    const history = await getDrawing(task.drawingId)
    const committed = history?.versions.find(
      record => record.candidateId === candidateId
    )
    if (committed && candidate.adoptedVersion == null) {
      candidate.adoptedVersion = committed.version
      candidate.status = 'adopted'
      task.adopted = {
        candidateId,
        version: committed.version,
        adoptedAt: committed.adoptedAt
      }
      await writeJsonAtomically(taskFilePath(taskId), task)
    }
    if (committed) {
      // 重复提交返回已经生成的版本,不重复改图、不占用新版本号。
      return {
        drawingId: task.drawingId,
        version: committed.version,
        fileName: committed.fileName,
        idempotent: true,
        deliveryPath: versionFilePath(
          task.drawingId,
          committed.version,
          committed.format
        )
      }
    }
    if (candidate.source === 'suggestion') {
      throw invalid('suggestion candidates cannot be adopted')
    }
    if (
      candidate.baseVersion !== task.baselineVersion ||
      candidate.baseVersion !==
        (await getDrawing(task.drawingId))?.currentVersion
    ) {
      const current = (await getDrawing(task.drawingId))?.currentVersion ?? 0
      throw conflict({
        taskId,
        candidateId,
        candidateBaseVersion: candidate.baseVersion,
        currentVersion: current
      })
    }
    const accepted = selectCandidateGroups(task, candidate, acceptedChangeIds)
    return withMutationLock(`drawing:${task.drawingId}`, async () => {
      const drawing = await getDrawing(task.drawingId)
      if (!drawing) throw notFound(`drawing ${task.drawingId}`)
      if (candidate.baseVersion !== drawing.currentVersion) {
        throw conflict({
          taskId,
          candidateId,
          candidateBaseVersion: candidate.baseVersion,
          currentVersion: drawing.currentVersion
        })
      }
      // The viewer serializes structured edits as DXF, including DWG baselines.
      const originalName = candidate.fileName ?? task.name
      const outputName =
        candidate.source === 'whole-dxf'
          ? originalName
          : (fileName ?? originalName.replace(/\.dwg$/i, '.dxf'))
      const format = formatOf(outputName)
      if (!format) throw invalid('drawing format unknown')
      let content: Buffer
      if (candidate.source === 'structured' && bytes !== undefined) {
        content = asBuffer(bytes)
      } else if (candidate.fileRef) {
        content = await readFile(candidate.fileRef)
      } else throw invalid('candidate has no adoptable content')
      const validated = validateDrawingBytes(outputName, content)
      if (!validated.ok) throw invalid(validated.error)
      const nextVersion = drawing.currentVersion + 1
      const now = new Date().toISOString()
      // 先持久化并校验成果文件,再一次性登记版本并推进指针。
      await writeBytesAtomically(
        versionFilePath(drawing.drawingId, nextVersion, format),
        content
      )
      const versionRecord: DrawingVersion = {
        version: nextVersion,
        fileName: outputName,
        format,
        parentVersion: drawing.currentVersion,
        restoredFrom: null,
        adoptedBy: { sessionId },
        sourceTaskId: taskId,
        candidateId,
        adoptedAt: now,
        summary:
          typeof summary === 'string' && summary
            ? summary
            : summaryOf(candidate, accepted),
        structuredChangeGroups: candidate.changes ? accepted : null
      }
      drawing.versions.push(versionRecord)
      drawing.currentVersion = nextVersion
      drawing.updatedAt = now
      await writeJsonAtomically(drawingFilePath(drawing.drawingId), drawing)
      candidate.status = 'adopted'
      candidate.adoptedVersion = nextVersion
      candidate.notes = summary ?? candidate.notes
      task.adopted = { candidateId, version: nextVersion, adoptedAt: now }
      task.updatedAt = now
      await writeJsonAtomically(taskFilePath(taskId), task)
      return {
        drawingId: drawing.drawingId,
        version: nextVersion,
        fileName: versionRecord.fileName,
        idempotent: false,
        deliveryPath: versionFilePath(
          drawing.drawingId,
          nextVersion,
          format
        ).replaceAll('\\', '/')
      }
    })
  })
}

function summaryOf(
  candidate: TaskCandidate,
  acceptedGroups: ChangeGroup[] | null
) {
  if (candidate.source === 'whole-dxf') {
    return candidate.summary || '整图修订候选采用'
  }
  const counts: Record<string, number> = {}
  const groups = acceptedGroups?.length
    ? acceptedGroups
    : (candidate.changes ?? [])
  for (const group of groups) {
    for (const op of group.ops) {
      counts[op.op] = (counts[op.op] ?? 0) + 1
    }
  }
  const parts: string[] = []
  if (counts.add) parts.push(`新增图元 ${counts.add}`)
  if (counts.erase) parts.push(`删除图元 ${counts.erase}`)
  if (counts.move) parts.push(`移动图元 ${counts.move}`)
  if (counts.rotate) parts.push(`旋转图元 ${counts.rotate}`)
  if (counts.setLayer) parts.push(`改图层 ${counts.setLayer}`)
  return parts.length ? parts.join('、') : '结构化改动采用'
}

/** 把某版本内容物化为一个新版本(恢复),记录恢复来源并保留此后各方交付。 */
export function restoreVersion({
  baseVersion,
  drawingId,
  sessionId,
  version,
  taskId,
  summary
}: {
  baseVersion?: number
  drawingId: string
  sessionId: string
  version: number
  taskId?: string | null
  summary?: string | null
}) {
  return withMutationLock(`drawing:${drawingId}`, async () => {
    const drawing = await getDrawing(drawingId)
    if (!drawing) throw notFound(`drawing ${drawingId}`)
    if (baseVersion !== undefined && baseVersion !== drawing.currentVersion)
      throw conflict({ currentVersion: drawing.currentVersion })
    const source = drawing.versions.find(item => item.version === version)
    if (!source) throw notFound(`version ${version}`)
    const file = await getVersionFile(drawingId, version)
    if (!file) throw notFound(`version file ${version}`)
    const nextVersion = drawing.currentVersion + 1
    const now = new Date().toISOString()
    await writeBytesAtomically(
      versionFilePath(drawingId, nextVersion, source.format),
      file.bytes
    )
    drawing.versions.push({
      version: nextVersion,
      fileName: file.fileName,
      format: source.format,
      parentVersion: drawing.currentVersion,
      restoredFrom: version,
      adoptedBy: { sessionId },
      sourceTaskId: taskId ?? null,
      candidateId: null,
      adoptedAt: now,
      summary: summary || `从 V${version} 恢复`,
      structuredChangeGroups: null
    })
    drawing.currentVersion = nextVersion
    drawing.updatedAt = now
    await writeJsonAtomically(drawingFilePath(drawingId), drawing)
    return {
      drawingId,
      version: nextVersion,
      fileName: file.fileName,
      restoredFrom: version,
      deliveryPath: versionFilePath(
        drawingId,
        nextVersion,
        source.format
      ).replaceAll('\\', '/')
    }
  })
}

/**
 * 版本对比:任意两版(含相邻)。有可靠结构化差异时才带对象级 diff,
 * 整图候选只呈现版本与摘要信息。
 */
export async function compareVersions(
  drawingId: string,
  from: number,
  to: number
) {
  const drawing = await getDrawing(drawingId)
  if (!drawing) throw notFound(`drawing ${drawingId}`)
  const byVersion = new Map(drawing.versions.map(item => [item.version, item]))
  const fromRecord = byVersion.get(from)
  const toRecord = byVersion.get(to)
  if (!fromRecord || !toRecord || from === to) {
    throw invalid('compare versions must exist and differ')
  }
  const between = drawing.versions.filter(
    item =>
      item.version > Math.min(from, to) && item.version < Math.max(from, to)
  )
  if (to < from) between.reverse()
  return {
    drawingId,
    name: drawing.name,
    from: {
      version: fromRecord.version,
      fileName: fromRecord.fileName,
      adoptedAt: fromRecord.adoptedAt,
      summary: fromRecord.summary,
      restoredFrom: fromRecord.restoredFrom
    },
    to: {
      version: toRecord.version,
      fileName: toRecord.fileName,
      adoptedAt: toRecord.adoptedAt,
      summary: toRecord.summary,
      restoredFrom: toRecord.restoredFrom
    },
    between: between.map(item => ({
      version: item.version,
      fileName: item.fileName,
      summary: item.summary
    })),
    structured:
      toRecord.parentVersion === from
        ? (toRecord.structuredChangeGroups ?? null)
        : null
  }
}

/** 扩展直接读取的任务简报(仅来源会话可读)。 */
export interface TaskBrief {
  type: 'cad-task-brief/v1'
  taskId: string
  sessionId: string
  round: number
  requirement: string
  space: 'model'
  units: number | null
  currentLayer?: string
  target: {
    snapshotUrl?: string
    drawingId: string
    name: string
    format: string | null
    baselineVersion: number
    currentVersion: number
  }
  refs: TaskRef[]
  lockedObjectIds: string[]
  candidates: Array<{
    candidateId: string
    round: number
    source: string
    status: string
    baseVersion: number
    summary: string
    adoptedVersion: number | null
  }>
}

/**
 * 扩展任务简报:任务与轮次、固定底稿、要求、带用途的引用、
 * 保留与锁定对象、既有候选。仅来源会话可读。
 */
export async function taskBrief(
  taskId: string,
  sessionId: string
): Promise<TaskBrief> {
  const task = await readTaskOrThrow(taskId)
  if (task.sessionId !== sessionId)
    throw forbidden('task brief is session-scoped')
  const drawing = await getDrawing(task.drawingId)
  const baseline = drawing?.versions.find(
    v => v.version === task.baselineVersion
  )
  if (!drawing || !baseline) throw notFound()
  return {
    type: 'cad-task-brief/v1',
    taskId: task.taskId,
    sessionId: task.sessionId,
    round: task.currentRound,
    requirement: task.requirement,
    space: 'model',
    units: task.units ?? null,
    currentLayer: task.currentLayer,
    target: {
      drawingId: drawing.drawingId,
      name: task.name,
      format: task.snapshotId ? 'dxf' : baseline.format,
      ...(task.snapshotId
        ? {
            snapshotUrl:
              '/et-dsh/tasks/' +
              taskId +
              '/snapshot?session=' +
              encodeURIComponent(sessionId)
          }
        : {}),
      baselineVersion: task.baselineVersion,
      currentVersion: drawing.currentVersion
    },
    refs: task.refs,
    lockedObjectIds: task.lockedObjectIds,
    candidates: task.rounds
      .flatMap(round => round.candidates)
      .map(
        ({
          candidateId,
          round,
          source,
          status,
          baseVersion,
          summary,
          adoptedVersion
        }) => ({
          candidateId,
          round,
          source,
          status,
          baseVersion,
          summary,
          adoptedVersion
        })
      )
  }
}
