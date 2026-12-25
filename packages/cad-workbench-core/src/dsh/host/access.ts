/** 将宿主认证的调用方与会话、工作区绑定。 */
import { acapMaxDrawingBytes } from './limits.js'
import type { DshHostContext, Peer } from './types.js'
import { VaultError } from './storage.js'

/** 通过宿主工作区注册表确定会话归属,兼容工作目录已切换的会话。 */
export async function workspaceOf(
  ctx: DshHostContext,
  sessionId: string,
  knownRoot?: string
) {
  const workspace = ctx.workspaceRegistry
    .list()
    .find(item => item.sessionIds.includes(sessionId))
  if (workspace) return workspace.id
  const root =
    knownRoot ?? (await ctx.workspaceFiles.scopeOf(sessionId))?.workspaceRoot
  return root
    ? ((await ctx.workspaceRegistry.resolveByPath(root))?.id ?? null)
    : null
}

export async function authorize(
  ctx: DshHostContext,
  peer: Peer | undefined,
  sessionId: string | null | undefined,
  write = false
) {
  if (
    !peer?.principal ||
    typeof sessionId !== 'string' ||
    !sessionId ||
    sessionId.trim() !== sessionId ||
    /[\\/\0]/.test(sessionId)
  )
    throw new VaultError('forbidden', 'Session access required')
  const allowed = (action: string, resources: unknown[]) =>
    ctx.remoteAccess.decide({
      principal: peer.principal,
      action,
      resources
    }).kind === 'allow'
  if (
    !allowed(write ? 'session/prompt' : 'session/events', [
      { kind: 'session', id: sessionId }
    ])
  )
    throw new VaultError('forbidden', 'Session access denied')
  const scope = await ctx.workspaceFiles.scopeOf(sessionId)
  if (!scope?.workspaceRoot || scope.sessionId !== sessionId)
    throw new VaultError('forbidden', 'Unknown session')
  const workspaceId = await workspaceOf(ctx, sessionId, scope.workspaceRoot)
  if (
    !workspaceId ||
    !allowed(write ? 'etCad/write' : 'etCad/read', [
      { kind: 'workspace', id: workspaceId }
    ])
  )
    throw new VaultError('forbidden', 'Workspace access denied')
  return { ...scope, workspaceId }
}

/** 通过宿主文件服务分段读取,避免路径逃逸及拼接不同版本。 */
export async function readScopedFile(
  ctx: DshHostContext,
  peer: Peer | undefined,
  sessionId: string,
  path: string,
  signal?: AbortSignal
) {
  const scope = await authorize(ctx, peer, sessionId)
  const parts: Buffer[] = []
  let offset = 0
  let version: string | undefined
  let expected: number | undefined
  for (;;) {
    signal?.throwIfAborted()
    const part = await ctx.typertGateway.invoke({
      peer,
      namespace: 'workspaceFiles',
      method: 'readBytes',
      args: {
        workspaceFileScopeId: scope.sessionId,
        path,
        options: { range: { offset } }
      },
      signal
    })
    signal?.throwIfAborted()
    if (!offset) {
      expected = part.bytes
      version = part.version
    }
    const end = offset + part.data.length
    if (
      end > acapMaxDrawingBytes ||
      (expected !== undefined && expected > acapMaxDrawingBytes)
    )
      throw new VaultError('size-limit', 'Drawing too large')
    if (
      part.offset !== offset ||
      version !== part.version ||
      expected !== part.bytes ||
      (expected !== undefined &&
        (part.eof ? end !== expected : end >= expected)) ||
      (!part.eof && !part.data.length)
    )
      throw new VaultError('conflict', 'File changed during read')
    offset = end
    parts.push(Buffer.from(part.data))
    if (part.eof)
      return parts.length === 1 ? parts[0] : Buffer.concat(parts, offset)
  }
}
