/**
 * 把 DSH 会话附件交给侧栏内的开源 CAD 查看器。
 *
 * DSH 客户端以独立脚本加载本文件(window.__ModuleLoader__.load),
 * 因此保持无 import/export 的脚本形态,依赖在 factory(require) 中获得。
 */

/** 本文件用到的 React 钩子最小面(DMSH 宿主提供 react 运行时)。 */
// 类型查询会在编译时擦除，侧栏仍能作为宿主的普通脚本加载。
type FrameRequest = import('./frame-requests.js').FrameRequest
type ContextRequest = import('./frame-requests.js').ContextRequest

interface ReactLike {
  createElement: (
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => void
  useRef: <T>(initial: T) => { current: T }
  useState: <T>(initial: T) => [T, (next: T | ((prev: T) => T)) => void]
}

/** DSH 客户端模块加载器。 */
interface DshModuleLoader {
  load(entry: {
    id: string
    factory: (require: (id: string) => unknown) => unknown
  }): void
}

;(
  window as unknown as { __ModuleLoader__: DshModuleLoader }
).__ModuleLoader__.load({
  id: '@local/et-dsh-plugin',
  factory(require: (id: string) => unknown) {
    const {
      createElement: h,
      useEffect,
      useRef,
      useState
    } = require('react') as ReactLike
    const TAB_KIND = 'et-cad'
    const TAB_ID = '@local/et-dsh-plugin/et-cad-viewer'
    const NS = 'etDsh'
    const routeRoot = window.location.pathname?.startsWith('/dsh/')
      ? '/dsh/et-dsh'
      : '/et-dsh'
    const FILE_PREFIX = 'dsh-resource://file/session/'
    const drawingName = /\.(dwg|dxf)$/i
    // 样式随 DSH 插槽加载,继承宿主主题,并限制在插件自己的侧栏内。
    // 使用宿主主题变量(--dsw-alias-*)而非大面积品牌色:宿主右侧栏面板本身是
    // 浅蓝渐变背景,满宽亮蓝按钮会把“点击瞬间”渲染成一片蓝色,观感突兀。
    const panelStyles = `
      .et-cad-files {display:grid;gap:4px;max-height:36vh;overflow:auto}
      .et-cad-files button {text-align:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:6px 8px;background:transparent;color:inherit;border:none;border-radius:6px;cursor:pointer}
      .et-cad-files button:hover,.et-cad-files button[aria-current=true] {background:color-mix(in srgb,currentColor 9%,transparent)}
      .et-cad-files input {width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#aaa);background:inherit;color:inherit;padding:6px;border-radius:6px}
      .et-cad-draft-toolbar {
        padding: 10px 12px 9px;
        border-bottom: 1px solid var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 13%, Canvas));
        background: var(--dsw-alias-bg-base, Canvas);
        color: var(--dsw-alias-label-primary, CanvasText);
        font-size: 12px;
        line-height: 1.5;
        flex: none;
        min-width: 0;
      }
      .et-cad-drawing-select {
        box-sizing: border-box;
        width: 100%;
        min-height: 32px;
        padding-inline: 9px;
        border: 1px solid var(--dsw-alias-border-l3, color-mix(in srgb, CanvasText 20%, Canvas));
        border-radius: var(--dsw-radius-md, 8px);
        background: var(--dsw-alias-bg-base, Canvas);
        color: inherit;
        font: inherit;
      }
      .et-cad-toolbar-note {
        display: flex;
        align-items: baseline;
        gap: 6px;
        margin-top: 6px;
        color: var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, Canvas));
        overflow-wrap: anywhere;
      }
      .et-cad-toolbar-note[data-tone="feedback"] { color: inherit; }
      .et-cad-toolbar-source {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 600;
      }
    `
    /** 侧栏文案(与 DSH 一样按 7 个语言文件补全)。 */
    const messages: Record<string, Record<string, string>> = {
      zh: {
        title: 'CAD 图纸',
        attachments: '会话图纸',
        empty: '请在会话中上传 DWG 或 DXF 图纸。',
        loadingViewer: '正在启动 CAD 查看器…',
        opening: '正在打开图纸…',
        openFailed: '无法打开图纸，请重试。',
        listFailed: '无法读取会话图纸列表。',
        viewerFailed: '无法启动 CAD 查看器。',
        waitingForAttachment: '正在等待会话图纸…',
        description: '使用 CAD 工具栏查看 DWG 和 DXF 图纸。',
        duplicateName: '有同名图纸，请从列表选择原图。',
        entityCount: '{count} 个图元',
        modelSpaceOnly: '请切换到模型空间后添加。',
        tooManyEntities: '所选图元超过 200 个，请缩小选区。',
        addingContext: '正在添加到草稿…',
        contextStale: '图纸或选区已变化，请重新选择。',
        contextAdded: '已添加到当前会话草稿。',
        draftUnavailable: '当前草稿暂时无法编辑，请稍后再试。'
      },
      en: {
        title: 'CAD drawings',
        attachments: 'Session drawings',
        empty: 'Upload a DWG or DXF drawing in the conversation.',
        loadingViewer: 'Starting the CAD viewer…',
        opening: 'Opening drawing…',
        openFailed: 'Could not open the drawing. Try again.',
        listFailed: 'Could not load the session drawings.',
        viewerFailed: 'Could not start the CAD viewer.',
        waitingForAttachment: 'Waiting for the session drawing…',
        description: 'Preview DWG and DXF drawings with the CAD toolbar.',
        duplicateName:
          'Several drawings share this name. Choose the source from the list.',
        entityCount: '{count} objects',
        modelSpaceOnly: 'Switch to Model space to add CAD context.',
        tooManyEntities: 'Select 200 objects or fewer.',
        addingContext: 'Adding to draft…',
        contextStale: 'The drawing or selection changed. Select it again.',
        contextAdded: 'Added to this conversation draft.',
        draftUnavailable: 'The draft is unavailable for editing. Try again.'
      },
      ja: {
        title: 'CAD 図面',
        attachments: 'セッションの図面',
        empty: '会話に DWG または DXF 図面をアップロードしてください。',
        loadingViewer: 'CAD ビューアーを起動しています…',
        opening: '図面を開いています…',
        openFailed: '図面を開けませんでした。もう一度お試しください。',
        listFailed: 'セッションの図面一覧を取得できませんでした。',
        viewerFailed: 'CAD ビューアーを起動できませんでした。',
        waitingForAttachment: 'セッションの図面を待っています…',
        description: 'CAD ツールバーで DWG および DXF 図面をプレビューします。',
        duplicateName:
          '同名の図面があります。一覧から元の図面を選択してください。',
        entityCount: '図形 {count} 個',
        modelSpaceOnly: 'モデル空間に切り替えてから追加してください。',
        tooManyEntities: '選択する図形を 200 個以下にしてください。',
        addingContext: '下書きに追加しています…',
        contextStale:
          '図面または選択範囲が変更されました。もう一度選択してください。',
        contextAdded: 'この会話の下書きに追加しました。',
        draftUnavailable: '下書きを編集できません。もう一度お試しください。'
      },
      ko: {
        title: 'CAD 도면',
        attachments: '세션 도면',
        empty: '대화에 DWG 또는 DXF 도면을 업로드하세요.',
        loadingViewer: 'CAD 뷰어를 시작하는 중…',
        opening: '도면을 여는 중…',
        openFailed: '도면을 열 수 없습니다. 다시 시도하세요.',
        listFailed: '세션 도면 목록을 불러올 수 없습니다.',
        viewerFailed: 'CAD 뷰어를 시작할 수 없습니다.',
        waitingForAttachment: '세션 도면을 기다리는 중…',
        description: 'CAD 도구 모음으로 DWG 및 DXF 도면을 미리 봅니다.',
        duplicateName:
          '이름이 같은 도면이 있습니다. 목록에서 원본을 선택하세요.',
        entityCount: '객체 {count}개',
        modelSpaceOnly: '모형 공간으로 전환한 뒤 추가하세요.',
        tooManyEntities: '객체를 200개 이하로 선택하세요.',
        addingContext: '초안에 추가하는 중…',
        contextStale: '도면 또는 선택 항목이 변경되었습니다. 다시 선택하세요.',
        contextAdded: '이 대화의 초안에 추가했습니다.',
        draftUnavailable: '초안을 편집할 수 없습니다. 다시 시도하세요.'
      },
      tr: {
        title: 'CAD çizimleri',
        attachments: 'Oturum çizimleri',
        empty: 'Sohbete bir DWG veya DXF çizimi yükleyin.',
        loadingViewer: 'CAD görüntüleyici başlatılıyor…',
        opening: 'Çizim açılıyor…',
        openFailed: 'Çizim açılamadı. Tekrar deneyin.',
        listFailed: 'Oturum çizimleri yüklenemedi.',
        viewerFailed: 'CAD görüntüleyici başlatılamadı.',
        waitingForAttachment: 'Oturum çizimi bekleniyor…',
        description: 'CAD araç çubuğuyla DWG ve DXF çizimlerini önizleyin.',
        duplicateName:
          'Aynı adlı birden fazla çizim var. Kaynağı listeden seçin.',
        entityCount: '{count} nesne',
        modelSpaceOnly: 'Eklemek için model alanına geçin.',
        tooManyEntities: 'En fazla 200 nesne seçin.',
        addingContext: 'Taslağa ekleniyor…',
        contextStale: 'Çizim veya seçim değişti. Yeniden seçin.',
        contextAdded: 'Bu sohbetin taslağına eklendi.',
        draftUnavailable: 'Taslak düzenlenemiyor. Tekrar deneyin.'
      },
      cs: {
        title: 'Výkresy CAD',
        attachments: 'Výkresy relace',
        empty: 'Nahrajte do konverzace výkres DWG nebo DXF.',
        loadingViewer: 'Spouští se prohlížeč CAD…',
        opening: 'Otevírá se výkres…',
        openFailed: 'Výkres nelze otevřít. Zkuste to znovu.',
        listFailed: 'Seznam výkresů relace nelze načíst.',
        viewerFailed: 'Prohlížeč CAD nelze spustit.',
        waitingForAttachment: 'Čeká se na výkres relace…',
        description: 'Náhled výkresů DWG a DXF s panelem nástrojů CAD.',
        duplicateName:
          'Více výkresů má stejný název. Vyberte zdroj ze seznamu.',
        entityCount: 'Počet objektů: {count}',
        modelSpaceOnly: 'Před přidáním přepněte do modelového prostoru.',
        tooManyEntities: 'Vyberte nejvýše 200 objektů.',
        addingContext: 'Přidává se do konceptu…',
        contextStale: 'Výkres nebo výběr se změnil. Vyberte ho znovu.',
        contextAdded: 'Přidáno do konceptu této konverzace.',
        draftUnavailable: 'Koncept nelze upravit. Zkuste to znovu.'
      },
      ar: {
        title: 'رسومات CAD',
        attachments: 'رسومات الجلسة',
        empty: 'حمّل رسمًا بتنسيق DWG أو DXF في المحادثة.',
        loadingViewer: 'جارٍ تشغيل عارض CAD…',
        opening: 'جارٍ فتح الرسم…',
        openFailed: 'تعذر فتح الرسم. حاول مرة أخرى.',
        listFailed: 'تعذر تحميل قائمة رسومات الجلسة.',
        viewerFailed: 'تعذر تشغيل عارض CAD.',
        waitingForAttachment: 'جارٍ انتظار رسم الجلسة…',
        description: 'عاين رسومات DWG وDXF باستخدام شريط أدوات CAD.',
        duplicateName:
          'تشترك عدة رسومات في الاسم نفسه. اختر الرسم المصدر من القائمة.',
        entityCount: 'عدد العناصر: {count}',
        modelSpaceOnly: 'انتقل إلى فضاء النموذج قبل الإضافة.',
        tooManyEntities: 'حدد 200 عنصر أو أقل.',
        addingContext: 'جارٍ الإضافة إلى المسودة…',
        contextStale: 'تغيّر الرسم أو التحديد. أعد التحديد.',
        contextAdded: 'تمت الإضافة إلى مسودة هذه المحادثة.',
        draftUnavailable: 'لا يمكن تحرير المسودة الآن. حاول مجدداً.'
      }
    }

    /** 会话附件引用(与 Host 索引一致)。 */
    interface AttachmentItem extends Drawing {
      bytes?: number
    }

    /** 查看器 iframe 发回的上下文状态。 */
    interface CadMessage {
      ok?: boolean
      type?: string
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
      tooMany?: boolean
    }

    /** 侧栏面板收到的导航信息。 */
    interface Navigation {
      contentId?: string
      navigation?: {
        address?: string
        params?: {
          name?: string
          requestId?: string
          draftId?: string
          sessionId?: string
        }
      }
    }

    /** 传给 DrawingPanel 的扁平导航(含回退后的 address)。 */
    interface PanelNavigation {
      address?: string
      params?: {
        name?: string
        requestId?: string
        draftId?: string
        sessionId?: string
      }
    }

    /** 已打开/待打开的本地图纸(draft 或工作区引用)。 */
    interface Drawing {
      attachmentId: string
      name: string
      path?: string
      workspace?: boolean
    }

    /**
     * 将已核对版本的快照写入草稿,返回侧栏应展示的状态键。
     */
    function insertSnapshotQuote({
      sessionId,
      source,
      kind,
      message,
      inputActions,
      t
    }: {
      sessionId: string
      source: Drawing
      kind: string
      message: CadMessage
      inputActions?: {
        insertQuote: (text: string, summary?: unknown) => boolean
      }
      t: (key: string, params?: Record<string, unknown>) => string
    }): string {
      const bounds = message.bboxWcs
      const ids = message.objectIds
      const payload: Record<string, unknown> = {
        type: 'cad-context/v1',
        source: {
          sessionId,
          ...(source.workspace ? {} : { attachmentId: source.attachmentId }),
          name: source.name,
          format: source.name.split('.').at(-1)!.toLowerCase(),
          ...(source.path ? { path: source.path } : {})
        },
        space: 'model'
      }
      let detail: string
      if (
        kind === 'rectangle' &&
        Array.isArray(bounds) &&
        bounds.length === 4 &&
        bounds.every(Number.isFinite) &&
        bounds[0] < bounds[2] &&
        bounds[1] < bounds[3]
      ) {
        payload.bboxWcs = bounds
        detail = bounds.join(', ')
      } else if (
        kind === 'point' &&
        Array.isArray(message.pointWcs) &&
        message.pointWcs.length === 2 &&
        message.pointWcs.every(Number.isFinite)
      ) {
        payload.pointWcs = message.pointWcs
        detail = message.pointWcs.join(', ')
      } else if (
        kind === 'entities' &&
        Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= 200 &&
        ids.every(id => typeof id === 'string' && id.length > 0)
      ) {
        payload.objectIds = ids
        detail = t('entityCount', { count: ids.length })
      } else if (kind === 'entities' && (ids?.length ?? 0) > 200) {
        return 'tooManyEntities'
      } else {
        return 'contextStale'
      }
      const added = inputActions?.insertQuote(JSON.stringify(payload), {
        label: source.name,
        title: source.path ?? `${source.name} · ${source.attachmentId}`,
        body: detail
      })
      return added ? 'contextAdded' : 'draftUnavailable'
    }

    function decode(value: string) {
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }

    function resourcePath(address: string | undefined, sessionId: string) {
      if (!address?.startsWith(FILE_PREFIX)) return null
      const [scope, ...parts] = address
        .split(/[?#]/, 1)[0]
        .slice(FILE_PREFIX.length)
        .split('/')
      try {
        if (decodeURIComponent(scope) !== sessionId) return null
        const path = parts.map(part => decodeURIComponent(part)).join('/')
        return drawingName.test(path) ? path : null
      } catch {
        return null
      }
    }

    /** 草稿写入接口(缺省时“加入聊天”按钮不可用)。 */
    interface InputActions {
      insertQuote: (text: string, summary?: unknown) => boolean
      submit?: () => void
    }

    interface PanelProps {
      sessionId: string
      navigation: PanelNavigation
      inputActions?: InputActions
      draftFile?: { name: string }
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

    /**
     * 每个会话使用独立 iframe,附件索引稍晚落盘时继续等待,再打开对应图纸。
     * 聊天卡片无法区分同名附件时,要求用户从侧栏明确选择来源。
     */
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
        automaticName?: string
      } | null>(null)
      const contextTimeout = useRef<number | undefined>(undefined)
      const addToChatRef = useRef<((kind: string) => void) | null>(null)
      const indexedAttachments = useRef<AttachmentItem[]>([])
      const workspaceRead = useRef<AbortController | null>(null)
      const localDrawings = useRef(new Map<string, Drawing>())
      const [attachments, setAttachments] = useState<AttachmentItem[]>([])
      const [ready, setReady] = useState(false)
      const [panel, setPanel] = useState<'files' | 'ai' | null>(null)
      const [query, setQuery] = useState('')
      const [manualActive, setManualActive] = useState(false)
      useEffect(() => {
        const element = frame.current
        if (!element || !ready || typeof MutationObserver === 'undefined')
          return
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
        attachments.find(item => item.attachmentId === cadContext?.attachmentId)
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
      const queuedFrames = useRef<ContextRequest[]>([])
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
        if (bytes)
          localDrawings.current.set(attachment.attachmentId, attachment)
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

      function addToChat(kind: string) {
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
          automaticName: automaticName ?? undefined
        }
        setContextStatus('addingContext')
        contextTimeout.current = window.setTimeout(() => {
          pendingContext.current = null
          setContextStatus('contextStale')
        }, 3000)
        sendFrame(request)
      }
      addToChatRef.current = addToChat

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
        const timeout = window.setTimeout(
          () => setStatus('viewerFailed'),
          20000
        )
        function onMessage(event: MessageEvent) {
          if (
            event.source !== frame.current?.contentWindow ||
            event.origin !== origin
          )
            return
          const message = event.data as CadMessage
          if (
            message?.type === 'cad.panel' &&
            message.name === 'files'
          ) {
            const next = message.name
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
          } else if (message?.requestId === sequence.current) {
            if (message.type === 'cad.opened') setStatus(null)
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
          controller.signal.addEventListener(
            'abort',
            () => worker?.terminate(),
            { once: true }
          )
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
          (!active && !attachments.length && !intent)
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
              (attachments.length)))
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
                              workspaceRead.current?.abort()
                              handled.current = intent
                              setAutomaticName(null)
                              setPanel(null)
                              open(item)
                            }
                          },
                          item.name +
                            (attachments.filter(
                              other => other.name === item.name
                            ).length > 1
                              ? ' · ' + item.attachmentId.slice(-8)
                              : '')
                        )
                      ),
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

    return {
      inject: {
        slots: { required: true },
        locale: { required: true },
        sidebarRightTabs: { required: true },
        sidebarRight: { required: true },
        conversation: { required: false },
        remote: { required: false },
        'remote.workspaceFiles': { required: false }
      },
      apply(ctx: {
        effect: <T>(callback: () => T, name?: string) => T
        locale: {
          register: (
            ns: string,
            messages: Record<string, Record<string, string>>
          ) => void
          bind: (ns: string) => (key: string) => string
        }
        sidebarRightTabs: {
          register: (entry: unknown) => unknown
        }
        sidebarRight: {
          openTab: (
            kind: string,
            navigation: { params: Record<string, string> }
          ) => void
        }
        conversation?: {
          resolveDraftAttachments?: (ids: string[]) => Array<{
            id: string
            kind?: string
            file: { name: string }
          }>
        }
        remote?: {
          workspaceFiles?: {
            readBytes: (
              sessionId: string,
              path: string,
              options: { range: { offset: number } },
              signal?: AbortSignal
            ) => Promise<{
              ok: boolean
              error?: unknown
              value?: {
                bytes?: number
                version?: string
                offset?: number
                eof?: boolean
                data: Uint8Array
                absolutePath?: string
              }
            }>
          }
        }
        slots: {
          inject: (name: string, register: () => unknown) => unknown
          register: (
            entry: { name: string; key?: string; id?: string },
            component?: unknown
          ) => unknown
        }
      }) {
        ctx.effect(
          () => ctx.locale.register(NS, messages),
          'et-dsh-plugin: dictionaries'
        )
        const t = ctx.locale.bind(NS)
        /** 按宿主配置的窗口读图,避免整文件上限,并拒绝拼接不同版本。 */
        async function readWorkspaceFile(
          sessionId: string,
          path: string,
          signal: AbortSignal
        ) {
          let bytes: Uint8Array | undefined
          let version: string | undefined
          const chunks: Uint8Array[] = []
          let offset = 0
          while (!signal.aborted) {
            const result = await ctx.remote!.workspaceFiles!.readBytes(
              sessionId,
              path,
              { range: { offset } },
              signal
            )
            if (!result.ok) throw result.error
            const part = result.value!
            if (offset === 0) {
              if (part.bytes !== undefined) bytes = new Uint8Array(part.bytes)
              version = part.version
            }
            if (
              part.version !== version ||
              part.offset !== offset ||
              part.bytes !== bytes?.length ||
              (!part.eof && !part.data.length)
            )
              throw new Error('Incomplete or changed CAD file')
            if (bytes) bytes.set(part.data, offset)
            else chunks.push(part.data)
            offset += part.data.length
            if (part.eof) {
              if (!bytes) {
                bytes = new Uint8Array(offset)
                let position = 0
                for (const chunk of chunks) {
                  bytes.set(chunk, position)
                  position += chunk.length
                }
              }
              if (offset !== bytes.length)
                throw new Error('Incomplete CAD file')
              return {
                absolutePath: part.absolutePath!,
                version: version!,
                bytes: bytes.buffer
              }
            }
          }
          signal.throwIfAborted()
        }
        const body = (props: {
          sessionId: string
          useTabInfo: () => { tab: Navigation }
          useInput?: <T>(select: (state: unknown) => T) => T
          inputActions?: InputActions
        }) => {
          const { tab } = props.useTabInfo()
          const params = tab.navigation?.params
          const draftId = params?.draftId
          const ownsDraft = props.useInput?.(
            state =>
              !!draftId &&
              !!state &&
              typeof state === 'object' &&
              'attachmentIds' in state &&
              (state as { attachmentIds: string[] }).attachmentIds.includes(
                draftId
              )
          )
          const draftFile =
            ownsDraft && params!.sessionId === props.sessionId
              ? ctx.conversation?.resolveDraftAttachments?.([draftId!])[0]?.file
              : undefined
          return props.sessionId
            ? h(DrawingPanel, {
                key: props.sessionId,
                sessionId: props.sessionId,
                navigation: {
                  ...tab.navigation,
                  address: tab.navigation?.address ?? tab.contentId
                },
                inputActions: props.inputActions,
                draftFile,
                readWorkspaceFile,
                t
              })
            : null
        }
        ctx.effect(
          () =>
            ctx.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              priority: 'extension',
              patterns: ['*.dwg', '*.dxf'],
              canOpen: (address: string) => address.startsWith(FILE_PREFIX),
              title: (address: string) =>
                address.startsWith(FILE_PREFIX)
                  ? decode(address.slice(address.lastIndexOf('/') + 1))
                  : t('title'),
              guide: [
                {
                  id: 'et-cad-viewer',
                  order: 10,
                  title: () => t('title'),
                  description: () => t('description')
                }
              ]
            }),
          'et-dsh-plugin: CAD tab'
        )

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register(
                { name: 'sidebar.right.pane.tab', key: TAB_ID },
                body
              )
            ),
          'et-dsh-plugin: CAD body'
        )

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab.title', () =>
              ctx.slots.register(
                { name: 'sidebar.right.pane.tab.title', key: TAB_ID },
                () => h('span', null, t('title'))
              )
            ),
          'et-dsh-plugin: CAD title'
        )

        // 与宿主附件栏共享同一会话的有序草稿,保留上传、重试、移除等原生行为。
        let draftRequest = 0
        /** 输入框附件状态(选中草稿 ID 列表)。 */
        interface MaybeAttachmentIds {
          attachmentIds?: string[]
        }
        /** 在会话输入框内绑定图纸卡片,按附件栏顺序区分同名文件。 */
        function DraftClickBridge({
          useInput,
          sessionId
        }: {
          useInput: <T>(select: (state: unknown) => T) => T
          sessionId: string
        }) {
          const marker = useRef<HTMLSpanElement | null>(null)
          const ids = useInput(
            state =>
              (state as MaybeAttachmentIds | undefined)?.attachmentIds ?? []
          )
          useEffect(() => {
            const composer = marker.current?.closest('[data-composer-card]')
            if (!composer || !ids?.length) return
            function click(event: Event) {
              const target = event.target as Element | null
              if (!target?.closest || target.closest('button')) return
              const card = target.closest('div[title]') as HTMLElement | null
              const rail = card?.closest('[role="group"]')
              if (
                !rail ||
                !rail.closest('[data-slot="conversation.input.attachments"]') ||
                card!.parentElement?.parentElement !== rail ||
                !drawingName.test(card!.title)
              )
                return
              const items = ctx.conversation?.resolveDraftAttachments?.(ids)
              if (!items || items.length !== rail.children.length) return
              const index = Array.prototype.indexOf.call(
                rail.children,
                card!.parentElement
              )
              const attachment = items[index]
              if (
                attachment?.kind !== 'file' ||
                attachment.file.name !== card!.title
              )
                return
              ctx.sidebarRight.openTab(TAB_KIND, {
                params: {
                  draftId: attachment.id,
                  sessionId,
                  requestId: 'draft-' + ++draftRequest
                }
              })
            }
            composer.addEventListener('click', click)
            return () => composer.removeEventListener('click', click)
          }, [ids, sessionId])
          return h('span', { ref: marker, hidden: true })
        }
        ctx.effect(
          () =>
            ctx.slots.inject('conversation.input.left', () =>
              ctx.slots.register(
                { name: 'conversation.input.left', id: TAB_ID },
                DraftClickBridge
              )
            ),
          'et-dsh-plugin: pending drawing attachment'
        )

        ctx.effect(() => {
          let requestId = Date.now()
          function onAttachmentClick(event: Event) {
            const card =
              event.target instanceof Element
                ? event.target.closest('[data-message-attachments] span[title]')
                : null
            const name = card?.getAttribute('title')
            if (name && drawingName.test(name)) {
              ctx.sidebarRight.openTab(TAB_KIND, {
                params: { name, requestId: String(++requestId) }
              })
            }
          }
          document.addEventListener('click', onAttachmentClick)
          return () => document.removeEventListener('click', onAttachmentClick)
        }, 'et-dsh-plugin: drawing attachment click')
      }
    }
  }
})
