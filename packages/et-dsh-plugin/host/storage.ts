/** Workspace-scoped storage. Domain operations own the choice of mutation lock. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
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

export const forbidden = (detail?: unknown) =>
  new VaultError('forbidden', 'forbidden', detail)
export const notFound = (detail?: unknown) =>
  new VaultError('not-found', 'not found', detail)
export const invalid = (message: string, details?: unknown) =>
  new VaultError('invalid', message, details)
export const conflict = (details?: unknown) =>
  new VaultError('conflict', 'baseline version is stale', details)

export function homeDir() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}
const workspaceContext = new AsyncLocalStorage<string>()

/** 在本次宿主请求已授权的工作区中定位版本数据。 */
export function inWorkspace<T>(id: string, fn: () => Promise<T>): Promise<T> {
  return workspaceContext.run(sha256Hex(id), fn)
}
export function dataDir(): string {
  const scope = workspaceContext.getStore()
  return scope
    ? join(homeDir(), 'et-cad', 'workspaces', scope)
    : join(homeDir(), 'et-cad')
}
export function drawingFilePath(drawingId: string) {
  if (!/^d-[0-9a-f]{20}$/.test(drawingId)) throw invalid('Invalid drawing ID')
  return join(dataDir(), 'drawings', `${drawingId}.json`)
}
export function taskFilePath(taskId: string) {
  if (!/^t-[0-9a-f]{12}$/.test(taskId)) throw notFound('Invalid task ID')
  return join(dataDir(), 'tasks', `${taskId}.json`)
}
export function versionFileDir(drawingId: string) {
  return join(dataDir(), 'files', drawingId)
}
export function versionFilePath(
  drawingId: string,
  version: number,
  format: string
) {
  return join(versionFileDir(drawingId), `${version}.${format}`)
}
export function candidateFilePath(
  drawingId: string,
  candidateId: string,
  format: string
) {
  return join(versionFileDir(drawingId), `candidate-${candidateId}.${format}`)
}

export function sha256Hex(text: string | Uint8Array) {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * 作用域内按 key 串行化异步改造,避免“读-改-写”互相覆盖。
 * 采用、任务改造和图纸登记都经由它。
 */
const mutationQueues = new Map<string, Promise<unknown>>()
export function withMutationLock<T>(
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  key = dataDir() + ':' + key
  const previous = mutationQueues.get(key) ?? Promise.resolve()
  const next = previous.then(fn, fn)
  const tail: Promise<unknown> = next.catch(() => {})
  mutationQueues.set(key, tail)
  return next.finally(() => {
    if (mutationQueues.get(key) === tail) mutationQueues.delete(key)
  })
}

export async function readJson(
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

export async function writeBytesAtomically(
  filePath: string,
  bytes: Uint8Array
) {
  await mkdir(dirname(filePath), { recursive: true })
  const temp = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, bytes)
    // Windows readers can briefly deny replacement. Keep the old file intact.
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temp, filePath)
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (
          process.platform !== 'win32' ||
          (code !== 'EPERM' && code !== 'EBUSY') ||
          attempt >= 5
        )
          throw error
        await delay(10 * 2 ** attempt)
      }
    }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function writeJsonAtomically(path: string, value: unknown) {
  await writeBytesAtomically(path, Buffer.from(JSON.stringify(value, null, 2)))
}
