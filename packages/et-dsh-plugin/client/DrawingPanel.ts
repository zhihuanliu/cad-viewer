import { apiRequest, decode, resourcePath } from './api.js'
import panelStyles from './panel.css'
import { insertSnapshotQuote, snapshotContent } from './selection.js'
import type {
  AttachmentItem,
  CadMessage,
  Candidate,
  ContextRequest,
  Drawing,
  FrameRequest,
  PanelProps,
  PreviewState,
  ReactLike,
  RegisteredDrawing,
  TaskRecord,
  TaskStatus,
  TaskSummary,
  VersionComparison
} from './types.js'

/** Build the sidebar with the host React runtime so hooks use the same dispatcher. */
export function acuiCreateDrawingPanel(
  { createElement: h, useRef, useState, useEffect }: ReactLike,
  routeRoot: string
) {
  // 状态占位符插值：{version}、{label} 等。
  function interpolate(template: string, values: Record<string, unknown>) {
    return Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
      template
    )
  }
  /** 不可变版本文档的查看器内身份（客户端按此身份与任务绑定对齐）。 */
  function versionAttachmentId(drawingId: string, version: number) {
    return `version:${drawingId}:${version}`
  }

  /** 每个对比窗口只从已授权的同源文件地址打开一张不可变图纸。 */
  function ReviewPane({
    sessionId,
    source,
    name,
    onOpened,
    t
  }: {
    sessionId: string
    source: string
    name: string
    onOpened?: () => void
    t: PanelProps['t']
  }) {
    const frame = useRef<HTMLIFrameElement | null>(null)
    const callback = useRef(onOpened)
    callback.current = onOpened
    const [failure, setFailure] = useState(false)
    useEffect(() => {
      const controller = new AbortController()
      async function receive(event: MessageEvent) {
        if (
          event.source !== frame.current?.contentWindow ||
          event.origin !== window.location.origin
        )
          return
        if (event.data?.type === 'cad.opened') {
          callback.current?.()
          return
        }
        if (event.data?.type === 'cad.open-failed') {
          setFailure(true)
          return
        }
        if (event.data?.type !== 'cad.ready') return
        try {
          const res = await fetch(source, { signal: controller.signal })
          if (!res.ok) throw new Error(String(res.status))
          const bytes = await res.arrayBuffer()
          frame.current?.contentWindow?.postMessage(
            {
              type: 'cad.open',
              requestId: 1,
              attachmentId: source,
              name,
              bytes
            },
            window.location.origin,
            [bytes]
          )
        } catch {
          if (!controller.signal.aborted) setFailure(true)
        }
      }
      window.addEventListener('message', receive)
      return () => {
        controller.abort()
        window.removeEventListener('message', receive)
      }
    }, [source, name])
    return h(
      'section',
      { style: { minWidth: 0 } },
      name,
      failure ? t('openFailed') : null,
      h('iframe', {
        ref: frame,
        title: name,
        src: routeRoot + '/viewer/?session=' + encodeURIComponent(sessionId),
        style: { width: '100%', height: '320px', border: 0 }
      })
    )
  }
  /** 将任务绑定到当前聊天，协调独立的审阅窗口与修改预览。 */
  function DrawingPanel({
    sessionId,
    navigation,
    inputActions,
    draftFile,
    readWorkspaceFile,
    t
  }: PanelProps) {
    const frame = useRef<HTMLIFrameElement | null>(null)
    const sequence = useRef(0)
    const handled = useRef<string | undefined>(undefined)
    const latestContext = useRef<CadMessage | null>(null)
    const pendingContext = useRef<{
      request: ContextRequest
      source: Drawing
      purpose?: string
      taskId?: string
      baselineVersion?: number
      automaticName?: string
    } | null>(null)
    const contextTimeout = useRef<number | undefined>(undefined)
    const addToChatRef = useRef<((kind: string) => void) | null>(null)
    const indexedAttachments = useRef<AttachmentItem[]>([])
    const workspaceRead = useRef<AbortController | null>(null)
    const localDrawings = useRef(new Map<string, Drawing>())
    const [attachments, setAttachments] = useState<AttachmentItem[]>([])
    const addPurposeRef = useRef<
      ((purpose: string, kind: string) => void) | null
    >(null)
    const versionDrawings = useRef(new Map<string, Drawing>())
    const taskRef = useRef<TaskRecord | null>(null)
    const pendingTaskOpen = useRef<{
      requestId: number
      task: TaskRecord
      attachmentId: string
    } | null>(null)
    const pendingPreview = useRef<{
      requestId: number
      candidate: Candidate
      ready?: boolean
    } | null>(null)
    const [preview, setPreview] = useState<
      (PreviewState & { candidateId: string; attachmentId?: string }) | null
    >(null)
    const [ready, setReady] = useState(false)
    const [panel, setPanel] = useState<'files' | 'ai' | null>(null)
    const [query, setQuery] = useState('')
    const [manualActive, setManualActive] = useState(false)
    useEffect(() => {
      const element = frame.current
      if (!element || !ready || typeof MutationObserver === 'undefined') return
      const sync = () => {
        const style = getComputedStyle(element)
        const colors = Object.fromEntries(
          [
            'bg-base',
            'label-primary',
            'label-secondary',
            'border-l2',
            'accent-primary'
          ].map(key => [
            key,
            style.getPropertyValue('--dsw-alias-' + key).trim()
          ])
        )
        const probe = document.createElement('span')
        probe.style.color = colors['bg-base'] || 'Canvas'
        element.parentElement?.append(probe)
        const rgb = getComputedStyle(probe)
          .color.match(/\d+/g)
          ?.slice(0, 3)
          .map(Number)
        probe.remove()
        const dark = rgb
          ? rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 < 128
          : matchMedia('(prefers-color-scheme: dark)').matches
        element.contentWindow?.postMessage(
          { type: 'cad.theme', theme: dark ? 'dark' : 'light', colors },
          window.location.origin
        )
      }
      const observer = new MutationObserver(sync)
      for (
        let node: HTMLElement | null = element.parentElement;
        node;
        node = node.parentElement
      )
        observer.observe(node, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-theme']
        })
      const media = matchMedia('(prefers-color-scheme: dark)')
      media.addEventListener('change', sync)
      sync()
      return () => {
        observer.disconnect()
        media.removeEventListener('change', sync)
      }
    }, [ready, sessionId])
    const [status, setStatus] = useState<string | null>('loadingViewer')
    const [listFailed, setListFailed] = useState(false)
    const [cadContext, setCadContext] = useState<CadMessage | null>(null)
    const [contextStatus, setContextStatus] = useState<string | null>(null)
    const [automaticName, setAutomaticName] = useState<string | null>(null)
    const [task, setTask] = useState<TaskRecord | null>(null)
    const [sessionTasks, setSessionTasks] = useState<TaskSummary[]>([])
    const [drawings, setDrawings] = useState<RegisteredDrawing[]>([])
    const [taskStatus, setTaskStatus] = useState<TaskStatus>(null)
    const [comparison, setComparison] = useState<VersionComparison | null>(null)
    const [wholeReview, setWholeReview] = useState<{
      id: string
      ready: boolean
    } | null>(null)
    const [compareBase, setCompareBase] = useState<number | null>(null)
    const origin = window.location.origin
    const path = resourcePath(navigation.address, sessionId)
    const indexedId = path
      ? attachments.find(
          item =>
            item.path?.replaceAll('\\', '/') === path.replaceAll('\\', '/')
        )?.attachmentId
      : undefined
    const name = navigation.params?.name
    const intent = path
      ? navigation.address
      : (navigation.params?.requestId ?? name)
    const active =
      localDrawings.current.get(cadContext?.attachmentId ?? '') ??
      attachments.find(
        item => item.attachmentId === cadContext?.attachmentId
      ) ??
      versionDrawings.current.get(cadContext?.attachmentId ?? '')
    const taskSourceReady =
      !!active &&
      (!!active.workspace ||
        !!active.drawingId ||
        attachments.some(item => item.attachmentId === active.attachmentId))
    const ambiguous =
      (automaticName !== null &&
        attachments.filter(item => item.name === automaticName).length > 1) ||
      false
    const sourceReady =
      !!active &&
      !ambiguous &&
      status !== 'opening' &&
      status !== 'openFailed' &&
      status !== 'waitingForAttachment' &&
      status !== 'duplicateName'
    const openStatus =
      listFailed && !path && !navigation.params?.draftId
        ? 'listFailed'
        : ambiguous
          ? 'duplicateName'
          : status

    /** 向查看器 iframe 发消息。iframe 未就绪时挂起到队列,cad.ready 后补发,避免裸 postMessage 抛错。 */
    const queuedFrames = useRef<FrameRequest[]>([])
    function sendFrame(message: FrameRequest, transfer?: Transferable[]) {
      const contentWindow = frame.current?.contentWindow
      if (contentWindow) {
        try {
          if (transfer?.length)
            contentWindow.postMessage(message, origin, transfer)
          else contentWindow.postMessage(message, origin)
          return true
        } catch {
          // 跨源异常(如查看器尚未完成加载),落入队列等待 cad.ready。
        }
      }
      if (message.type === 'cad.open') {
        // 打开请求带二进制,未就绪时无法可靠补发,交由下一次打开请求处理。
        return false
      }
      queuedFrames.current.push(message)
      return false
    }

    function open(attachment: Drawing, bytes?: ArrayBuffer) {
      if (bytes) localDrawings.current.set(attachment.attachmentId, attachment)
      else localDrawings.current.delete(attachment.attachmentId)
      window.clearTimeout(contextTimeout.current)
      pendingContext.current = null
      latestContext.current = null
      setCadContext(null)
      setContextStatus(null)
      setStatus('opening')
      sendFrame(
        {
          type: 'cad.open',
          requestId: ++sequence.current,
          attachmentId: attachment.attachmentId,
          name: attachment.name,
          manualEditing: true,
          path: attachment.path,
          bytes
        },
        bytes ? [bytes] : undefined
      )
    }

    function addToChat(kind: string, purpose?: string) {
      const bound = taskRef.current
      if (purpose && !bound) return
      if (!inputActions?.insertQuote) {
        setContextStatus('draftUnavailable')
        return
      }
      const revision = cadContext?.revision
      if (
        !sourceReady ||
        !active ||
        revision === undefined ||
        pendingContext.current
      )
        return
      const request: ContextRequest = {
        type: 'cad.context-request',
        requestId: ++sequence.current,
        attachmentId: active.attachmentId,
        revision,
        kind
      }
      pendingContext.current = {
        request,
        source: active,
        automaticName: automaticName ?? undefined,
        purpose,
        taskId: bound?.taskId,
        baselineVersion: bound?.baselineVersion
      }
      setContextStatus('addingContext')
      contextTimeout.current = window.setTimeout(() => {
        pendingContext.current = null
        setContextStatus('contextStale')
      }, 3000)
      sendFrame(request)
    }
    addToChatRef.current = addToChat

    /** 更新任务状态（引用同步给异步回调读取最新值）。 */
    function setTaskBoth(next: TaskRecord | null) {
      taskRef.current = next
      setTask(next)
    }

    /** 状态键或 {key, params} 转展示文案。 */
    function statusText(statusValue: TaskStatus) {
      if (typeof statusValue === 'string') return t(statusValue)
      if (statusValue?.key)
        return interpolate(t(statusValue.key), statusValue.params ?? {})
      return null
    }

    function purposeKey(purpose: string) {
      return purpose === 'target'
        ? 'refTarget'
        : purpose === 'reference'
          ? 'refReference'
          : 'refPreserve'
    }

    /** 与 Viewer 同步任务绑定；requestId 让侧栏知道绑定已生效。 */
    function bindTaskToDoc(taskState: TaskRecord, attachmentId: string) {
      sendFrame({
        type: 'cad.task-state',
        requestId: ++sequence.current,
        taskId: taskState.taskId,
        drawingId: taskState.drawingId,
        baselineVersion: taskState.baselineVersion,
        attachmentId
      })
    }

    async function loadSessionTasks() {
      try {
        const data = await apiRequest(
          `${routeRoot}/tasks?session=${encodeURIComponent(sessionId)}`
        )
        setSessionTasks(data.tasks ?? [])
      } catch {
        // 任务列表加载失败不阻塞预览。
      }
    }

    async function loadDrawings() {
      try {
        const data = await apiRequest(
          routeRoot + '/drawings?session=' + encodeURIComponent(sessionId)
        )
        setDrawings(data.drawings ?? [])
      } catch {
        // 图纸列表加载失败不阻塞预览。
      }
    }

    /** 打开不可变版本文件（用于历史重开、从历史发起任务、重做底稿）。 */
    async function openVersionFile(
      drawingId: string,
      version: number,
      fileName: string
    ) {
      const response = await fetch(
        `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/versions/${version}?session=${encodeURIComponent(sessionId)}`,
        { cache: 'no-store' }
      )
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = await response.arrayBuffer()
      // 原图可能是 DWG，而被采用的历史版本可能已导出为 DXF。
      const encodedName = response.headers
        .get('Content-Disposition')
        ?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
      const drawing = {
        attachmentId: `version:${drawingId}:${version}`,
        name: encodedName ? decode(encodedName) : fileName,
        drawingId
      }
      versionDrawings.current.set(drawing.attachmentId, drawing)
      open(drawing, bytes)
      return drawing.attachmentId
    }

    // 无历史任务时直接绑定当前图纸，有历史时先让用户选择继续或新建。
    const requestStart = useRef(false)
    useEffect(() => {
      if (panel !== 'ai' || !requestStart.current) return
      requestStart.current = false
      if (
        !manualActive &&
        !task &&
        !sessionTasks.length &&
        sourceReady &&
        taskSourceReady &&
        !taskStatus
      )
        void startTask()
    }, [panel])
    async function startTask() {
      if (!inputActions?.insertQuote) {
        setTaskStatus('draftUnavailable')
        return
      }
      setTaskStatus({ key: 'busy', params: {} })
      try {
        let body
        if (active?.drawingId) {
          body = {
            sessionId,
            drawingId: active.drawingId,
            baselineVersion: cadContext?.version,
            requirement: ''
          }
        } else if (active?.workspace && active.path) {
          body = {
            sessionId,
            name: active.name,
            source: { path: active.path }
          }
        } else if (active) {
          body = {
            sessionId,
            name: active.name,
            source: { attachmentId: active.attachmentId }
          }
        } else {
          setTaskStatus('noTask')
          return
        }
        const data = await apiRequest(routeRoot + '/tasks', {
          method: 'POST',
          body: {
            ...body,
            units: cadContext?.units,
            currentLayer: cadContext?.currentLayer
          }
        })
        const created = data.task
        setTaskBoth(created)
        setPreview(null)
        setWholeReview(null)
        setCompareBase(null)
        setComparison(null)
        await Promise.all([loadSessionTasks(), loadDrawings()])
        inputActions.insertQuote(
          JSON.stringify({
            type: 'cad-task/v1',
            taskId: created.taskId,
            drawingId: created.drawingId,
            name: created.name,
            baselineVersion: created.baselineVersion,
            requirement: created.requirement
          }),
          {
            label: `${created.name} · ${t('taskTitle')}`,
            title: created.taskId,
            body: t('baselineBadge', { version: created.baselineVersion })
          }
        )
        setTaskStatus({
          key: 'taskCreated',
          params: { version: created.baselineVersion }
        })
        const versionId = versionAttachmentId(
          created.drawingId,
          created.baselineVersion
        )
        const sameVersion = active.attachmentId === versionId
        if (
          !sameVersion &&
          (active.path || active.drawingId || created.baselineVersion > 1)
        ) {
          // 从版本历史发起：把底稿版本打开成目标文档再绑定。
          await openVersionFile(
            created.drawingId,
            created.baselineVersion,
            created.name
          )
          pendingTaskOpen.current = {
            requestId: sequence.current,
            task: created,
            attachmentId: versionAttachmentId(
              created.drawingId,
              created.baselineVersion
            )
          }
        } else {
          bindTaskToDoc(created, active.attachmentId)
        }
      } catch (error) {
        console.warn('[et-dsh] task create failed', error)
        setTaskStatus(
          error instanceof Error && 'status' in error && error.status === 409
            ? 'adoptConflict'
            : 'contextStale'
        )
      }
    }

    addPurposeRef.current = (purpose, kind) => addToChat(kind, purpose)
    async function saveTaskRef(
      purpose: string,
      payload: Record<string, unknown>,
      detail: string,
      sourceAttachmentId: string
    ) {
      const current = taskRef.current
      if (!current) return
      try {
        const data = await apiRequest(
          `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}/refs`,
          {
            method: 'POST',
            body: {
              sessionId,
              purpose,
              baselineVersion: current.baselineVersion,
              selection: payload,
              sourceAttachmentId,
              label: detail
            }
          }
        )
        if (
          taskRef.current?.taskId === current.taskId &&
          taskRef.current.baselineVersion === current.baselineVersion
        )
          setTaskBoth(data.task)
      } catch (error) {
        console.warn('[et-dsh] ref save failed', error)
        throw error
      }
    }

    function locateRef(ref: TaskRecord['refs'][number]) {
      const current = taskRef.current
      if (!current) return
      const sourceAttachmentId = ref.sourceAttachmentId
      if (
        !sourceAttachmentId ||
        sourceAttachmentId !== cadContext?.attachmentId
      ) {
        setTaskStatus('locateHint')
        return
      }
      sendFrame({
        type: 'cad.locate-ref',
        requestId: ++sequence.current,
        attachmentId: sourceAttachmentId,
        selection: ref.selection
      })
    }

    /** 采用候选：整图候选直接采用；结构化候选由 Viewer 导出字节后调用。 */
    function versionPane(record: { version: number; fileName: string }) {
      if (!task) return null
      const source =
        routeRoot +
        '/drawings/' +
        task.drawingId +
        '/versions/' +
        record.version +
        '?session=' +
        encodeURIComponent(sessionId)
      return h(ReviewPane, {
        key: source,
        sessionId,
        source,
        name: record.fileName,
        t
      })
    }
    async function adoptCandidate(candidate: Candidate) {
      const current = taskRef.current
      if (!current) return
      if (
        current.lockedObjectIds.length ||
        current.refs.some(ref => ref.purpose === 'preserve')
      ) {
        setTaskStatus('protectedDrawing')
        return
      }
      setTaskStatus({ key: 'busy', params: {} })
      try {
        const body = { sessionId, candidateId: candidate.candidateId }
        const data = await apiRequest(
          `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}/adopt`,
          { method: 'POST', body }
        )
        const version = data.version
        await Promise.all([
          loadSessionTasks(),
          loadDrawings(),
          refreshTaskAfterAdopt(current.taskId)
        ])
        setTaskStatus({
          key: 'adoptOk',
          params: { version: version.version }
        })
        if (inputActions?.insertQuote && version.deliveryPath) {
          inputActions.insertQuote(`@"${version.deliveryPath}"`, {
            label: `${current.name} V${version.version}`,
            title: version.deliveryPath,
            body: `V${version.version}`
          })
        }
      } catch (error) {
        console.warn('[et-dsh] adoption failed', error)
        setTaskStatus(
          error instanceof Error && 'status' in error && error.status === 409
            ? { key: 'adoptConflict', params: {} }
            : 'contextStale'
        )
        await loadDrawings()
      }
    }

    async function refreshTaskAfterAdopt(taskId?: string) {
      if (!taskId) return
      try {
        const data = await apiRequest(
          `${routeRoot}/tasks/${encodeURIComponent(taskId)}?session=${encodeURIComponent(sessionId)}`
        )
        if (taskRef.current?.taskId === taskId) setTaskBoth(data.task)
      } catch {
        // 采用结果已在 adopt 响应中体现。
      }
    }

    /** 基于新版本重做：更新任务底稿并打开新底稿。 */
    async function rebaseTaskTo(version: number) {
      const current = taskRef.current
      if (!current) return
      if (
        (current.refs.length || current.lockedObjectIds.length) &&
        !window.confirm(t('confirmRebase'))
      )
        return
      setTaskStatus({ key: 'busy', params: {} })
      try {
        const data = await apiRequest(
          `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}/rebase`,
          { method: 'POST', body: { sessionId, baselineVersion: version } }
        )
        setTaskBoth(data.task)
        setTaskStatus({ key: 'rebasedOk', params: { version } })
        await openVersionFile(current.drawingId, version, current.name)
        pendingTaskOpen.current = {
          requestId: sequence.current,
          task: data.task,
          attachmentId: versionAttachmentId(current.drawingId, version)
        }
      } catch (error) {
        console.warn('[et-dsh] rebase failed', error)
        setTaskStatus('contextStale')
      }
    }

    /** 恢复某版本内容为新版本，保留此后交付记录。 */
    async function restoreVersionOf(version: number) {
      const current = taskRef.current
      const drawingId =
        current?.drawingId ?? comparison?.drawingId ?? drawings[0]?.drawingId
      if (!drawingId) return
      setTaskStatus({ key: 'busy', params: {} })
      try {
        const data = await apiRequest(
          `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/restore`,
          { method: 'POST', body: { sessionId, version } }
        )
        await loadDrawings()
        setTaskStatus({
          key: 'restoreOk',
          params: { from: version, to: data.version.version }
        })
      } catch (error) {
        console.warn('[et-dsh] restore failed', error)
        setTaskStatus('contextStale')
      }
    }

    /** 两版对比：整图候选只有版本与摘要信息，结构化版才有对象级 diff。 */
    async function compareTo(from: number, to: number) {
      const current = taskRef.current
      const drawingId = current?.drawingId ?? drawings[0]?.drawingId
      if (!drawingId) return
      try {
        const data = await apiRequest(
          `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/compare?session=${encodeURIComponent(sessionId)}&from=${from}&to=${to}`
        )
        setComparison(data.comparison)
      } catch (error) {
        console.warn('[et-dsh] compare failed', error)
        setTaskStatus('contextStale')
      }
    }

    /** 打开会话既有任务：以任务底稿为目标文档并绑定。 */
    async function openTask(taskId: string) {
      setTaskStatus({ key: 'busy', params: {} })
      try {
        const data = await apiRequest(
          `${routeRoot}/tasks/${encodeURIComponent(taskId)}?session=${encodeURIComponent(sessionId)}`
        )
        const loaded = data.task
        setTaskBoth(loaded)
        setComparison(null)
        setPreview(null)
        await openVersionFile(
          loaded.drawingId,
          loaded.baselineVersion,
          loaded.name
        )
        pendingTaskOpen.current = {
          requestId: sequence.current,
          task: loaded,
          attachmentId: versionAttachmentId(
            loaded.drawingId,
            loaded.baselineVersion
          )
        }
        setTaskStatus(null)
      } catch (error) {
        console.warn('[et-dsh] open task failed', error)
        setTaskStatus('contextStale')
      }
    }

    function closeTask() {
      if (pendingPreview.current) closePreview()
      pendingTaskOpen.current = null
      setWholeReview(null)
      setTaskBoth(null)
      setComparison(null)
      setTaskStatus(null)
      setPreview(null)
      sendFrame({
        type: 'cad.task-state',
        requestId: ++sequence.current,
        taskId: null
      })
    }

    /** 结构化候选的隔离预览：在工作副本上打开全部改动组。 */
    function openPreview(candidate: Candidate) {
      const current = taskRef.current
      if (!current || !candidate?.changes?.length) return
      const requestId = ++sequence.current
      pendingPreview.current = {
        requestId,
        candidate
      }
      setTaskStatus({ key: 'busy', params: {} })
      sendFrame({
        type: 'cad.preview-open',
        requestId,
        drawingId: current.drawingId,
        baselineVersion: candidate.baseVersion,
        fileName:
          drawings
            .find(item => item.drawingId === current.drawingId)
            ?.history.find(item => item.version === candidate.baseVersion)
            ?.fileName ?? current.name,
        candidateId: candidate.candidateId,
        changes: candidate.changes,
        acceptedGroupIds: candidate.changes.map(group => group.groupId)
      })
    }

    /** 逐组取舍：把改动组加入/移出已接受集合，工作副本重算。 */
    function togglePreviewGroup(groupId: string) {
      const pending = pendingPreview.current
      if (!pending || !preview) return
      if (!pending.ready) return
      const accepted = new Set(
        preview.groups
          .filter(group => group.accepted)
          .map(group => group.groupId)
      )
      if (accepted.has(groupId)) accepted.delete(groupId)
      else accepted.add(groupId)
      const acceptedGroupIds = [...accepted]
      const requestId = ++sequence.current
      pendingPreview.current = { ...pending, requestId, ready: false }
      setTaskStatus({ key: 'busy', params: {} })
      sendFrame({
        type: 'cad.preview-apply',
        requestId,
        candidateId: pending.candidate.candidateId,
        acceptedGroupIds
      })
    }

    /** 导出工作副本并采用为正式版本。 */
    function exportPreview() {
      const pending = pendingPreview.current
      const current = taskRef.current
      if (!pending?.ready || !preview || !current || preview.failed?.length)
        return
      const baseName = current.name.replace(/\.[^.]+$/, '')
      const requestId = ++sequence.current
      pendingPreview.current = { ...pending, requestId, ready: false }
      setTaskStatus({ key: 'busy', params: {} })
      sendFrame({
        type: 'cad.preview-export',
        requestId,
        taskId: current.taskId,
        candidateId: pending.candidate.candidateId,
        fileName: `${baseName}-revised.dxf`,
        summary: pending.candidate.summary,
        acceptedChangeIds: preview.groups
          .filter(group => group.accepted)
          .map(group => group.groupId)
      })
    }

    function closePreview() {
      setPreview(null)
      pendingPreview.current = null
      sendFrame({
        type: 'cad.preview-close',
        requestId: ++sequence.current
      })
    }

    useEffect(() => {
      void loadSessionTasks()
      void loadDrawings()
    }, [sessionId])

    // 扩展/MCP 异步回传候选时，任务卡自动刷新，无需用户手动重开。
    useEffect(() => {
      if (!taskRef.current || panel !== 'ai' || manualActive) return
      let disposed = false
      let refreshing = false
      const timer = window.setInterval(() => {
        void (async () => {
          const current = taskRef.current
          if (!current || refreshing || disposed) return
          refreshing = true
          try {
            const data = await apiRequest(
              `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}?session=${encodeURIComponent(sessionId)}`
            )
            if (!disposed && taskRef.current === current) {
              setTaskBoth(data.task)
              await loadDrawings()
            }
          } catch {
            // 轮询失败保持现有任务状态，等待下一拍。
          } finally {
            refreshing = false
          }
        })()
      }, 3000)
      return () => {
        disposed = true
        window.clearInterval(timer)
      }
    }, [sessionId, task?.taskId, panel, manualActive])

    useEffect(() => {
      // 新导航可能还在等附件进入索引,此时旧请求也已失效。
      pendingContext.current = null
      window.clearTimeout(contextTimeout.current)
      setContextStatus(null)
    }, [intent])

    useEffect(() => {
      const controller = new AbortController()
      let timer: number | undefined
      async function refresh() {
        try {
          const response = await fetch(
            `${routeRoot}/attachments/${encodeURIComponent(sessionId)}`,
            { signal: controller.signal, cache: 'no-store' }
          )
          if (!response.ok) throw new Error()
          const items = (await response.json()) as AttachmentItem[]
          if (!controller.signal.aborted) {
            indexedAttachments.current = items
            setAttachments(items)
            setListFailed(false)
          }
        } catch {
          if (!controller.signal.aborted) setListFailed(true)
        } finally {
          if (!controller.signal.aborted)
            timer = window.setTimeout(refresh, 1500)
        }
      }
      void refresh()
      return () => {
        controller.abort()
        window.clearTimeout(timer)
      }
    }, [sessionId])

    useEffect(() => {
      const timeout = window.setTimeout(() => setStatus('viewerFailed'), 20000)
      function onMessage(event: MessageEvent) {
        if (
          event.source !== frame.current?.contentWindow ||
          event.origin !== origin
        )
          return
        const message = event.data as CadMessage
        if (
          message?.type === 'cad.panel' &&
          (message.name === 'files' || message.name === 'ai')
        ) {
          const next = message.name
          requestStart.current = next === 'ai'
          setQuery('')
          setPanel(previous => (previous === next ? null : next))
          return
        }
        if (message?.type === 'cad.edit-mode') {
          setPanel(null)
          setManualActive(Boolean(message.ok))
          return
        }
        if (message?.type === 'cad.ready') {
          window.clearTimeout(timeout)
          setReady(true)
          setStatus(null)
          // 查看器就绪后补发等待中的上下文请求。
          const pending = queuedFrames.current.splice(0)
          for (const queued of pending) sendFrame(queued)
        } else if (
          (message.type === 'cad.manual-saved' ||
            message.type === 'cad.version-opened') &&
          message.drawingId &&
          message.version &&
          message.name
        ) {
          const attachmentId = versionAttachmentId(
            message.drawingId,
            message.version
          )
          versionDrawings.current.set(attachmentId, {
            attachmentId,
            drawingId: message.drawingId,
            name: message.name
          })
          if (
            taskRef.current &&
            (message.type === 'cad.manual-saved' ||
              taskRef.current.drawingId !== message.drawingId ||
              taskRef.current.baselineVersion !== message.version)
          )
            closeTask()
          void loadDrawings()
        } else if (message?.type === 'cad.context-state') {
          latestContext.current = message
          setCadContext(message)
        } else if (
          message?.type === 'cad.context-snapshot' ||
          message?.type === 'cad.context-stale'
        ) {
          const pending = pendingContext.current
          if (!pending || pending.request.requestId !== message.requestId)
            return
          pendingContext.current = null
          window.clearTimeout(contextTimeout.current)
          const { request, source } = pending
          if (
            message.type === 'cad.context-stale' ||
            (pending.purpose &&
              (pending.taskId !== taskRef.current?.taskId ||
                pending.baselineVersion !==
                  taskRef.current?.baselineVersion)) ||
            message.attachmentId !== source.attachmentId ||
            message.revision !== request.revision ||
            latestContext.current?.revision !== request.revision ||
            (pending.automaticName &&
              indexedAttachments.current.filter(
                item => item.name === pending.automaticName
              ).length > 1)
          ) {
            setContextStatus('contextStale')
            return
          }
          const built = snapshotContent(
            sessionId,
            t,
            source,
            request.kind,
            message
          )
          if ('error' in built && built.error !== undefined) {
            setContextStatus(built.error)
            return
          }
          if (pending.purpose) {
            void saveTaskRef(
              pending.purpose,
              built.payload,
              built.detail,
              source.attachmentId
            )
              .then(() =>
                setTaskStatus({
                  key: 'refAdded',
                  params: {
                    label: t(purposeKey(pending.purpose!))
                  }
                })
              )
              .catch(() => setTaskStatus('contextStale'))
          }
          setContextStatus(
            insertSnapshotQuote({
              sessionId,
              source,
              kind: request.kind,
              message,
              inputActions,
              t
            })
          )
        } else if (
          message?.type === 'cad.pick-confirm' &&
          ['rectangle', 'entities', 'point'].includes(message.kind ?? '')
        ) {
          addToChatRef.current?.(message.kind!)
        } else if (
          message?.type === 'cad.pick-purpose' &&
          ['target', 'reference', 'preserve'].includes(message.purpose ?? '') &&
          ['rectangle', 'entities', 'point'].includes(message.kind ?? '')
        ) {
          addPurposeRef.current?.(message.purpose!, message.kind!)
        } else if (message?.type === 'cad.ref-located') {
          if (message.ok) setTaskStatus(null)
          else setTaskStatus('locateHint')
        } else if (
          message?.type === 'cad.preview-ready' &&
          message.state &&
          pendingPreview.current &&
          pendingPreview.current.requestId === message.requestId
        ) {
          pendingPreview.current = {
            ...pendingPreview.current,
            ready: true
          }
          setPreview({
            candidateId: pendingPreview.current.candidate.candidateId,
            attachmentId: message.attachmentId,
            failed: message.state.failed,
            groups: message.state.groups
          })
          setTaskStatus(
            message.state.failed?.length
              ? {
                  key: 'previewFailed',
                  params: { reason: message.state.failed[0].error }
                }
              : { key: 'previewReady', params: {} }
          )
        } else if (
          message?.type === 'cad.preview-applied' &&
          message.state &&
          pendingPreview.current &&
          pendingPreview.current.requestId === message.requestId
        ) {
          const state = message.state
          pendingPreview.current.ready = true
          setPreview(current =>
            current
              ? { ...current, failed: state.failed, groups: state.groups }
              : current
          )
          setTaskStatus(
            message.state.failed?.length
              ? {
                  key: 'previewFailed',
                  params: { reason: message.state.failed[0].error }
                }
              : null
          )
        } else if (
          (message?.type === 'cad.preview-adopted' ||
            message?.type === 'cad.preview-failed') &&
          pendingPreview.current &&
          pendingPreview.current.requestId === message.requestId
        ) {
          const pending = pendingPreview.current
          pendingPreview.current = null
          setPreview(null)
          if (message.type === 'cad.preview-failed') {
            sendFrame({
              type: 'cad.preview-close',
              requestId: ++sequence.current
            })
            setTaskStatus({
              key: 'previewFailed',
              params: { reason: message.reason ?? 'export' }
            })
          } else {
            const version = message.version
            sendFrame({
              type: 'cad.preview-close',
              requestId: ++sequence.current
            })
            void refreshTaskAfterAdopt(taskRef.current?.taskId)
            void loadDrawings()
            setTaskStatus({
              key: 'adoptOk',
              params: { version: version ?? 0 }
            })
            if (inputActions?.insertQuote && message.deliveryPath) {
              inputActions.insertQuote(`@"${message.deliveryPath}"`, {
                label: `${pending.candidate.fileName ?? 'drawing'} V${version}`,
                title: message.deliveryPath,
                body: `V${version}`
              })
            }
          }
        } else if (message?.type === 'cad.preview-closed') {
          return
        } else if (message?.requestId === sequence.current) {
          if (message.type === 'cad.opened') {
            setStatus(null)
            const pendingOpen = pendingTaskOpen.current
            if (pendingOpen && pendingOpen.requestId === message.requestId) {
              pendingTaskOpen.current = null
              bindTaskToDoc(pendingOpen.task, pendingOpen.attachmentId)
            }
          }
          if (message.type === 'cad.open-failed') setStatus('openFailed')
        }
      }
      window.addEventListener('message', onMessage)
      return () => {
        window.clearTimeout(timeout)
        window.clearTimeout(contextTimeout.current)
        window.removeEventListener('message', onMessage)
      }
    }, [origin, inputActions, sessionId, t])

    useEffect(() => {
      if (!ready || !navigation.params?.draftId || handled.current === intent)
        return
      if (!draftFile) {
        setStatus('openFailed')
        return
      }
      setAutomaticName(null)
      setStatus('opening')
      const controller = new AbortController()
      workspaceRead.current = controller
      let worker: Worker | undefined
      try {
        // 在工作线程按 DSH 的文件字节规则计算 ID,不占用聊天界面的主线程。
        worker = new Worker(routeRoot + '/viewer/draft-file.js')
        controller.signal.addEventListener('abort', () => worker?.terminate(), {
          once: true
        })
        worker.onmessage = ({
          data
        }: MessageEvent<{ bytes?: ArrayBuffer; attachmentId?: string }>) => {
          if (controller.signal.aborted) return
          controller.abort()
          if (!data.bytes) {
            setStatus('openFailed')
            return
          }
          handled.current = intent
          const drawing: Drawing = {
            name: draftFile.name,
            attachmentId: data.attachmentId ?? ''
          }
          open(drawing, data.bytes)
        }
        worker.onerror = () => {
          if (controller.signal.aborted) return
          controller.abort()
          setStatus('openFailed')
        }
        worker.postMessage(draftFile)
      } catch {
        controller.abort()
        setStatus('openFailed')
      }
      return () => controller.abort()
    }, [ready, draftFile, navigation.params?.draftId, intent])

    useEffect(() => {
      if (!ready || !path || handled.current === intent) return
      // 聊天记录沿用会话中已登记的原图,草稿中的新路径才需要读取工作区。
      if (indexedId) {
        handled.current = intent
        setAutomaticName(null)
        open({
          attachmentId: indexedId,
          name: path.split(/[\\/]/).at(-1) ?? path
        })
        return
      }
      const controller = new AbortController()
      workspaceRead.current = controller
      setStatus('opening')
      setAutomaticName(null)
      const openReference = async () => {
        try {
          // 文件引用在草稿中已带路径,走 DSH 原有的会话授权,无需等消息落盘。
          const { absolutePath, version, bytes } = await readWorkspaceFile!(
            sessionId,
            path,
            controller.signal
          )
          if (controller.signal.aborted) return
          const drawing: Drawing = {
            attachmentId: `workspace:${JSON.stringify([absolutePath, version])}`,
            workspace: true,
            name: path.split(/[\\/]/).at(-1) ?? path,
            path: absolutePath
          }
          handled.current = intent
          open(drawing, bytes)
        } catch (error) {
          if (!controller.signal.aborted) {
            setStatus('openFailed')
            console.warn('[et-dsh] workspace drawing:', error)
          }
        }
      }
      void openReference()
      return () => controller.abort()
    }, [ready, path, intent, indexedId, readWorkspaceFile, sessionId])

    useEffect(() => {
      if (!ready || path || !name || !intent || handled.current === intent)
        return
      const matches = attachments.filter(item => item.name === name)
      if (matches.length === 1) {
        handled.current = intent
        setAutomaticName(name)
        open(matches[0])
      } else if (matches.length > 1) {
        handled.current = intent
        setAutomaticName(name)
        setStatus('duplicateName')
      } else {
        setStatus('waitingForAttachment')
      }
    }, [attachments, ready, intent, path, name])

    /** 任务卡与版本历史卡片（置于工具栏与画布之间，可滚动）。 */
    const taskDrawing = task
      ? (drawings.find(item => item.drawingId === task.drawingId) ?? null)
      : null
    const conflictVersionNumber =
      task && taskDrawing && taskDrawing.currentVersion > task.baselineVersion
        ? taskDrawing.currentVersion
        : null
    const taskCardChildren = []
    if (!task) {
      taskCardChildren.push(
        h(
          'button',
          {
            type: 'button',
            className: 'et-cad-task-button',
            'data-kind': 'primary',
            disabled:
              !sourceReady ||
              !taskSourceReady ||
              (typeof taskStatus === 'string'
                ? taskStatus
                : taskStatus?.key) === 'busy',
            onClick: () => void startTask()
          },
          t('newTask')
        )
      )
    } else {
      taskCardChildren.push(
        h(
          'div',
          { className: 'et-cad-task-header' },
          h(
            'span',
            { className: 'et-cad-task-title', title: task.taskId },
            `${t('taskTitle')} · ${task.name}`
          ),
          h(
            'span',
            { className: 'et-cad-badge' },
            t('baselineBadge', { version: task.baselineVersion })
          ),
          task.adopted
            ? h(
                'span',
                { className: 'et-cad-badge', 'data-tone': 'accent' },
                t('adoptedBadge', { version: task.adopted.version })
              )
            : h(
                'span',
                { className: 'et-cad-badge', 'data-tone': 'warn' },
                t('draftBadge')
              ),
          h(
            'button',
            {
              type: 'button',
              className: 'et-cad-task-button',
              onClick: closeTask
            },
            t('closeTask')
          )
        ),
        task.requirement
          ? h(
              'div',
              { className: 'et-cad-task-row' },
              t('requirementLabel'),
              task.requirement
            )
          : null,
        conflictVersionNumber
          ? h(
              'div',
              { className: 'et-cad-conflict-box' },
              t('conflictNewer', { version: conflictVersionNumber }),
              h(
                'div',
                { className: 'et-cad-task-row' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'et-cad-task-button',
                    onClick: () => void rebaseTaskTo(conflictVersionNumber)
                  },
                  t('redoOnVersion', { version: conflictVersionNumber })
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'et-cad-task-button',
                    onClick: () =>
                      void compareTo(
                        task.baselineVersion,
                        conflictVersionNumber
                      )
                  },
                  t('viewChanges', {
                    from: task.baselineVersion,
                    to: conflictVersionNumber
                  })
                )
              )
            )
          : null,
        task.refs.length
          ? h(
              'div',
              null,
              h('div', { className: 'et-cad-section-label' }, t('refsLabel')),
              task.refs.map(ref =>
                h(
                  'div',
                  { key: ref.refId, className: 'et-cad-ref-row' },
                  h(
                    'span',
                    {
                      className: 'et-cad-purpose-tag',
                      'data-purpose': ref.purpose
                    },
                    t(purposeKey(ref.purpose))
                  ),
                  h(
                    'span',
                    { className: 'et-cad-ref-label', title: ref.label },
                    ref.label
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'et-cad-task-button',
                      onClick: () => locateRef(ref)
                    },
                    t('locate')
                  )
                )
              )
            )
          : null,
        task.rounds.map(round =>
          h(
            'div',
            { key: round.round },
            h(
              'div',
              { className: 'et-cad-section-label' },
              t('roundTitle', { round: round.round })
            ),
            round.candidates.length
              ? round.candidates.map(candidate => {
                  const sourceLabel =
                    candidate.source === 'structured'
                      ? t('candidateSourceStructured')
                      : candidate.source === 'whole-dxf'
                        ? t('candidateSourceWholeDxf')
                        : t('candidateSourceSuggestion')
                  const statusLabel =
                    candidate.status === 'adopted'
                      ? t('candidateAdopted', {
                          version: candidate.adoptedVersion
                        })
                      : candidate.status === 'rejected'
                        ? t('candidateRejected')
                        : t('candidatePending')
                  const adoptable =
                    candidate.status === 'pending' &&
                    candidate.source === 'whole-dxf'
                  return h(
                    'div',
                    {
                      key: candidate.candidateId,
                      className: 'et-cad-candidate'
                    },
                    h('span', { className: 'et-cad-badge' }, sourceLabel),
                    h('span', { className: 'et-cad-badge' }, statusLabel),
                    h(
                      'span',
                      {
                        className: 'et-cad-candidate-summary',
                        title: candidate.summary
                      },
                      candidate.summary
                    ),
                    adoptable && wholeReview?.id === candidate.candidateId
                      ? h(
                          'div',
                          {
                            style: {
                              display: 'grid',
                              gridTemplateColumns: '1fr 1fr'
                            }
                          },
                          versionPane(
                            taskDrawing?.history.find(
                              v => v.version === candidate.baseVersion
                            ) ?? {
                              version: candidate.baseVersion,
                              fileName: task.name
                            }
                          ),
                          h(ReviewPane, {
                            sessionId,
                            t,
                            name: candidate.fileName,
                            source:
                              routeRoot +
                              '/tasks/' +
                              task.taskId +
                              '/candidates/' +
                              candidate.candidateId +
                              '/file?session=' +
                              encodeURIComponent(sessionId),
                            onOpened: () =>
                              setWholeReview(current =>
                                current?.id === candidate.candidateId
                                  ? { ...current, ready: true }
                                  : current
                              )
                          })
                        )
                      : null,
                    adoptable
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'et-cad-task-button',
                            'data-kind': 'primary',
                            disabled:
                              wholeReview?.id === candidate.candidateId &&
                              !wholeReview.ready,
                            onClick: () =>
                              wholeReview?.id === candidate.candidateId &&
                              wholeReview.ready
                                ? void adoptCandidate(candidate)
                                : setWholeReview({
                                    id: candidate.candidateId,
                                    ready: false
                                  })
                          },
                          wholeReview?.id === candidate.candidateId
                            ? t('adopt')
                            : t('preview')
                        )
                      : null,
                    candidate.source === 'structured' &&
                      candidate.status === 'pending'
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'et-cad-task-button',
                            disabled:
                              candidate.baseVersion !== task.baselineVersion,
                            onClick: () => openPreview(candidate)
                          },
                          t('preview')
                        )
                      : null
                  )
                })
              : null
          )
        ),
        preview && !comparison
          ? h(
              'div',
              { className: 'et-cad-compare-box' },
              h(
                'div',
                { className: 'et-cad-section-label' },
                t('previewStructured')
              ),
              preview.groups.map(group =>
                h(
                  'div',
                  { key: group.groupId, className: 'et-cad-history-row' },
                  h('span', { className: 'et-cad-badge' }, group.intent),
                  h('span', { className: 'et-cad-history-note' }, group.label),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'et-cad-task-button',
                      onClick: () => togglePreviewGroup(group.groupId)
                    },
                    group.accepted ? t('groupUndo') : t('groupAdopt')
                  )
                )
              ),
              h(
                'div',
                { className: 'et-cad-task-row' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'et-cad-task-button',
                    'data-kind': 'primary',
                    disabled:
                      !!preview.failed?.length ||
                      !preview.groups.some(group => group.accepted),
                    onClick: exportPreview
                  },
                  t('exportAdopt')
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'et-cad-task-button',
                    onClick: closePreview
                  },
                  t('closePreview')
                )
              )
            )
          : null,
        taskDrawing
          ? h(
              'div',
              null,
              h(
                'div',
                { className: 'et-cad-section-label' },
                t('versionHistory')
              ),
              h(
                'select',
                {
                  value: compareBase ?? '',
                  'aria-label': t('compareVersions'),
                  onChange: (event: { target: HTMLSelectElement }) =>
                    setCompareBase(Number(event.target.value) || null)
                },
                h('option', { value: '' }, t('compareVersions')),
                taskDrawing.history.map(item =>
                  h(
                    'option',
                    { key: item.version, value: item.version },
                    'V' + item.version
                  )
                )
              ),
              taskDrawing.history.length
                ? taskDrawing.history.map(record => {
                    const parent = compareBase ?? record.parentVersion
                    return h(
                      'div',
                      {
                        key: record.version,
                        className: 'et-cad-history-row'
                      },
                      h(
                        'span',
                        { className: 'et-cad-badge' },
                        `V${record.version}`
                      ),
                      h(
                        'span',
                        { className: 'et-cad-history-note' },
                        `${record.summary}`
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'et-cad-task-button',
                          onClick: () =>
                            void openVersionFile(
                              taskDrawing.drawingId,
                              record.version,
                              record.fileName
                            )
                        },
                        t('openVersion')
                      ),
                      parent && parent !== record.version
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'et-cad-task-button',
                              onClick: () =>
                                void compareTo(parent, record.version)
                            },
                            t('compareVersions')
                          )
                        : null,
                      record.version !== taskDrawing.currentVersion
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'et-cad-task-button',
                              onClick: () =>
                                void restoreVersionOf(record.version)
                            },
                            t('restoreHere')
                          )
                        : null
                    )
                  })
                : h('div', null, t('historyEmpty'))
            )
          : null,
        comparison
          ? h(
              'div',
              { className: 'et-cad-compare-box' },
              t('compareTarget', {
                from: comparison.from.version,
                to: comparison.to.version
              }),
              h(
                'div',
                { className: 'et-cad-task-row' },
                h(
                  'span',
                  { className: 'et-cad-history-note' },
                  `${comparison.from.summary} → ${comparison.to.summary}`
                )
              ),
              h(
                'div',
                {
                  style: { display: 'grid', gridTemplateColumns: '1fr 1fr' }
                },
                versionPane(comparison.from),
                versionPane(comparison.to)
              ),
              comparison.structured?.length
                ? comparison.structured.map(group => {
                    const ids = new Set<string>()
                    for (const op of group.ops) {
                      for (const id of op.objectIds ?? []) ids.add(id)
                    }
                    return h(
                      'div',
                      { key: group.groupId, className: 'et-cad-history-row' },
                      h('span', { className: 'et-cad-badge' }, group.intent),
                      h(
                        'span',
                        { className: 'et-cad-history-note' },
                        group.label ?? String(group.ops.length)
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'et-cad-task-button',
                          onClick: () =>
                            void openVersionFile(
                              comparison.drawingId,
                              comparison.to.version,
                              comparison.to.fileName
                            )
                        },
                        t('openVersion')
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'et-cad-task-button',
                          onClick: () => {
                            const expected = versionAttachmentId(
                              comparison.drawingId,
                              comparison.to.version
                            )
                            if (cadContext?.attachmentId !== expected) {
                              setTaskStatus('locateHint')
                              return
                            }
                            sendFrame({
                              type: 'cad.locate-ref',
                              requestId: ++sequence.current,
                              attachmentId: cadContext.attachmentId,
                              selection: { objectIds: [...ids] }
                            })
                          }
                        },
                        t('locate')
                      )
                    )
                  })
                : h(
                    'div',
                    { className: 'et-cad-toolbar-note' },
                    t('noStructuredDiff')
                  )
            )
          : null
      )
    }
    if (taskStatus) {
      taskCardChildren.push(
        h(
          'div',
          {
            role: 'status',
            className: 'et-cad-toolbar-note',
            'data-tone': 'feedback'
          },
          statusText(taskStatus)
        )
      )
    }
    const taskCardNode = h(
      'div',
      {
        className: 'et-cad-task-card',
        hidden: !(task || active || sessionTasks.length || drawings.length)
      },
      taskCardChildren
    )

    return h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minWidth: 0
        }
      },
      openStatus ||
        contextStatus ||
        cadContext?.paperSpace ||
        (!active && !attachments.length && !drawings.length && !intent)
        ? h(
            'div',
            { role: 'status', className: 'et-cad-draft-toolbar' },
            openStatus
              ? t(openStatus)
              : contextStatus
                ? t(contextStatus)
                : cadContext?.paperSpace
                  ? t('modelSpaceOnly')
                  : t('empty')
          )
        : null,
      !manualActive &&
        (panel ||
          ((!active || ambiguous || openStatus === 'openFailed') &&
            ready &&
            (!openStatus || ambiguous || openStatus === 'openFailed') &&
            (attachments.length || drawings.length)))
        ? h(
            'div',
            {
              className: 'et-cad-draft-toolbar',
              style: { maxHeight: '45%', overflow: 'auto' },
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key === 'Escape') setPanel(null)
              }
            },
            panel &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'et-cad-task-button',
                  style: { float: 'right' },
                  onClick: () => setPanel(null),
                  'aria-label': '×'
                },
                '×'
              ),
            panel === 'ai'
              ? h(
                  'div',
                  {},
                  taskCardNode,
                  sessionTasks.length > 0 &&
                    h(
                      'details',
                      {},
                      h(
                        'summary',
                        { style: { cursor: 'pointer' } },
                        t('taskList') + ' (' + sessionTasks.length + ')'
                      ),
                      h(
                        'div',
                        { className: 'et-cad-files' },
                        sessionTasks.map(item =>
                          h(
                            'button',
                            {
                              key: item.taskId,
                              title: item.taskId,
                              onClick: () => void openTask(item.taskId)
                            },
                            item.name +
                              ' · ' +
                              t('baselineBadge', {
                                version: item.baselineVersion
                              })
                          )
                        )
                      )
                    )
                )
              : h(
                  'div',
                  { className: 'et-cad-files' },
                  h('input', {
                    type: 'search',
                    placeholder: t('title') + '…',
                    'aria-label': t('title'),
                    value: query,
                    onChange: (event: { target: { value: string } }) =>
                      setQuery(event.target.value)
                  }),
                  attachments.length > 0 && h('strong', {}, t('attachments')),
                  attachments
                    .filter(item =>
                      item.name
                        .toLowerCase()
                        .includes(query.trim().toLowerCase())
                    )
                    .map(item =>
                      h(
                        'button',
                        {
                          key: item.attachmentId,
                          title: item.path ?? item.attachmentId,
                          'aria-current':
                            active?.attachmentId === item.attachmentId,
                          onClick: () => {
                            if (task) closeTask()
                            workspaceRead.current?.abort()
                            handled.current = intent
                            setAutomaticName(null)
                            setPanel(null)
                            open(item)
                          }
                        },
                        item.name +
                          (attachments.filter(other => other.name === item.name)
                            .length > 1
                            ? ' · ' + item.attachmentId.slice(-8)
                            : '')
                      )
                    ),
                  drawings.length > 0 && h('strong', {}, t('workspaceFiles')),
                  drawings
                    .filter(item =>
                      item.name
                        .toLowerCase()
                        .includes(query.trim().toLowerCase())
                    )
                    .map(item =>
                      h(
                        'button',
                        {
                          key: item.drawingId,
                          title: item.name,
                          'aria-current': active?.drawingId === item.drawingId,
                          onClick: () => {
                            if (task) closeTask()
                            workspaceRead.current?.abort()
                            handled.current = intent
                            setPanel(null)
                            setAutomaticName(null)
                            void openVersionFile(
                              item.drawingId,
                              item.currentVersion,
                              item.name
                            ).catch(() => setStatus('openFailed'))
                          }
                        },
                        item.name + ' · V' + item.currentVersion
                      )
                    )
                )
          )
        : null,
      h('iframe', {
        ref: frame,
        src: `${routeRoot}/viewer/?session=${encodeURIComponent(sessionId)}`,
        title: t('title'),
        allowFullScreen: true,
        style: {
          display: 'block',
          flex: '1 1 0',
          minHeight: 0,
          width: '100%',
          border: 0
        }
      }),
      h('style', null, panelStyles)
    )
  }

  return DrawingPanel
}
