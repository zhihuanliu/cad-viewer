/** 持久化会话图纸索引,供附件列表与字节路由共用。 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { authorize } from './access.js'
import { acapMaxDrawingBytes } from './limits.js'
import { homeDir, VaultError, writeJsonAtomically } from './storage.js'
import type {
  DshHostContext,
  FileAttachmentRef,
  HostSession,
  HostSessionEvent
} from './types.js'
import { inWorkspace, publishWorkspaceDrawing } from './vault.js'

// Session indexes are shared across authorized workspace scopes.
const indexRoot = () => join(homeDir(), 'et-cad')

/** 诊断记录只含事件类型、会话与索引统计,写日志失败不影响读图。 */
async function debugLog(message: string) {
  if (process.env.ET_DSH_DEBUG !== '1') return
  try {
    const dataDir = indexRoot()
    await mkdir(dataDir, { recursive: true })
    await writeFile(
      join(dataDir, 'debug.log'),
      `[${new Date().toISOString()}] ${message}\n`,
      { flag: 'a' }
    )
  } catch {
    // 部署环境可能禁止写入诊断日志。
  }
}

/** 一个会话内出现的附件引用(可能是多张图纸)。 */
function attachmentIndexPath(sessionId: string) {
  return join(indexRoot(), 'attachments', `${sessionId}.json`)
}

async function readJsonOrEmpty(filePath: string): Promise<FileAttachmentRef[]> {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('Invalid attachment index')
    return parsed as FileAttachmentRef[]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** 返回该会话已登记的图纸引用。尚无索引时返回空数组。 */
export function readAttachmentIndex(
  sessionId: string
): Promise<FileAttachmentRef[]> {
  return readJsonOrEmpty(attachmentIndexPath(sessionId))
}

/** Read an indexed upload with the same byte budget for preview, tasks and archiving. */
export async function acapReadAttachment(
  ctx: DshHostContext,
  ref: FileAttachmentRef,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  if (ref.bytes !== undefined && ref.bytes > acapMaxDrawingBytes)
    throw new VaultError('size-limit', 'Drawing too large')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of ctx.attachments.readFileStream(ref, signal)) {
    signal?.throwIfAborted()
    size += Buffer.byteLength(chunk)
    if (size > acapMaxDrawingBytes)
      throw new VaultError('size-limit', 'Drawing too large')
    if (ref.bytes !== undefined && size > ref.bytes)
      throw new VaultError('conflict', 'Attachment size changed')
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  signal?.throwIfAborted()
  if (ref.bytes !== undefined && size !== ref.bytes)
    throw new VaultError('conflict', 'Attachment size changed')
  return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size)
}

/** 用户消息中的文件块形状。 */
interface MessageBlock {
  type?: string
  attachment?: { attachmentId?: string; name?: string; bytes?: number }
  text?: unknown
}

/** 从用户消息提取附件和带引号的 Windows 图纸路径。 */
function drawingRefs(content: MessageBlock[]): FileAttachmentRef[] {
  const refs: FileAttachmentRef[] = []
  for (const block of content) {
    if (
      block &&
      block.type === 'file' &&
      block.attachment &&
      /\.(dwg|dxf)$/i.test(block.attachment.name || '')
    ) {
      refs.push({
        attachmentId: block.attachment.attachmentId ?? '',
        name: block.attachment.name ?? '',
        bytes: block.attachment.bytes
      })
    }
    if (block?.type === 'text' && typeof block.text === 'string') {
      // DSH 把上下文引用作为一行 Markdown 引用发送。JSON 中的路径已由
      // 原图索引提供,跳过它以免把转义后的路径误登记为另一张图纸。
      const text = block.text.replace(
        /^\s*>\s*\{"type":"cad-context\/v1",[^\r\n]*$/gm,
        ''
      )
      for (const match of text.matchAll(
        /@?"([A-Za-z]:[\\/][^"\r\n]+\.(?:dwg|dxf))"/gi
      )) {
        const path = match[1]
        const name = path.split(/[\\/]/).pop()
        refs.push({
          attachmentId: `local:${createHash('sha256').update(path).digest('hex')}`,
          name: name ?? path,
          path
        })
      }
    }
  }
  return refs
}

/** 保留既有记录的顺序,只登记首次出现的附件 ID。 */
async function mergeAttachments(sessionId: string, refs: FileAttachmentRef[]) {
  const existing = await readAttachmentIndex(sessionId)
  const previousCount = existing.length
  const seen = new Set(existing.map(ref => ref.attachmentId))
  for (const ref of refs) {
    if (seen.has(ref.attachmentId)) continue
    existing.push(ref)
    seen.add(ref.attachmentId)
  }
  if (existing.length === previousCount) return
  await writeJsonAtomically(attachmentIndexPath(sessionId), existing)
  void debugLog(
    `attachment index written session=${sessionId} count=${existing.length}`
  )
}

/** 同会话的写入按消息到达顺序执行,不同会话可独立更新。 */
export function observeAttachments(ctx: DshHostContext) {
  const attachmentWrites = new Map<string, Promise<void>>()
  const lifetime = new AbortController()
  const { signal } = lifetime
  ctx.effect(() => () => lifetime.abort())
  ctx.on('session/event', (session: HostSession, event: HostSessionEvent) => {
    if (signal.aborted || event?.type !== 'user/message') return
    const message = event.data
    if (message?.source?.kind !== 'user') return
    const content = message?.content
    if (!Array.isArray(content)) return
    const refs = drawingRefs(content as MessageBlock[])
    if (refs.length === 0) return
    void debugLog(`session/event type=${event.type} session=${session.id}`)
    // DSH user-rpc omits the principal only for the owner.
    const peer = { principal: message.source.principal ?? { kind: 'owner' } }
    // 同一个会话连续上传时,串行合并索引,避免后一次写入抹掉前一次。
    const previous = attachmentWrites.get(session.id) ?? Promise.resolve()
    const write = previous
      .then(async () => {
        if (signal.aborted) return
        await mergeAttachments(session.id, refs)
        const uploads = new Map<string, FileAttachmentRef>()
        for (const ref of refs)
          if (!ref.path && ref.attachmentId && !uploads.has(ref.attachmentId))
            uploads.set(ref.attachmentId, ref)
        if (!uploads.size) return
        // The session index enables preview. Publishing a copy additionally
        // requires workspace write access, even for an automatic upload.
        const scope = await authorize(ctx, peer, session.id, true)
        for (const ref of uploads.values()) {
          try {
            const bytes = await acapReadAttachment(ctx, ref, signal)
            const current = await authorize(ctx, peer, session.id, true)
            if (
              signal.aborted ||
              current.workspaceId !== scope.workspaceId ||
              current.workspaceRoot !== scope.workspaceRoot
            )
              return
            await inWorkspace(scope.workspaceId, () =>
              publishWorkspaceDrawing({
                root: scope.workspaceRoot,
                sessionId: session.id,
                name: ref.name,
                attachmentId: ref.attachmentId,
                requestId: ref.attachmentId,
                bytes
              })
            )
          } catch (error) {
            if (
              signal.aborted ||
              (error instanceof VaultError && error.code === 'forbidden')
            )
              return
            console.warn('[et-dsh] attachment archive:', error)
          }
        }
      })
      .catch(error => {
        if (
          signal.aborted ||
          (error instanceof VaultError && error.code === 'forbidden')
        )
          return
        console.warn('[et-dsh] attachment index write failed', error)
        void debugLog(
          `attachment index write failed: ${error?.message ?? error}`
        )
      })
    attachmentWrites.set(session.id, write)
    void write.finally(() => {
      if (attachmentWrites.get(session.id) === write)
        attachmentWrites.delete(session.id)
    })
    return write
  })
}
