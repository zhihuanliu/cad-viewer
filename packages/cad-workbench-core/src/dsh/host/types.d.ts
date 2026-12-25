/**
 * DSH Host 侧插件的服务接口子集。
 *
 * 插件安装后运行在 profile 的 node_modules 上下文,拿不到 DSH 内 asar 里
 * 私有包的运行时类型。这里只声明本插件实际用到的服务面,避免引入 DSH 私有依赖。
 */

/** 会话附件引用(索引文件里持久化的形状)。 */
export interface FileAttachmentRef {
  attachmentId: string
  name: string
  /** 附件字节数(索引登记时记录,读取时不保证一致)。 */
  bytes?: number
  /** 本地路径(引号引用的 Windows 图纸)或工作区绝对路径。 */
  path?: string
}

/** DSH webServer 路由注册表项。prefix 路由按 pathname 前缀匹配。 */
export interface ServerRouteRegistration {
  kind: string
  path: string
  /** Response 风格路由(request + peer)。 */
  resource?: (
    request: Request,
    peer?: Peer,
    payload?: unknown
  ) => Response | Promise<Response>
  /** Node http 风格路由(req + res + peer)。 */
  handler?: (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    peer?: Peer
  ) => void | Promise<void>
}

/** 发起请求的已认证调用方。 */
export interface Peer {
  principal: { kind: string }
}

/** 权限判定结果。 */
export interface AccessDecision {
  kind: 'allow' | 'deny'
}

/** 会话所属工作区。 */
export interface WorkspaceScope {
  sessionId: string
  workspaceRoot: string
}

/** 分段文件片段(Host 网关 typertGateway 的返回值)。 */
export interface FilePart {
  offset: number
  version?: string
  data: Uint8Array
  eof: boolean
  absolutePath?: string
  bytes?: number
}

/** 会话事件里的会话对象。 */
export interface HostSession {
  header?: { origin?: string; parentSession?: string }
  id: string
}

/** 会话事件(其中 user/message 携带消息内容)。 */
export interface HostSessionEvent {
  type?: string
  data?: {
    turn?: number
    reason?: { kind: string }
    source?: { kind?: string; principal?: Peer['principal'] }
    content?: unknown
  }
}

/**
 * Host 插件上下文的最小面:覆盖 index 与 host/* 用到的全部服务。
 * Cordis/DH 在 apply(ctx) 时注入这些服务,测试用 mock 满足同一形状。
 */
export interface DshHostContext {
  inject?(
    services: ['skills'],
    callback: (ctx: DshSkillContext) => void
  ): unknown
  /** 注册可由插件卸载时自动注销的副作用。 */
  effect<T>(callback: () => T, name?: string): T
  /** 订阅会话事件。 */
  on<A extends unknown[]>(name: string, handler: (...args: A) => void): void
  webServer: {
    register(route: ServerRouteRegistration): void | (() => void)
  }
  agents?: {
    get(id: string):
      | {
          session: HostSession
          cancel(
            cause: { kind: 'hook'; reason: string },
            options: { keepInbox: true }
          ): void
        }
      | undefined
  }
  tools?: { register(tool: import('./sdk.js').AcApTool): () => void }
  get?(
    name: 'approval'
  ): { request(payload: Record<string, unknown>): Promise<string> } | undefined
  attachments: {
    saveImages(
      input: { data: Uint8Array; mediaType: string }[]
    ): Promise<unknown[]>
    readFileStream(
      ref: FileAttachmentRef,
      signal?: AbortSignal
    ): AsyncIterable<Buffer | Uint8Array | string>
  }
  workspaceRegistry: {
    list(): Array<{ id: string; sessionIds: string[] }>
    resolveByPath(path: string): Promise<{ id: string } | undefined>
  }
  workspaceFiles: {
    scopeOf(sessionId: string): Promise<WorkspaceScope | undefined>
  }
  remoteAccess: {
    decide(input: {
      principal: Peer['principal']
      action: string
      resources: unknown[]
    }): AccessDecision
  }
  /**
   * 分段读取工作区文件(与 client 侧 readBytes 对应的 Host 网关)。
   * 名字沿用 Host 侧实际注入的服务名。
   */
  /**
   * 分段读取工作区文件(与 client 侧 readBytes 对应的 Host 网关)。
   * 名字沿用 Host 侧实际注入的服务名。
   */
  typertGateway: {
    invoke(input: {
      peer?: Peer
      namespace: string
      method: string
      args: Record<string, unknown>
      signal?: AbortSignal
    }): Promise<FilePart>
  }
}

export interface DshSkillRegistration {
  name: string
  description: string
  content: string
  source: 'bundled'
  path?: string
  resourceBase?: { kind: 'directory'; path: string }
  invocation?: { modelInvocable: boolean; userInvocable: boolean }
}
export interface DshSkillService {
  register(skill: DshSkillRegistration): () => void
}
export interface DshSkillContext {
  skills: DshSkillService
  effect<T>(callback: () => T, name?: string): T
}
