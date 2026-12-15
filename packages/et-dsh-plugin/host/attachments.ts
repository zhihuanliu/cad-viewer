/** 持久化会话图纸索引,供附件列表与字节路由共用。 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { workspaceOf } from './access.js'
import { inWorkspace, publishWorkspaceDrawing } from './vault.js'

import type {
  DshHostContext,
  FileAttachmentRef,
  HostSession,
  HostSessionEvent
} from './types.js'

/**
 * DSH home 目录。DSH runtime 会设置 DSH_HOME 环境变量;没有时退回
 * 平台默认 ~/.dsh(与 @deepseek-ai/dsh-home-paths 的优先级一致)。
 * 不直接 import '@deepseek-ai/dsh-home-paths':插件安装到 profile 后运行在
 * profile 的 node_modules 上下文,无法解析 asar 内的 DSH 私有包。
 */
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

const dataDir = join(DSH_HOME, 'et-cad')

/** 诊断记录只含事件类型、会话与索引统计,写日志失败不影响读图。 */
async function debugLog(message: string) {
  try {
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
  return join(dataDir, 'attachments', `${sessionId}.json`)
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

async function writeIndex(filePath: string, refs: FileAttachmentRef[]) {
  await mkdir(dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, JSON.stringify(refs, null, 2), 'utf8')
    // 路由可能在登记过程中读取索引，替换前保留完整的旧文件。
    await rename(temporaryPath, filePath)
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
    throw error
  }
}

/** 返回该会话已登记的图纸引用。尚无索引时返回空数组。 */
export function readAttachmentIndex(
  sessionId: string
): Promise<FileAttachmentRef[]> {
  return readJsonOrEmpty(attachmentIndexPath(sessionId))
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
  const seen = new Set(existing.map(ref => ref.attachmentId))
  for (const ref of refs) {
    if (seen.has(ref.attachmentId)) continue
    existing.push(ref)
    seen.add(ref.attachmentId)
  }
  await writeIndex(attachmentIndexPath(sessionId), existing)
  void debugLog(
    `attachment index written session=${sessionId} count=${existing.length}`
  )
}

/** 同会话的写入按消息到达顺序执行,不同会话可独立更新。 */
export function observeAttachments(ctx: DshHostContext) {
  const attachmentWrites = new Map<string, Promise<void>>()
  ctx.on('session/event', (session: HostSession, event: HostSessionEvent) => {
    void debugLog(`session/event type=${event?.type} session=${session?.id}`)
    if (!event || event.type !== 'user/message') return
    const message = event.data
    if (message?.source?.kind !== 'user') return
    const content = message?.content
    if (!Array.isArray(content)) return
    const refs = drawingRefs(content as MessageBlock[])
    if (refs.length === 0) return
    // 同一个会话连续上传时,串行合并索引,避免后一次写入抹掉前一次。
    const previous = attachmentWrites.get(session.id) ?? Promise.resolve()
    const write = previous
      .then(async () => {
        await mergeAttachments(session.id, refs)
        const uploads = refs.filter(ref => !ref.path && ref.attachmentId)
        if (!uploads.length) return
        const scope = await ctx.workspaceFiles.scopeOf(session.id)
        const workspaceId = await workspaceOf(ctx, session.id)
        if (!scope || !workspaceId) return
        for (const ref of uploads) {
          try {
            const chunks: Buffer[] = []
            let size = 0
            for await (const chunk of ctx.attachments.readFileStream(ref)) {
              const part = Buffer.from(chunk)
              size += part.length
              if (size > 128 * 1024 * 1024)
                throw new Error('Attachment too large')
              chunks.push(part)
            }
            await inWorkspace(workspaceId, () =>
              publishWorkspaceDrawing({
                root: scope.workspaceRoot,
                sessionId: session.id,
                name: ref.name,
                attachmentId: ref.attachmentId,
                requestId: ref.attachmentId,
                bytes: Buffer.concat(chunks)
              })
            )
          } catch (error) {
            console.warn('[et-dsh] attachment archive:', error)
          }
        }
      })
      .catch(error => {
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
