import { acuiAvailable, acuiDestination, acuiInitialDrawing, acuiRemember, acuiNavigate } from '@local/cad-workbench-core/dsh/client'
import { acapMaxDrawingBytes } from '../host/limits.js'
import { type AcApQuote, acapQuotes } from '../host/quotes.js'
import { apiRequest, decode, resourcePath } from './api.js'
import panelStyles from './panel.css'
import { acuiQuoteSummary } from './quote-events.js'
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
  TaskStatus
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

  function attachmentCounts(attachments: AttachmentItem[]) {
    const counts = new Map<string, number>()
    for (const item of attachments)
      counts.set(item.name, (counts.get(item.name) ?? 0) + 1)
    return counts
  }

  /** 每个对比窗口只从已授权的同源文件地址打开一张不可变图纸。 */
  function ReviewPane({
    sessionId,
    source,
    name,
    quote,
    onOpened,
    t
  }: {
    sessionId: string
    source: string
    name: string
    quote?: AcApQuote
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
        if (quote && event.data?.type === 'cad.ref-located' && !event.data.ok)
          setFailure(true)
        if (event.data?.type === 'cad.opened') {
          if (quote)
            frame.current?.contentWindow?.postMessage(
              { type: 'cad.quote-focus', quote },
              window.location.origin
            )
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
        style: { width: '100%', height: quote ? '75vh' : '320px', border: 0 }
      })
    )
  }
  /** 将任务绑定到当前聊天，协调独立的审阅窗口与修改预览。 */
  function DrawingPanel({
    workbench,
    sessionId,
    navigation,
    inputActions,
    quoteDraft = '',
    sendingDraft,
    stop,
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
    const drawingListRead = useRef<AbortController | null>(null)
    const openRequest = useRef<number | null>(null)
    const localDrawings = useRef(new Map<string, Drawing>())
    const initial=useRef(false)
    const [indexed,setIndexed]=useState(false)
    const [catalogued,setCatalogued]=useState(false)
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
      exporting?: boolean
      ready?: boolean
    } | null>(null)
    const [preview, setPreview] = useState<
      (PreviewState & { candidateId: string; attachmentId?: string }) | null
    >(null)
    const [ready, setReady] = useState(false)
    const [filesOpen, setFilesOpen] = useState(false)
    const selectFile = useRef<(id: string) => void>(() => {})
    const [drawingOpened, setDrawingOpened] = useState(false)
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
    const [drawings, setDrawings] = useState<RegisteredDrawing[]>([])
    const [taskStatus, setTaskStatus] = useState<TaskStatus>(null)
    const [wholeReview, setWholeReview] = useState<{
      id: string
      ready: boolean
    } | null>(null)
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
    const ambiguous =
      (automaticName !== null &&
        attachments.filter(item => item.name === automaticName).length > 1) ||
      false
    const openFailed = status === 'openFailed' || status === 'drawingTooLarge'
    const sourceReady =
      !!active &&
      !ambiguous &&
      status !== 'opening' &&
      status !== 'rendering' &&
      !openFailed &&
      status !== 'waitingForAttachment' &&
      status !== 'duplicateName'
    const currentSource = useRef<Drawing | undefined>(undefined)
    currentSource.current = sourceReady ? active : undefined
    const submittingQuotes = useRef(false)
    const draftRefs = useRef<AcApQuote[]>([])
    const postQuote = (data: unknown) =>
      frame.current?.contentWindow?.postMessage(data, origin)
    useEffect(() => {
      const list = acapQuotes(quoteDraft, sessionId)
      const hadQuotes = draftRefs.current.length > 0
      const sent =
        submittingQuotes.current && sendingDraft === undefined && !list.length
      submittingQuotes.current = sendingDraft !== undefined && hadQuotes
      if (sendingDraft !== undefined && !list.length && hadQuotes) return
      draftRefs.current = list
      if (!hadQuotes && !list.length) return
      postQuote({
        type: 'cad.quote-list',
        sent,
        list: list.filter(q => q.source.attachmentId === active?.attachmentId)
      })
    }, [quoteDraft, sendingDraft, sessionId, active?.attachmentId])
    useEffect(() => {
      function focus(event: Event) {
        const text = (event as CustomEvent).detail
        if (typeof text !== 'string') return
        const [quote] = acapQuotes(text, sessionId)
        if (!quote) return
        event.preventDefault()
        if (
          !currentSource.current ||
          quote.source.attachmentId !== currentSource.current.attachmentId
        ) {
          setTaskStatus('locateHint')
          return
        }
        postQuote({ type: 'cad.quote-focus', quote })
      }
      function hover(event: Event) {
        const detail = (event as CustomEvent).detail
        if (typeof detail?.text !== 'string') return
        const [quote] = acapQuotes(detail.text, sessionId)
        if (
          quote &&
          currentSource.current?.attachmentId === quote.source.attachmentId
        )
          postQuote({
            type: 'cad.quote-hover',
            quote: detail.active ? quote : undefined
          })
      }
      window.addEventListener('dsh-quote-hover', hover)
      window.addEventListener('dsh-quote-activate', focus)
      return () => {
        window.removeEventListener('dsh-quote-hover', hover)
        window.removeEventListener('dsh-quote-activate', focus)
      }
    }, [sessionId, origin])
    const openStatus =
      listFailed && !path && !navigation.params?.draftId
        ? 'listFailed'
        : ambiguous
          ? 'duplicateName'
          : status
    const showProgress =
      openStatus === 'loadingViewer' ||
      openStatus === 'waitingForAttachment' ||
      openStatus === 'opening'
    const openMessage =
      openStatus === 'drawingTooLarge'
        ? interpolate(t(openStatus), {
            limit: acapMaxDrawingBytes / 1024 / 1024
          })
        : openStatus && t(openStatus)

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

    function open(attachment: AttachmentItem, bytes?: ArrayBuffer) {
      if ((attachment.bytes ?? bytes?.byteLength ?? 0) > acapMaxDrawingBytes) {
        openRequest.current = null
        setStatus('drawingTooLarge')
        return false
      }
      pendingTaskOpen.current = null
      if (bytes) localDrawings.current.set(attachment.attachmentId, attachment)
      else localDrawings.current.delete(attachment.attachmentId)
      window.clearTimeout(contextTimeout.current)
      pendingContext.current = null
      latestContext.current = null
      setCadContext(null)
      setContextStatus(null)
      setStatus('opening')
      const requestId = ++sequence.current
      openRequest.current = requestId
      const sent = sendFrame(
        {
          type: 'cad.open',
          requestId,
          attachmentId: attachment.attachmentId,
          name: attachment.name,
          manualEditing: true,
          path: attachment.path,
          bytes
        },
        bytes ? [bytes] : undefined
      )
      if (!sent) {
        openRequest.current = null
        setStatus('openFailed')
      }
      return sent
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
        readOnly: !purpose,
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
        snapshotId: taskState.snapshotId,
        requestId: ++sequence.current,
        taskId: taskState.taskId,
        drawingId: taskState.drawingId,
        baselineVersion: taskState.baselineVersion,
        attachmentId
      })
    }

    async function loadDrawings() {
      drawingListRead.current?.abort()
      const controller = new AbortController()
      drawingListRead.current = controller
      try {
        const data = await apiRequest(
          routeRoot + '/drawings?session=' + encodeURIComponent(sessionId),
          { signal: controller.signal }
        )
        if (!controller.signal.aborted) setDrawings(data.drawings ?? [])
      } catch {
        // 图纸列表加载失败不阻塞预览。
      } finally {
        if (drawingListRead.current === controller){
          drawingListRead.current = null
          if(!controller.signal.aborted)setCatalogued(true)
        }
      }
    }

    /** 打开不可变版本文件（用于历史重开、从历史发起任务、重做底稿）。 */
    async function openVersionFile(
      drawingId: string,
      version: number,
      fileName: string,
      bind?: TaskRecord
    ) {
      workspaceRead.current?.abort()
      const controller = new AbortController()
      workspaceRead.current = controller
      openRequest.current = null
      setStatus('opening')
      try {
        const response = await fetch(
          `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/versions/${version}?session=${encodeURIComponent(sessionId)}`,
          { cache: 'no-store', signal: controller.signal }
        )
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const bytes = await response.arrayBuffer()
        if (controller.signal.aborted) return
        if (bind && taskRef.current?.taskId !== bind.taskId) {
          setStatus(null)
          return
        }
        // 原图可能是 DWG，而被采用的历史版本可能已导出为 DXF。
        const encodedName = response.headers
          .get('Content-Disposition')
          ?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
        const drawing = {
          attachmentId: versionAttachmentId(drawingId, version),
          name: encodedName ? decode(encodedName) : fileName,
          drawingId
        }
        if (open(drawing, bytes) && bind)
          pendingTaskOpen.current = {
            requestId: sequence.current,
            task: bind,
            attachmentId: drawing.attachmentId
          }
      } catch {
        if (controller.signal.aborted) return
        setStatus('openFailed')
        if (bind) setTaskStatus('contextStale')
      } finally {
        if (workspaceRead.current === controller) workspaceRead.current = null
      }
    }

    selectFile.current = id => {
      const source = attachments.find(item => item.attachmentId === id)
      const saved = drawings.find(
        item => versionAttachmentId(item.drawingId, item.currentVersion) === id
      )
      if (!source && !saved) return
      workspaceRead.current?.abort()
      handled.current = intent
      setAutomaticName(null)
      setFilesOpen(false)
      if (source) open(source)
      else if (saved)
        void openVersionFile(saved.drawingId, saved.currentVersion, saved.name)
    }

    useEffect(() => {
      if (!filesOpen) return
      const counts = attachmentCounts(attachments)
      frame.current?.contentWindow?.postMessage(
        {
          type: 'cad.files',
          groups: [
            {
              label: t('attachments'),
              items: attachments.map(item => ({
                id: item.attachmentId,
                name: item.name,
                detail:
                  (counts.get(item.name) ?? 0) > 1
                    ? item.attachmentId.slice(-8)
                    : undefined,
                current: item.attachmentId === active?.attachmentId
              }))
            },
            {
              label: t('workspaceFiles'),
              items: drawings.map(item => {
                const id = versionAttachmentId(
                  item.drawingId,
                  item.currentVersion
                )
                return {
                  id,
                  name: item.name,
                  version: item.currentVersion,
                  current: id === active?.attachmentId
                }
              })
            }
          ]
        },
        origin
      )
    }, [filesOpen, attachments, drawings, active?.attachmentId, origin, t])

    const share = useRef<(m: CadMessage) => Promise<void>>(async () => {})
    share.current = async message => {
      if (!sourceReady || !active || pendingPreview.current) return
      if (!inputActions?.insertQuote) {
        setTaskStatus('draftUnavailable')
        return
      }
      setTaskStatus({ key: 'busy', params: {} })
      try {
        let body
        if (message.drawingId || cadContext?.drawingId) {
          body = {
            sessionId,
            drawingId: message.drawingId ?? cadContext?.drawingId,
            draftRevision: message.draftRevision,
            refs: message.kind
              ? [
                  {
                    purpose: 'target',
                    selection:
                      message.kind === 'entities'
                        ? { objectIds: message.objectIds }
                        : message.kind === 'rectangle'
                          ? { bboxWcs: message.bboxWcs }
                          : { pointWcs: message.pointWcs }
                  }
                ]
              : [],
            snapshotId: message.snapshotId,
            snapshotBytes: message.snapshotBytes,
            snapshotGzip: message.snapshotGzip,
            wholeDrawing: message.wholeDrawing === true && !message.kind,
            baselineVersion: message.version ?? cadContext?.version,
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
        if (
          latestContext.current?.attachmentId !== active.attachmentId ||
          latestContext.current?.snapshotId !== message.snapshotId
        ) {
          setTaskStatus('contextStale')
          return
        }
        const created = data.task
        setTaskBoth(created)
        setPreview(null)
        setWholeReview(null)
        void loadDrawings()
        const inserted = inputActions.insertQuote(
          JSON.stringify({
            type: 'cad-task/v1',
            taskId: created.taskId,
            drawingId: created.drawingId,
            baselineVersion: created.baselineVersion,
            requirement: created.requirement
          }),
          {
            label: created.name,
            title: created.taskId,
            body: [
              t('baselineBadge', { version: created.baselineVersion }),
              created.snapshotId ? t('draftSnapshot') : undefined,
              message.objectIds?.length && message.kind === 'entities'
                ? t('entityCount', { count: message.objectIds.length })
                : message.kind === 'rectangle'
                  ? message.bboxWcs?.join(', ')
                  : message.kind === 'point'
                    ? message.pointWcs?.join(', ')
                    : t('wholeDrawing')
            ]
              .filter(Boolean)
              .join(' · ')
          }
        )
        if(inserted && workbench)frame.current?.contentWindow?.postMessage({type:'cad.return-chat'},origin)
        if (!inserted) {
          closeTask()
          setContextStatus('draftUnavailable')
          return
        }
        setContextStatus('contextAdded')
            if(workbench)frame.current?.contentWindow?.postMessage({type:'cad.return-chat'},origin)
        setTaskStatus(null)
        const versionId = versionAttachmentId(
          created.drawingId,
          created.baselineVersion
        )
        const sameVersion = active.attachmentId === versionId
        if (
          !manualActive &&
          !cadContext?.drawingId &&
          !sameVersion &&
          (active.path || active.drawingId || created.baselineVersion > 1)
        ) {
          // 从版本历史发起：把底稿版本打开成目标文档再绑定。
          await openVersionFile(
            created.drawingId,
            created.baselineVersion,
            created.name,
            created
          )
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
        source: task.snapshotId
          ? routeRoot +
            '/tasks/' +
            task.taskId +
            '/snapshot?session=' +
            encodeURIComponent(sessionId)
          : source,
        name: task.snapshotId ? task.name : record.fileName,
        t
      })
    }
    function adoptCandidate(candidate: Candidate) {
      if (!task || pendingPreview.current || !manualActive) return
      if (
        task.lockedObjectIds.length ||
        task.refs.some(ref => ref.purpose === 'preserve')
      ) {
        setTaskStatus('protectedDrawing')
        return
      }
      const requestId = ++sequence.current
      pendingPreview.current = { requestId, candidate }
      sendFrame({
        type: 'cad.replace',
        requestId,
        taskId: task.taskId,
        candidateId: candidate.candidateId
      })
    }
    function closeTask() {
      if (pendingPreview.current) closePreview()
      pendingTaskOpen.current = null
      setWholeReview(null)
      setTaskBoth(null)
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
      setBefore(false)
      const requestId = ++sequence.current
      pendingPreview.current = {
        requestId,
        candidate
      }
      setTaskStatus({ key: 'busy', params: {} })
      sendFrame({
        type: 'cad.preview-open',
        snapshotTask: current.snapshotId ? current.taskId : undefined,
        snapshotId: current.snapshotId,
        requestId,
        drawingId: current.drawingId,
        baselineVersion: candidate.baseVersion,
        fileName: current.snapshotId
          ? current.name
          : (drawings
              .find(item => item.drawingId === current.drawingId)
              ?.history.find(item => item.version === candidate.baseVersion)
              ?.fileName ?? current.name),
        candidateId: candidate.candidateId,
        changes: candidate.changes,
        acceptedGroupIds: candidate.changes.map(group => group.groupId)
      })
    }

    /** 逐组取舍：把改动组加入/移出已接受集合，工作副本重算。 */
    const [before, setBefore] = useState(false)
    function togglePreviewGroup(groupId?: string) {
      const pending = pendingPreview.current
      if (!pending || !preview) return
      if (!pending.ready) return
      const accepted = new Set(
        preview.groups
          .filter(group => group.accepted)
          .map(group => group.groupId)
      )
      const showBefore = !groupId && !before
      setBefore(showBefore)
      if (groupId) {
        if (accepted.has(groupId)) accepted.delete(groupId)
        else accepted.add(groupId)
      }
      const acceptedGroupIds = [...accepted]
      const requestId = ++sequence.current
      pendingPreview.current = { ...pending, requestId, ready: false }
      setTaskStatus({ key: 'busy', params: {} })
      sendFrame({
        type: 'cad.preview-apply',
        before: showBefore,
        requestId,
        candidateId: pending.candidate.candidateId,
        acceptedGroupIds
      })
    }

    /** 确认所选组，写入当前会话。 */
    function exportPreview() {
      const pending = pendingPreview.current
      const current = taskRef.current
      if (!pending?.ready || !preview || !current || preview.failed?.length)
        return
      const baseName = current.name.replace(/\.[^.]+$/, '')
      const requestId = ++sequence.current
      pendingPreview.current = {
        ...pending,
        requestId,
        ready: false,
        exporting: true
      }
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
      setTaskStatus(null)
      setBefore(false)
      setPreview(null)
      pendingPreview.current = null
      sendFrame({
        type: 'cad.preview-close',
        requestId: ++sequence.current
      })
    }

    useEffect(() => {
      void loadDrawings()
      return () => drawingListRead.current?.abort()
    }, [sessionId])

    // 扩展/MCP 异步回传候选时，任务卡自动刷新，无需用户手动重开。
    useEffect(() => {
      if (!taskRef.current) return
      let disposed = false
      let refreshing = false
      let seen: TaskRecord | undefined
      let revision = ''
      const controller = new AbortController()
      const timer = window.setInterval(() => {
        void (async () => {
          const current = taskRef.current
          if (!current || refreshing || disposed || document.hidden) return
          refreshing = true
          try {
            const data = await apiRequest(
              `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}?session=${encodeURIComponent(sessionId)}&poll=1&known=${current === seen ? revision : ''}`,
              { signal: controller.signal }
            )
            if (!disposed && taskRef.current === current && !data.unchanged) {
              seen = data.task
              revision = data.revision ?? ''
              setTaskBoth(data.task)
              const active = pendingPreview.current?.candidate
              if (
                active?.changes &&
                !pendingPreview.current?.exporting &&
                !data.task.rounds.some((round: TaskRecord['rounds'][number]) =>
                  round.candidates.some(
                    c =>
                      c.candidateId === active.candidateId &&
                      c.status === 'pending'
                  )
                )
              ) {
                closePreview()
                setTaskStatus('contextStale')
              }
              if (
                data.task.rounds.some((r: TaskRecord['rounds'][number]) =>
                  r.candidates.some(
                    c => c.status === 'expired' || c.status === 'uncertain'
                  )
                )
              )
                setTaskStatus('contextStale')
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
        controller.abort()
        window.clearInterval(timer)
      }
    }, [sessionId, task?.taskId])

    useEffect(() => {
      // 新导航可能还在等附件进入索引,此时旧请求也已失效。
      openRequest.current = null
      pendingContext.current = null
      window.clearTimeout(contextTimeout.current)
      setContextStatus(null)
      return () => {
        workspaceRead.current?.abort()
        window.clearTimeout(contextTimeout.current)
      }
    }, [intent])

    useEffect(() => {
      const controller = new AbortController()
      let timer: number | undefined
      let revision = ''
      async function refresh() {
        try {
          if (document.hidden) return
          const response = await fetch(
            `${routeRoot}/attachments/${encodeURIComponent(sessionId)}?poll=1&known=${revision}`,
            { signal: controller.signal, cache: 'no-store' }
          )
          if (!response.ok) throw new Error()
          const data = await response.json()
          if (!controller.signal.aborted) {
            if (!data.unchanged) {
              const items: AttachmentItem[] = Array.isArray(data)
                ? data
                : data.items
              revision = data.revision ?? ''
              indexedAttachments.current = items
              setAttachments(items)
              setIndexed(true)
            }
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
      if (ready) return
      const timeout = window.setTimeout(() => setStatus('viewerFailed'), 20000)
      return () => window.clearTimeout(timeout)
    }, [ready])

    useEffect(() => {
      async function onMessage(event: MessageEvent) {
        if (
          event.source !== frame.current?.contentWindow ||
          event.origin !== origin
        )
          return
        const message = event.data as CadMessage
        if (!message?.type) return
        if (message.type === 'cad.import' && message.file instanceof File) {
          const file = message.file
          if (file.size > acapMaxDrawingBytes) {
            setStatus('drawingTooLarge')
            return
          }
          workspaceRead.current?.abort()
          const controller = new AbortController()
          workspaceRead.current = controller
          setStatus('opening')
          try {
            const bytes = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result).split(',')[1])
              reader.onerror = reader.onabort = () => reject(reader.error)
              controller.signal.addEventListener(
                'abort',
                () => reader.abort(),
                { once: true }
              )
              reader.readAsDataURL(file)
            })
            const { drawing } = await apiRequest(
              routeRoot + '/drawings/import',
              {
                method: 'POST',
                body: { sessionId, name: file.name, bytes },
                signal: controller.signal
              }
            )
            if (controller.signal.aborted) return
            void loadDrawings()
            await openVersionFile(drawing.drawingId, 1, drawing.name)
          } catch {
            if (!controller.signal.aborted) setStatus('openFailed')
          }
          return
        }
        if(workbench && message.type==='cad.navigate'){
          const {target,drawingId,version}=message
          if(target==='chat')acuiNavigate(sessionId,'chat')
          if(target==='review' && drawingId && version && Number.isSafeInteger(version) && version>0)
            acuiNavigate(sessionId,'review',{drawingId,version})
          return
        }
        if (
          message?.type === 'cad.quote-task' &&
          message.attachmentId &&
          message.attachmentId === currentSource.current?.attachmentId &&
          message.task?.sessionId === sessionId
        ) {
          setTaskBoth(message.task)
          bindTaskToDoc(message.task, message.attachmentId)
          return
        }
        if (message?.type === 'cad.quote') {
          const active = currentSource.current
          const fail = () =>
            postQuote({ type: 'cad.quote-failed', quoteId: message.quoteId })
          if (!active || active.attachmentId !== message.attachmentId)
            return fail()
          const existing = draftRefs.current
          if (
            existing.some(
              q =>
                q.taskId !== message.taskId ||
                q.fingerprint !== message.fingerprint ||
                q.source.drawingId !== message.drawingId ||
                q.source.version !== message.version
            )
          ) {
            postQuote({ type: 'cad.quote-conflict', quoteId: message.quoteId })
            return
          }
          const number =
            message.number &&
            Number.isSafeInteger(message.number) &&
            message.number > 0 &&
            !existing.some(q => q.number === message.number)
              ? message.number
              : existing.reduce((n, q) => Math.max(n, q.number ?? 0), 0) + 1
          const quoteLabel = [
            active.name,
            message.version && 'V' + message.version,
            message.dirty && t('draftSnapshot'),
            message.readOnly && t('quoteReadOnly'),
            number
          ]
            .filter(Boolean)
            .join(' · ')
          const payload = {
            ...message,
            quoteLabel,
            number,
            quoteAction: {
              label:
                quoteLabel +
                ' · ' +
                (message.pointWcs ?? message.bboxWcs)?.join(', ')
            },
            type: 'cad-context/v1',
            space: 'model',
            source: {
              sessionId,
              attachmentId: active.attachmentId,
              name: active.name,
              path: active.path,
              drawingId: message.drawingId,
              version: message.version
            }
          }
          const text = JSON.stringify(payload)
          const [quote] = acapQuotes(text, sessionId)
          if (!quote) return fail()
          if (existing.some(q => q.quoteId === quote.quoteId))
            return postQuote({ type: 'cad.quote-list', list: existing })
          const summary = acuiQuoteSummary(quote)
          const retain =
            typeof document !== 'undefined' &&
            document.activeElement === frame.current
          if (inputActions?.insertQuote(text, summary)) {
            draftRefs.current = [...existing, quote]
            postQuote({ type: 'cad.quote-list', list: draftRefs.current })
            if (retain) frame.current?.contentWindow?.focus()
            setContextStatus('contextAdded')
            if(workbench)frame.current?.contentWindow?.postMessage({type:'cad.return-chat'},origin)
          } else {
            fail()
            setContextStatus('draftUnavailable')
          }
          return
        }
        if (message?.type === 'cad.panel' && message.name === 'stop') {
          stop?.()
          return
        }
        if (
          message?.type === 'cad.panel' &&
          (message.name === 'files' || message.name === 'ai')
        ) {
          const next = message.name
          if (next === 'ai') {
            share.current(message)
            return
          }
          setFilesOpen(message.ok !== false)
          if (message.ok !== false) void loadDrawings()
          return
        }
        if (message?.type === 'cad.file-select' && message.attachmentId) {
          selectFile.current(message.attachmentId)
          return
        }
        if (message?.type === 'cad.edit-mode') {
          setFilesOpen(false)
          setManualActive(Boolean(message.ok))
          return
        }
        if (message?.type === 'cad.ready') {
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
            latestContext.current?.attachmentId !== source.attachmentId ||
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
          if (message.snapshotId && !message.taskId) {
            const bound = taskRef.current
            if (!bound || bound.snapshotId !== message.snapshotId) {
              setContextStatus('contextStale')
              return
            }
            message.snapshotUrl =
              routeRoot +
              '/tasks/' +
              bound.taskId +
              '/snapshot?session=' +
              encodeURIComponent(sessionId)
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
            try {
              await saveTaskRef(
                pending.purpose,
                built.payload,
                built.detail,
                source.attachmentId
              )
              if (
                taskRef.current?.taskId !== pending.taskId ||
                latestContext.current?.attachmentId !== source.attachmentId
              )
                return
              setTaskStatus({
                key: 'refAdded',
                params: { label: t(purposeKey(pending.purpose)) }
              })
            } catch {
              setTaskStatus('contextStale')
              return
            }
          }
          setContextStatus(
            insertSnapshotQuote({
              source,
              built,
              inputActions
            })
          )
        } else if (
          message?.type === 'cad.pick-confirm' &&
          ['rectangle', 'entities', 'point'].includes(message.kind ?? '')
        ) {
          if (message.snapshotId) {
            void share.current(message).then(() => {
              if (taskRef.current?.snapshotId === message.snapshotId)
                addToChatRef.current?.(message.kind!)
            })
          } else addToChatRef.current?.(message.kind!)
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
              : null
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
            closeTask()
            setContextStatus(null)
          }
        } else if (message?.type === 'cad.preview-closed') {
          return
        } else if (
          message?.type === 'cad.rendering' &&
          message.openRequestId === openRequest.current
        ) {
          setStatus(previous =>
            previous === 'opening' ? 'rendering' : previous
          )
        } else if (message.requestId === openRequest.current) {
          if (message.type === 'cad.opened') {
            openRequest.current = null
            setDrawingOpened(true)
            setFilesOpen(false)
            setStatus(null)
            if (!pendingTaskOpen.current && taskRef.current) closeTask()
            const pendingOpen = pendingTaskOpen.current
            if (pendingOpen && pendingOpen.requestId === message.requestId) {
              pendingTaskOpen.current = null
              bindTaskToDoc(pendingOpen.task, pendingOpen.attachmentId)
            }
          }
          if (
            message.type === 'cad.open-cancelled' ||
            message.type === 'cad.open-failed'
          ) {
            openRequest.current = null
            pendingTaskOpen.current = null
            setStatus(message.type === 'cad.open-failed' ? 'openFailed' : null)
          }
        }
      }
      window.addEventListener('message', onMessage)
      return () => {
        window.removeEventListener('message', onMessage)
      }
    }, [origin, inputActions, sessionId, t])

    useEffect(() => {
      if (!ready || !navigation.params?.draftId || handled.current === intent)
        return
      if (!draftFile || (draftFile.size ?? 0) > acapMaxDrawingBytes) {
        setAutomaticName(null)
        setStatus(draftFile ? 'drawingTooLarge' : 'openFailed')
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
            setStatus(
              error instanceof RangeError ? 'drawingTooLarge' : 'openFailed'
            )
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

    useEffect(()=>{
      if(!workbench || initial.current || !ready || !indexed || !catalogued || intent || active || openRequest.current!==null)return
      const hint=acuiDestination(sessionId,'design')
      if(hint?.drawingId && hint.version){
        initial.current=true
        const item=drawings.find(d=>d.drawingId===hint.drawingId)
        if(item && item.history.some(v=>v.version===hint.version))
          void openVersionFile(item.drawingId,hint.version,item.name)
        else setStatus('openFailed')
        return
      }
      const choice=acuiInitialDrawing(attachments,drawings.map(d=>versionAttachmentId(d.drawingId,d.currentVersion)),hint?.attachmentId)
      if(!choice)return
      initial.current=true
      selectFile.current(choice)
    },[ready,indexed,catalogued,attachments,drawings,workbench,sessionId,active,intent])

    useEffect(()=>{
      if(!workbench || !drawingOpened || !active)return
      const v=active.attachmentId.match(/^version:(d-[a-f0-9]{20}):(\d+)$/)
      acuiRemember(sessionId,'design',v?{drawingId:v[1],version:Number(v[2])}:{attachmentId:active.attachmentId})
    },[sessionId,active?.attachmentId,drawingOpened,workbench])

    const taskDrawing = task
      ? (drawings.find(item => item.drawingId === task.drawingId) ?? null)
      : null
    const taskCardChildren = []
    const hasCandidates = task?.rounds.some(r =>
      r.candidates.some(c => c.status === 'pending')
    )
    const seen = useRef(new Set<string>())
    useEffect(() => {
      if (!task?.draftRevision) return
      const sending = !!sendingDraft?.includes(task.taskId)
      frame.current?.contentWindow?.postMessage(
        { type: 'cad.sending', snapshotId: task.snapshotId, sending },
        origin
      )
      if (
        cadContext?.attachmentId &&
        cadContext.snapshotId !== task.snapshotId &&
        !preview
      )
        setTaskStatus('contextStale')
    }, [sendingDraft, task?.taskId, cadContext?.snapshotId])
    useEffect(() => {
      if (
        !cadContext?.attachmentId ||
        !cadContext.snapshotId ||
        !cadContext.drawingId ||
        pendingPreview.current
      )
        return
      let disposed = false
      if (!task) {
        void apiRequest(
          routeRoot + '/tasks?session=' + encodeURIComponent(sessionId)
        )
          .then(async data => {
            const hit = data.tasks.find(
              (v: TaskRecord) =>
                !v.readOnly &&
                v.drawingId === cadContext.drawingId &&
                v.snapshotId === cadContext.snapshotId
            )
            if (hit) {
              const detail = await apiRequest(
                routeRoot +
                  '/tasks/' +
                  hit.taskId +
                  '?session=' +
                  encodeURIComponent(sessionId)
              )
              if (!disposed && !taskRef.current) {
                setTaskBoth(detail.task)
                bindTaskToDoc(detail.task, cadContext.attachmentId!)
              }
            }
          })
          .catch(() => {})
      } else if (
        cadContext.reviewReady !== false &&
        task.snapshotId === cadContext.snapshotId &&
        task.drawingId === cadContext.drawingId
      ) {
        const candidate = task.rounds
          .flatMap(r => r.candidates)
          .find(c => c.turn && c.status === 'pending')
        if (candidate && !seen.current.has(candidate.candidateId)) {
          seen.current.add(candidate.candidateId)
          openPreview(candidate)
        }
      }
      return () => {
        disposed = true
      }
    }, [
      cadContext?.snapshotId,
      cadContext?.attachmentId,
      cadContext?.reviewReady,
      task
    ])
    if (task && (hasCandidates || preview)) {
      taskCardChildren.push(
        h(
          'button',
          {
            type: 'button',
            className: 'et-cad-task-button',
            onClick: closeTask,
            'aria-label': t('closePreview')
          },
          '×'
        ),
        !preview &&
          task.rounds.map(round =>
            h(
              'div',
              { key: round.round },
              round.candidates.length
                ? round.candidates
                    .filter(c => c.status === 'pending')
                    .map(candidate => {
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
                                  (!manualActive && wholeReview?.ready) ||
                                  (wholeReview?.id === candidate.candidateId &&
                                    !wholeReview.ready),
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
                                  (!manualActive && !task.draftRevision) ||
                                  candidate.baseVersion !==
                                    task.baselineVersion,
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
        preview
          ? h(
              'div',
              { className: 'et-cad-compare-box' },
              h(
                'div',
                { className: 'et-cad-section-label' },
                t('previewStructured')
              ),
              h(
                'button',
                {
                  className: 'et-cad-task-button',
                  onClick: () => togglePreviewGroup()
                },
                t(before ? 'after' : 'before')
              ),
              h(
                'button',
                {
                  className: 'et-cad-task-button',
                  onClick: () =>
                    sendFrame({
                      type: 'cad.preview-locate',
                      requestId: ++sequence.current
                    })
                },
                t('locateChange')
              ),
              pendingPreview.current?.candidate.turn &&
                h(
                  'button',
                  {
                    className: 'et-cad-task-button',
                    onClick: async () => {
                      const candidateId =
                        pendingPreview.current?.candidate.candidateId
                      if (!task || !candidateId) return
                      try {
                        await apiRequest(
                          routeRoot + '/tasks/' + task.taskId + '/reject',
                          { method: 'POST', body: { sessionId, candidateId } }
                        )
                        closeTask()
                      } catch {
                        setTaskStatus('contextStale')
                      }
                    }
                  },
                  t('reject')
                ),
              preview.groups.map(group =>
                h(
                  'div',
                  { key: group.groupId, className: 'et-cad-history-row' },
                  h('span', { className: 'et-cad-badge' }, group.intent),
                  h('span', { className: 'et-cad-history-note' }, group.label),
                  pendingPreview.current?.candidate.changes
                    ?.find(item => item.groupId === group.groupId)
                    ?.ops.map((op, i) =>
                      h(
                        'span',
                        {
                          key: i,
                          style: {
                            borderBottom:
                              '3px ' +
                              (op.op === 'erase' ? 'dashed ' : 'solid ') +
                              ({
                                erase: '#ef4444',
                                add: '#10b981',
                                setLayer: '#c084fc'
                              }[op.op] ?? '#38bdf8')
                          }
                        },
                        [
                          op.op === 'move'
                            ? t('moveDelta') + ' (' + op.dx + ', ' + op.dy + ')'
                            : op.op === 'rotate'
                              ? t('op_rotate') +
                                ' ' +
                                op.angleDeg +
                                '° · (' +
                                [op.center?.x, op.center?.y].join(', ') +
                                ')'
                              : t('op_' + op.op) +
                                (op.layer ? ' · ' + op.layer : ''),
                          op.objectIds?.length
                            ? t('entityCount', { count: op.objectIds.length })
                            : undefined,
                          op.op === 'add' ? op.type : undefined,
                          task.units !== undefined
                            ? 'INSUNITS ' + task.units
                            : undefined
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      )
                    ),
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
                      before ||
                      !!preview.failed?.length ||
                      !preview.groups.some(group => group.accepted),
                    onClick: exportPreview
                  },
                  t('adopt')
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
        style: { maxHeight: '45%', overflow: 'auto' },
        hidden: !hasCandidates && !taskStatus && !preview
      },
      taskCardChildren
    )

    const showFileList =
      !manualActive &&
      !drawingOpened &&
      (!active || ambiguous || openFailed) &&
      ready &&
      (!openStatus || ambiguous || openFailed) &&
      (attachments.length || drawings.length)
    const counts = showFileList ? attachmentCounts(attachments) : undefined
    const term = query.trim().toLowerCase()
    return h(
      'div',
      {
        style: {
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minWidth: 0
        }
      },
      showProgress
        ? h(
            'div',
            { role: 'status', className: 'et-cad-open-progress' },
            openMessage
          )
        : openStatus === 'rendering'
          ? null
          : openStatus ||
              contextStatus ||
              cadContext?.paperSpace ||
              (!active && indexed && catalogued && !attachments.length && !drawings.length && !intent)
            ? h(
                'div',
                { role: 'status', className: 'et-cad-draft-toolbar' },
                openMessage ??
                  (contextStatus
                    ? t(contextStatus)
                    : cadContext?.paperSpace
                      ? t('modelSpaceOnly')
                      : t('empty'))
              )
            : null,
      showFileList
        ? h(
            'div',
            {
              className: 'et-cad-draft-toolbar',
              style: { maxHeight: '45%', overflow: 'auto' }
            },
            h(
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
                .filter(item => item.name.toLowerCase().includes(term))
                .map(item =>
                  h(
                    'button',
                    {
                      key: item.attachmentId,
                      title: item.path ?? item.attachmentId,
                      'aria-current':
                        active?.attachmentId === item.attachmentId,
                      onClick: () => selectFile.current(item.attachmentId)
                    },
                    item.name +
                      ((counts?.get(item.name) ?? 0) > 1
                        ? ' · ' + item.attachmentId.slice(-8)
                        : '')
                  )
                ),
              drawings.length > 0 && h('strong', {}, t('workspaceFiles')),
              drawings
                .filter(item => item.name.toLowerCase().includes(term))
                .map(item =>
                  h(
                    'button',
                    {
                      key: item.drawingId,
                      title: item.name,
                      'aria-current': active?.drawingId === item.drawingId,
                      onClick: () =>
                        selectFile.current(
                          versionAttachmentId(
                            item.drawingId,
                            item.currentVersion
                          )
                        )
                    },
                    item.name + ' · V' + item.currentVersion
                  )
                )
            )
          )
        : null,
      hasCandidates || taskStatus ? taskCardNode : null,
      h('iframe', {
        ref: frame,
        src: `${routeRoot}/viewer/?session=${encodeURIComponent(sessionId)}${workbench ? '&workbench=1'+(acuiAvailable('review')?'&review=1':'') : ''}`,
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

  DrawingPanel.Snapshot = ({
    sessionId,
    quote,
    t
  }: {
    sessionId: string
    quote: AcApQuote
    t: PanelProps['t']
  }) =>
    h(ReviewPane, {
      sessionId,
      quote,
      t,
      name: quote.taskId + '.dxf',
      source:
        routeRoot +
        '/tasks/' +
        quote.taskId +
        '/snapshot?session=' +
        encodeURIComponent(sessionId)
    })
  return DrawingPanel
}
