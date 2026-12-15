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
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'

const DRAWING_PREFIX = 'd-'
const TASK_PREFIX = 't-'
const CANDIDATE_PREFIX = 'c-'
const MAX_DRAWING_BYTES = 128 * 1024 * 1024
const FORMATS = new Set(['dwg', 'dxf'])
const PURPOSES = new Set(['target', 'reference', 'preserve'])
const SOURCES = new Set(['structured', 'whole-dxf', 'suggestion'])

/** VaultError 的业务错误码,routes 据此映射 HTTP 状态码。 */
export type VaultErrorCode =
  | 'conflict'
  | 'not-found'
  | 'forbidden'
  | 'invalid'
  | 'size-limit'

/** 可预料的业务错误:routes 据此映射 HTTP 状态码。 */
export class VaultError extends Error {
  readonly code: VaultErrorCode
  readonly details?: unknown

  constructor(code: VaultErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'VaultError'
    this.code = code
    this.details = details
  }
}

const forbidden = (detail?: unknown) =>
  new VaultError('forbidden', 'forbidden', detail)
const notFound = (detail?: unknown) =>
  new VaultError('not-found', 'not found', detail)
const invalid = (message: string, details?: unknown) =>
  new VaultError('invalid', message, details)
const conflict = (details?: unknown) =>
  new VaultError('conflict', 'baseline version is stale', details)

function homeDir() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}
const workspaceContext = new AsyncLocalStorage<string>()

/** 在本次宿主请求已授权的工作区中定位版本数据。 */
export function inWorkspace<T>(id: string, fn: () => Promise<T>): Promise<T> {
  return workspaceContext.run(sha256Hex(id), fn)
}
function dataDir(): string {
  const scope = workspaceContext.getStore()
  return scope
    ? join(homeDir(), 'et-cad', 'workspaces', scope)
    : join(homeDir(), 'et-cad')
}
function drawingFilePath(drawingId: string) {
  if (!/^d-[0-9a-f]{20}$/.test(drawingId)) throw invalid('Invalid drawing ID')
  return join(dataDir(), 'drawings', `${drawingId}.json`)
}
function taskFilePath(taskId: string) {
  if (!/^t-[0-9a-f]{12}$/.test(taskId)) throw notFound('Invalid task ID')
  return join(dataDir(), 'tasks', `${taskId}.json`)
}
function versionFileDir(drawingId: string) {
  return join(dataDir(), 'files', drawingId)
}
function versionFilePath(drawingId: string, version: number, format: string) {
  return join(versionFileDir(drawingId), `${version}.${format}`)
}
function candidateFilePath(
  drawingId: string,
  candidateId: string,
  format: string
) {
  return join(versionFileDir(drawingId), `candidate-${candidateId}.${format}`)
}

function sha256Hex(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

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
  if (buffer.length > MAX_DRAWING_BYTES)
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

/**
 * 作用域内按 key 串行化异步改造,避免“读-改-写”互相覆盖。
 * 采用、任务改造和图纸登记都经由它。
 */
const mutationQueues = new Map<string, Promise<unknown>>()
function withMutationLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = mutationQueues.get(key) ?? Promise.resolve()
  const next = previous.then(fn, fn)
  const tail: Promise<unknown> = next.catch(() => {})
  mutationQueues.set(key, tail)
  return next.finally(() => {
    if (mutationQueues.get(key) === tail) mutationQueues.delete(key)
  })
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

interface ChangeOp {
  op: string
  type?: string
  layer?: string
  objectIds?: string[]
  data?: Record<string, unknown>
  dx?: number
  dy?: number
  center?: { x: number; y: number; z?: number }
  angleDeg?: number
}

export interface ChangeGroup {
  groupId: string
  intent: string
  label?: string
  ops: ChangeOp[]
}

/** 引用选区:包围盒 / 单点 / 图元 ID 三选一。 */
export interface TaskRefSelection {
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

interface TaskCandidate {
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

interface Task {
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

async function readJson(
  filePath: string
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw invalid('Invalid stored JSON record')
    return parsed as Record<string, unknown>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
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

async function writeJsonAtomically(filePath: string, value: unknown) {
  await mkdir(dirname(filePath), { recursive: true })
  const temp = `${filePath}.${randomUUID()}.tmp`
  await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
  await rename(temp, filePath)
}

/** 把字节内容统一成 Buffer(字符串按文本内容解释,不做路径读取)。 */
function asBuffer(value: Buffer | Uint8Array | string | ArrayBuffer) {
  if (Buffer.isBuffer(value)) return value
  return Buffer.from(value as Uint8Array)
}

async function writeBytesAtomically(filePath: string, bytes: Uint8Array) {
  await mkdir(dirname(filePath), { recursive: true })
  const temp = `${filePath}.${randomUUID()}.tmp`
  await writeFile(temp, bytes)
  try {
    await rename(temp, filePath)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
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
  let identity = drawingIdentity(source)
  if (source?.path && !source.attachmentId) {
    const alias = await readJson(
      join(
        dataDir(),
        'workspace-paths',
        sha256Hex(normalizePath(source.path)) + '.json'
      )
    )
    if (typeof alias?.attachmentId === 'string')
      identity = drawingIdentity({ attachmentId: alias.attachmentId })
  }
  if (!identity) throw invalid('drawing source identity required')
  const drawingId = drawingIdOf(identity)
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
    if (existing)
      return { drawingId, version: existing.version, name: existing.fileName }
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

/** 先写完整临时文件再独占发布；同一上传或另存请求重试时只补登记。 */
export async function publishWorkspaceDrawing(options: {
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
    /[<>:"/\\|?*\u0000-\u001f]/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ||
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
        const extension = extname(name)
        for (let suffix = 1; ; suffix++) {
          const candidate =
            suffix === 1
              ? name
              : name.slice(0, -extension.length) + '-' + suffix + extension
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
          published = { name: candidate }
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
    const path = join(directory, published.name)
    if (attachmentId)
      await writeJsonAtomically(
        join(
          dataDir(),
          'workspace-paths',
          sha256Hex(normalizePath(path)) + '.json'
        ),
        { attachmentId }
      )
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

/** 读取不可变版本内容,供历史重开与工作副本使用。 */
export async function getVersionFile(drawingId: string, version: number) {
  const drawing = await getDrawing(drawingId)
  if (!drawing) return null
  const record = drawing.versions.find(item => item.version === version)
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

export interface CreateTaskInput {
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
  sessionId,
  name,
  source,
  drawingId,
  readBytes,
  requirement,
  refs
}: CreateTaskInput) {
  if (!sessionId) throw invalid('sessionId required')
  // 任务只需图纸身份与当前版本;整张登记记录原样透出,供调用方继续使用。
  let drawing: RegisteredDrawing | Drawing
  if (drawingId) {
    drawing = (await getDrawing(drawingId)) as Drawing
  } else {
    drawing = await registerDrawing({
      sessionId,
      name: name ?? '',
      source,
      readBytes
    })
  }
  const taskId = shortId(TASK_PREFIX)
  const now = new Date().toISOString()
  const task: Task = {
    taskId,
    sessionId,
    drawingId: drawing.drawingId,
    name: drawing.name,
    requirement: typeof requirement === 'string' ? requirement : '',
    baselineVersion: drawing.currentVersion,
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
  await writeJsonAtomically(taskFilePath(taskId), task)
  return { ...taskSummary()(task), drawing }
}

function appendRef(task: Task, ref: TaskRefInput) {
  if (!PURPOSES.has(ref?.purpose))
    throw invalid('ref purpose must be target | reference | preserve')
  if (!ref?.selection) throw invalid('ref selection required')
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

function mutateTask<T>(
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
  sourceAttachmentId
}: {
  taskId: string
  sessionId: string
  purpose: string
  selection: TaskRef['selection']
  label?: string
  sourceAttachmentId?: string
}) {
  return mutateTask(taskId, task => {
    if (task.sessionId !== sessionId)
      throw forbidden('task refs are visible to the source session only')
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
  return mutateTask(taskId, async task => {
    if (task.sessionId !== sessionId) throw forbidden('task is session-scoped')
    const drawing = await getDrawing(task.drawingId)
    if (
      !drawing ||
      !Number.isInteger(baselineVersion) ||
      baselineVersion < 1 ||
      !drawing.versions.some(item => item.version === baselineVersion)
    )
      throw invalid(`baselineVersion ${baselineVersion} is not in history`)
    task.baselineVersion = baselineVersion
    task.updatedAt = new Date().toISOString()
    return taskSummary()(task)
  })
}

export interface AddCandidateInput {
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
  return mutateTask(taskId, async task => {
    if (task.sessionId !== sessionId)
      throw forbidden('candidates are visible to the source session only')
    if (!SOURCES.has(source))
      throw invalid(
        'candidate source must be structured | whole-dxf | suggestion'
      )
    if (baseVersion !== undefined && baseVersion !== task.baselineVersion)
      throw conflict({
        currentVersion: task.baselineVersion,
        candidateBaseVersion: baseVersion
      })
    const candidateId = shortId(CANDIDATE_PREFIX)
    let fileRef: string | null = null
    if (bytes !== undefined && source !== 'whole-dxf')
      throw invalid('File bytes belong to whole-dxf candidates')
    if (bytes !== undefined) {
      const buffer = asBuffer(bytes)
      const format = formatOf(fileName ?? task.name)
      if (!format) throw invalid('candidate file format is not dwg/dxf')
      const validated = validateDrawingBytes(fileName ?? task.name, buffer)
      if (!validated.ok) throw invalid(validated.error)
      fileRef = candidateFilePath(task.drawingId, candidateId, format)
      await writeBytesAtomically(fileRef, buffer)
    }
    if (source === 'whole-dxf' && (!fileRef || formatOf(fileName) !== 'dxf'))
      throw invalid('DXF file required')
    if (source === 'structured') {
      const checked = validateChangeGroups(changes)
      if (!checked.ok)
        throw invalid(
          `structured changes invalid: ${checked.errors.join('; ')}`
        )
    }
    const roundNumber =
      typeof round === 'number' && Number.isInteger(round) && round >= 1
        ? round
        : task.currentRound
    if (roundNumber > task.currentRound) {
      task.currentRound = roundNumber
      for (let r = task.rounds.length + 1; r <= roundNumber; r++) {
        task.rounds.push({ round: r, candidates: [] })
      }
    }
    const candidate: TaskCandidate = {
      candidateId,
      round: roundNumber,
      source,
      baseVersion: baseVersion ?? task.baselineVersion,
      status: 'pending',
      changes: source === 'structured' ? (changes ?? null) : null,
      fileName: fileName ?? task.name,
      fileRef,
      summary: typeof summary === 'string' ? summary : '',
      extensionId: typeof extensionId === 'string' ? extensionId : null,
      adoptedVersion: null,
      notes: ''
    }
    const roundRecord = task.rounds.find(item => item.round === roundNumber)
    roundRecord!.candidates.push(candidate)
    task.updatedAt = new Date().toISOString()
    return { ...candidate, round: roundNumber }
  })
}

/** 结构化改动的操作白名单与保留对象守卫(采用前由 Host 再复核一遍)。 */
export function validateChangeGroups(
  changes: ChangeGroup[] | null | undefined
) {
  const errors: string[] = []
  const groupIds = new Set<string>()
  if (!Array.isArray(changes) || changes.length === 0) {
    return { ok: false as const, errors: ['changes must be a non-empty array'] }
  }
  const ops = ['add', 'erase', 'move', 'rotate', 'setLayer']
  for (const group of changes) {
    if (!group || !Array.isArray(group.ops) || !group.ops.length) {
      errors.push('each change group needs ops')
      continue
    }
    if (!group.groupId || groupIds.has(group.groupId))
      errors.push('Missing or duplicate groupId')
    groupIds.add(group.groupId)
    for (const op of group.ops) {
      if (!ops.includes(op?.op)) {
        errors.push(`unsupported op ${op?.op}`)
        continue
      }
      if (op.op === 'add') {
        if (!op.type) errors.push('add op needs a type')
      } else if (!Array.isArray(op.objectIds) || !op.objectIds.length) {
        errors.push(`${op.op} op needs objectIds`)
      }
      if (
        op.op === 'move' &&
        !(Number.isFinite(op.dx) && Number.isFinite(op.dy))
      ) {
        errors.push('move op needs numeric dx and dy')
      }
      if (
        op.op === 'rotate' &&
        (typeof op.angleDeg !== 'number' || !op.center)
      ) {
        errors.push('rotate op needs angleDeg and center')
      }
      if (op.op === 'setLayer' && typeof op.layer !== 'string') {
        errors.push('setLayer op needs a layer name')
      }
    }
    if (!group.intent) errors.push('each change group needs an intent')
  }
  return { ok: errors.length === 0, errors }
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
    // 保留对象守卫:结构化/整图候选都不得命中保留项。
    const accepted = Array.isArray(acceptedChangeIds)
      ? (candidate.changes?.filter(group =>
          acceptedChangeIds.includes(group.groupId)
        ) ?? [])
      : (candidate.changes ?? null)
    if (
      candidate.changes &&
      (!accepted!.length ||
        (acceptedChangeIds &&
          accepted!.length !== new Set(acceptedChangeIds).size))
    )
      throw invalid('Invalid accepted groups')
    const preserved = preservedObjectIds(task)
    if (candidate.changes) {
      const touched = new Set<string>()
      for (const group of accepted!) {
        for (const op of group.ops) {
          for (const id of op.objectIds ?? []) touched.add(id)
        }
      }
      const hit = [...preserved].filter(id => touched.has(id))
      if (hit.length) {
        throw invalid(
          `preserved objects would be modified: ${hit.join(', ')}`,
          { preserved: hit }
        )
      }
    }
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
      let content
      if (candidate.source === 'structured' && bytes !== undefined) {
        content = asBuffer(bytes)
        const validated = validateDrawingBytes(
          fileName ?? candidate.fileName ?? task.name,
          content
        )
        if (!validated.ok) throw invalid(validated.error)
      } else if (candidate.fileRef) {
        content = await readFile(candidate.fileRef)
      } else {
        throw invalid('candidate has no adoptable content')
      }
      const nextVersion = drawing.currentVersion + 1
      const format =
        candidate.source === 'whole-dxf' && candidate.fileRef
          ? extname(candidate.fileRef).replace('.', '')
          : formatOf(fileName ?? task.name)
      if (!format) throw invalid('drawing format unknown')
      const now = new Date().toISOString()
      // 先持久化并校验成果文件,再一次性登记版本并推进指针。
      await writeBytesAtomically(
        versionFilePath(drawing.drawingId, nextVersion, format),
        content
      )
      const versionRecord: DrawingVersion = {
        version: nextVersion,
        fileName: fileName ?? candidate.fileName ?? task.name,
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
  drawingId,
  sessionId,
  version,
  taskId,
  summary
}: {
  drawingId: string
  sessionId: string
  version: number
  taskId?: string | null
  summary?: string | null
}) {
  return withMutationLock(`drawing:${drawingId}`, async () => {
    const drawing = await getDrawing(drawingId)
    if (!drawing) throw notFound(`drawing ${drawingId}`)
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
  units: null
  target: {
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
  const drawing = (await getDrawing(task.drawingId))!
  return {
    type: 'cad-task-brief/v1',
    taskId: task.taskId,
    sessionId: task.sessionId,
    round: task.currentRound,
    requirement: task.requirement,
    space: 'model',
    units: null,
    target: {
      drawingId: drawing.drawingId,
      name: drawing.name,
      format: drawing.format,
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
