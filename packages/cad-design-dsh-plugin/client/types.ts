export type FrameRequest = import('../frame-requests.js').FrameRequest
export type ContextRequest = import('../frame-requests.js').ContextRequest

export type TaskSummary = NonNullable<
  Awaited<ReturnType<typeof import('../host/vault.js').getTask>>
>
export type TaskRecord = Required<TaskSummary>
export type Candidate = TaskRecord['rounds'][number]['candidates'][number]
export type RegisteredDrawing = ReturnType<
  typeof import('../host/vault.js').publicDrawing
>
export type VersionComparison = Awaited<
  ReturnType<typeof import('../host/vault.js').compareVersions>
>
export type TaskStatus =
  | string
  | { key: string; params: Record<string, unknown> }
  | null
export type PreviewState = {
  groups: {
    groupId: string
    intent: string
    label: string
    accepted: boolean
  }[]
  failed: { error: string }[]
}
export interface ReactLike {
  createElement: (
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => void
  useRef: <T>(initial: T) => { current: T }
  useState: <T>(initial: T) => [T, (next: T | ((prev: T) => T)) => void]
}

/** 会话附件引用(与 Host 索引一致)。 */
export interface AttachmentItem extends Drawing {
  bytes?: number
}

/** 查看器 iframe 发回的上下文状态。 */
export interface CadMessage {
  target?: 'chat'|'review'
  resultId?: string
  summary?: string
  file?: File
  task?: TaskRecord
  quoteId?: string
  readOnly?: boolean
  dirty?: boolean
  fingerprint?: string
  number?: number
  reviewReady?: boolean
  taskId?: string
  draftRevision?: string
  snapshotId?: string
  snapshotBytes?: string
  snapshotGzip?: string
  wholeDrawing?: boolean
  snapshotUrl?: string
  drawingId?: string
  units?: number
  currentLayer?: string
  type?: string
  openRequestId?: number
  requestId?: number
  attachmentId?: string
  name?: string
  bytes?: ArrayBuffer
  kind?: string
  revision?: number
  bboxWcs?: number[]
  pointWcs?: number[]
  objectIds?: string[]
  paperSpace?: boolean
  hasBounds?: boolean
  hasPoint?: boolean
  entityCount?: number
  purpose?: string
  ok?: boolean
  state?: PreviewState
  reason?: string
  deliveryPath?: string
  version?: number
  tooMany?: boolean
}

/** 侧栏面板收到的导航信息。 */
export interface Navigation {
  contentId?: string
  navigation?: {
    address?: string
    params?: {
      name?: string
      requestId?: string
      quoteText?: string
      draftId?: string
      sessionId?: string
    }
  }
}

/** 传给 DrawingPanel 的扁平导航(含回退后的 address)。 */
export interface PanelNavigation {
  address?: string
  params?: {
    name?: string
    requestId?: string
    draftId?: string
    sessionId?: string
  }
}

/** 已打开/待打开的本地图纸(draft 或工作区引用)。 */
export interface Drawing {
  attachmentId: string
  name: string
  path?: string
  workspace?: boolean
  drawingId?: string
}

/** 草稿写入接口(缺省时“加入聊天”按钮不可用)。 */
export interface InputActions {
  insertQuote: (text: string, summary?: unknown) => boolean
  submit?: () => void
}

export interface PanelProps {
  workbench?: boolean
  sessionId: string
  navigation: PanelNavigation
  quoteDraft?: string
  sendingDraft?: string
  stop?: () => void
  inputActions?: InputActions
  draftFile?: { name: string; size?: number }
  readWorkspaceFile?: (
    sessionId: string,
    path: string,
    signal: AbortSignal
  ) => Promise<{
    absolutePath: string
    version: string
    bytes: ArrayBuffer
  }>
  t: (key: string, params?: Record<string, unknown>) => string
  useTabInfo?: () => { tab: Navigation }
  useInput?: <T>(select: (state: unknown) => T) => T
}
