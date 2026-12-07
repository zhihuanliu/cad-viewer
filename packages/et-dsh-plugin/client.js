/** 把 DSH 会话附件交给侧栏内的开源 CAD 查看器。 */
window.__ModuleLoader__.load({
  id: '@local/et-dsh-plugin',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const TAB_KIND = 'et-cad'
    const TAB_ID = '@local/et-dsh-plugin/et-cad-viewer'
    const NS = 'etDsh'
    const FILE_PREFIX = 'dsh-resource://file/session/'
    const drawingName = /\.(dwg|dxf)$/i
    // 样式随 DSH 插槽加载，继承宿主主题，并限制在插件自己的侧栏内。
    // 使用宿主主题变量（--dsw-alias-*）而非大面积品牌色：宿主右侧栏面板本身是
    // 浅蓝渐变背景，满宽亮蓝按钮会把“点击瞬间”渲染成一片蓝色，观感突兀。
    const panelStyles = `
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
      .et-cad-draft-actions {
        display: grid;
        margin-top: 7px;
      }
      .et-cad-draft-action {
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        min-height: 36px;
        padding: 5px 10px;
        border: 1px solid var(--dsw-alias-border-l3, color-mix(in srgb, CanvasText 20%, Canvas));
        border-radius: var(--dsw-radius-md, 8px);
        background: transparent;
        color: var(--dsw-alias-label-primary, CanvasText);
        font: inherit;
        font-weight: 600;
        text-align: start;
        overflow-wrap: anywhere;
        cursor: pointer;
        transition: background-color 120ms ease, border-color 120ms ease;
      }
      .et-cad-draft-action:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dsw-alias-bg-hover, CanvasText) 7%, Canvas);
        border-color: var(--dsw-alias-border-l3, color-mix(in srgb, CanvasText 20%, Canvas));
      }
      .et-cad-draft-action.is-armed {
        color: var(--dsw-alias-accent-primary, #315fdb);
        border-color: color-mix(in srgb, var(--dsw-alias-accent-primary, #315fdb) 52%, Canvas);
        background: color-mix(in srgb, var(--dsw-alias-accent-primary, #315fdb) 8%, Canvas);
      }
      .et-cad-draft-action.is-armed:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dsw-alias-accent-primary, #315fdb) 13%, Canvas);
      }
      .et-cad-draft-action:focus-visible, .et-cad-drawing-select:focus-visible {
        outline: 2px solid var(--dsw-alias-accent-primary, #315fdb);
        outline-offset: 2px;
      }
      .et-cad-draft-action:disabled:not([aria-busy="true"]) {
        color: var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 55%, Canvas));
        border-color: var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 12%, Canvas));
        background: transparent;
        cursor: default;
      }
      .et-cad-draft-action[aria-busy="true"] { cursor: progress; }
      .et-cad-action-icon {
        display: grid;
        place-items: center;
        width: 18px;
        height: 18px;
        flex: 0 0 18px;
      }
      .et-cad-action-icon::before {
        content: '';
        box-sizing: border-box;
        width: 14px;
        height: 11px;
        border: 1.5px solid currentColor;
        border-radius: 3px;
      }
      .et-cad-action-icon[data-icon="entities"]::before {
        width: 8px;
        height: 8px;
        border-radius: 2px;
        transform: translate(-3px, -3px);
        box-shadow: 5px 5px 0 -1px currentColor;
      }
      .et-cad-action-icon[data-icon="deselect"]::before {
        width: 14px;
        height: 11px;
        border: 1.5px solid currentColor;
        border-radius: 3px;
        position: relative;
      }
      .et-cad-action-icon[data-icon="deselect"]::after {
        content: '';
        position: absolute;
        inset: 3px;
        background: currentColor;
        border-radius: 1px;
      }
      .et-cad-draft-action[aria-busy="true"] .et-cad-action-icon::before {
        width: 13px;
        height: 13px;
        border-radius: 50%;
        border-inline-end-color: transparent;
        transform: none;
        box-shadow: none;
        animation: et-cad-action-spin 700ms linear infinite;
      }
      @keyframes et-cad-action-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        .et-cad-draft-action,
        .et-cad-draft-action[aria-busy="true"] .et-cad-action-icon::before {
          transition: none;
          animation: none;
        }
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
      .et-cad-toolbar-status {
        flex: 1;
        min-width: 0;
      }
      .et-cad-toolbar-source {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 600;
      }
      .et-cad-toolbar-badge {
        flex: 0 0 auto;
        margin-inline-start: auto;
        color: var(--dsw-alias-accent-primary, #315fdb);
      }
    `
    const statusKeys = [
      'title',
      'attachments',
      'empty',
      'loadingViewer',
      'opening',
      'openFailed',
      'listFailed',
      'viewerFailed',
      'waitingForAttachment',
      'description'
    ]
    const dictionaries = {
      zh: [
        'CAD 图纸',
        '会话图纸',
        '请在会话中上传 DWG 或 DXF 图纸。',
        '正在启动 CAD 查看器…',
        '正在打开图纸…',
        '无法打开图纸，请重试。',
        '无法读取会话图纸列表。',
        '无法启动 CAD 查看器。',
        '正在等待会话图纸…',
        '使用 CAD 工具栏查看 DWG 和 DXF 图纸。'
      ],
      en: [
        'CAD drawings',
        'Session drawings',
        'Upload a DWG or DXF drawing in the conversation.',
        'Starting the CAD viewer…',
        'Opening drawing…',
        'Could not open the drawing. Try again.',
        'Could not load the session drawings.',
        'Could not start the CAD viewer.',
        'Waiting for the session drawing…',
        'Preview DWG and DXF drawings with the CAD toolbar.'
      ],
      ja: [
        'CAD 図面',
        'セッションの図面',
        '会話に DWG または DXF 図面をアップロードしてください。',
        'CAD ビューアーを起動しています…',
        '図面を開いています…',
        '図面を開けませんでした。もう一度お試しください。',
        'セッションの図面一覧を取得できませんでした。',
        'CAD ビューアーを起動できませんでした。',
        'セッションの図面を待っています…',
        'CAD ツールバーで DWG および DXF 図面をプレビューします。'
      ],
      ko: [
        'CAD 도면',
        '세션 도면',
        '대화에 DWG 또는 DXF 도면을 업로드하세요.',
        'CAD 뷰어를 시작하는 중…',
        '도면을 여는 중…',
        '도면을 열 수 없습니다. 다시 시도하세요.',
        '세션 도면 목록을 불러올 수 없습니다.',
        'CAD 뷰어를 시작할 수 없습니다.',
        '세션 도면을 기다리는 중…',
        'CAD 도구 모음으로 DWG 및 DXF 도면을 미리 봅니다.'
      ],
      tr: [
        'CAD çizimleri',
        'Oturum çizimleri',
        'Sohbete bir DWG veya DXF çizimi yükleyin.',
        'CAD görüntüleyici başlatılıyor…',
        'Çizim açılıyor…',
        'Çizim açılamadı. Tekrar deneyin.',
        'Oturum çizimleri yüklenemedi.',
        'CAD görüntüleyici başlatılamadı.',
        'Oturum çizimi bekleniyor…',
        'CAD araç çubuğuyla DWG ve DXF çizimlerini önizleyin.'
      ],
      cs: [
        'Výkresy CAD',
        'Výkresy relace',
        'Nahrajte do konverzace výkres DWG nebo DXF.',
        'Spouští se prohlížeč CAD…',
        'Otevírá se výkres…',
        'Výkres nelze otevřít. Zkuste to znovu.',
        'Seznam výkresů relace nelze načíst.',
        'Prohlížeč CAD nelze spustit.',
        'Čeká se na výkres relace…',
        'Náhled výkresů DWG a DXF s panelem nástrojů CAD.'
      ],
      ar: [
        'رسومات CAD',
        'رسومات الجلسة',
        'حمّل رسمًا بتنسيق DWG أو DXF في المحادثة.',
        'جارٍ تشغيل عارض CAD…',
        'جارٍ فتح الرسم…',
        'تعذر فتح الرسم. حاول مرة أخرى.',
        'تعذر تحميل قائمة رسومات الجلسة.',
        'تعذر تشغيل عارض CAD.',
        'جارٍ انتظار رسم الجلسة…',
        'عاين رسومات DWG وDXF باستخدام شريط أدوات CAD.'
      ]
    }
    const messages = Object.fromEntries(
      Object.entries(dictionaries).map(([locale, values]) => [
        locale,
        Object.fromEntries(statusKeys.map((key, index) => [key, values[index]]))
      ])
    )
    const contextKeys = [
      'duplicateName',
      'addToChat',
      'addRectangle',
      'addEntities',
      'selectRectangle',
      'selectEntities',
      'entityCount',
      'modelSpaceOnly',
      'tooManyEntities',
      'addingContext',
      'contextStale',
      'contextAdded',
      'draftUnavailable',
      'pickHint',
      'pickArmed',
      'pickDisarm',
      'pickActiveFeedback'
    ]
    const contextCopy = {
      zh: [
        '有同名图纸，请从列表选择原图。',
        '添加到聊天',
        '添加矩形范围到聊天',
        '添加 {count} 个图元到聊天',
        '请点选一个矩形批注。',
        '请在图纸中选取图元。',
        '{count} 个图元',
        '请切换到模型空间后添加。',
        '所选图元超过 200 个，请缩小选区。',
        '正在添加到草稿…',
        '图纸或选区已变化，请重新选择。',
        '已添加到当前会话草稿。',
        '当前草稿暂时无法编辑，请稍后再试。',
        '开启后在画布中选取矩形批注或图元，确认后加入聊天。',
        '已开启选取，可在画布中选择。',
        '已关闭选取。',
        '已在画布中选取 {count} 项，准备加入聊天。'
      ],
      en: [
        'Several drawings share this name. Choose the source from the list.',
        'Add to chat',
        'Add rectangular area to chat',
        'Add objects to chat ({count})',
        'Select a rectangle markup.',
        'Select objects in the drawing.',
        '{count} objects',
        'Switch to Model space to add CAD context.',
        'Select 200 objects or fewer.',
        'Adding to draft…',
        'The drawing or selection changed. Select it again.',
        'Added to this conversation draft.',
        'The draft is unavailable for editing. Try again.',
        'While on, select a rectangle markup or objects in the canvas, then confirm to add them to chat.',
        'Selection mode on. Pick in the canvas.',
        'Selection mode off.',
        'Picked {count} item(s) in the canvas, ready to add to chat.'
      ],
      ja: [
        '同名の図面があります。一覧から元の図面を選択してください。',
        'チャットに追加',
        '矩形範囲をチャットに追加',
        '図形 {count} 個をチャットに追加',
        '矩形マークアップを選択してください。',
        '図面上の図形を選択してください。',
        '図形 {count} 個',
        'モデル空間に切り替えてから追加してください。',
        '選択する図形を 200 個以下にしてください。',
        '下書きに追加しています…',
        '図面または選択範囲が変更されました。もう一度選択してください。',
        'この会話の下書きに追加しました。',
        '下書きを編集できません。もう一度お試しください。',
        'オンにすると、キャンバスで矩形マークアップまたは図形を選択し、確認してチャットに追加できます。',
        '選択モードをオンにしました。キャンバスで選択してください。',
        '選択モードをオフにしました。',
        'キャンバスで {count} 件を選択しました。チャットに追加できます。'
      ],
      ko: [
        '이름이 같은 도면이 있습니다. 목록에서 원본을 선택하세요.',
        '채팅에 추가',
        '직사각형 영역을 채팅에 추가',
        '객체 {count}개를 채팅에 추가',
        '직사각형 마크업을 선택하세요.',
        '도면에서 객체를 선택하세요.',
        '객체 {count}개',
        '모형 공간으로 전환한 뒤 추가하세요.',
        '객체를 200개 이하로 선택하세요.',
        '초안에 추가하는 중…',
        '도면 또는 선택 항목이 변경되었습니다. 다시 선택하세요.',
        '이 대화의 초안에 추가했습니다.',
        '초안을 편집할 수 없습니다. 다시 시도하세요.',
        '켜면 캔버스에서 직사각형 마크업이나 객체를 선택하고 확인하여 채팅에 추가할 수 있습니다.',
        '선택 모드가 켜졌습니다. 캔버스에서 선택하세요.',
        '선택 모드가 꺼졌습니다.',
        '캔버스에서 {count}개를 선택했습니다. 채팅에 추가할 수 있습니다.'
      ],
      tr: [
        'Aynı adlı birden fazla çizim var. Kaynağı listeden seçin.',
        'Sohbete ekle',
        'Dikdörtgen alanı sohbete ekle',
        '{count} nesneyi sohbete ekle',
        'Bir dikdörtgen işaretlemesi seçin.',
        'Çizimdeki nesneleri seçin.',
        '{count} nesne',
        'Eklemek için model alanına geçin.',
        'En fazla 200 nesne seçin.',
        'Taslağa ekleniyor…',
        'Çizim veya seçim değişti. Yeniden seçin.',
        'Bu sohbetin taslağına eklendi.',
        'Taslak düzenlenemiyor. Tekrar deneyin.',
        'Açıkken tuvalde bir dikdörtgen işaretlemesi veya nesne seçin, sonra sohbete eklemek için onaylayın.',
        'Seçim modu açık. Tuvalde seçim yapın.',
        'Seçim modu kapalı.',
        'Tuvalde {count} öğe seçildi, sohbete eklenmeye hazır.'
      ],
      cs: [
        'Více výkresů má stejný název. Vyberte zdroj ze seznamu.',
        'Přidat do chatu',
        'Přidat obdélníkovou oblast do chatu',
        'Přidat objekty do chatu ({count})',
        'Vyberte obdélníkovou poznámku.',
        'Vyberte objekty ve výkresu.',
        'Počet objektů: {count}',
        'Před přidáním přepněte do modelového prostoru.',
        'Vyberte nejvýše 200 objektů.',
        'Přidává se do konceptu…',
        'Výkres nebo výběr se změnil. Vyberte ho znovu.',
        'Přidáno do konceptu této konverzace.',
        'Koncept nelze upravit. Zkuste to znovu.',
        'Když je režim zapnutý, vyberte na plátně obdélníkovou poznámku nebo objekty a potvrďte přidání do chatu.',
        'Režim výběru zapnut. Vyberte objekt na plátně.',
        'Režim výběru vypnut.',
        'Na plátně je vybráno {count} položek připravených k přidání do chatu.'
      ],
      ar: [
        'تشترك عدة رسومات في الاسم نفسه. اختر الرسم المصدر من القائمة.',
        'إضافة إلى المحادثة',
        'إضافة النطاق المستطيل إلى المحادثة',
        'إضافة العناصر إلى المحادثة ({count})',
        'حدد تعليماً مستطيلاً.',
        'حدد عناصر في الرسم.',
        'عدد العناصر: {count}',
        'انتقل إلى فضاء النموذج قبل الإضافة.',
        'حدد 200 عنصر أو أقل.',
        'جارٍ الإضافة إلى المسودة…',
        'تغيّر الرسم أو التحديد. أعد التحديد.',
        'تمت الإضافة إلى مسودة هذه المحادثة.',
        'لا يمكن تحرير المسودة الآن. حاول مجدداً.',
        'عند التفعيل، حدد تعليماً مستطيلاً أو عناصر في اللوحة ثم أكّد لإضافتها إلى المحادثة.',
        'وضع التحديد مفعّل. حدد في اللوحة.',
        'تم إيقاف وضع التحديد.',
        'تم تحديد {count} عنصر في اللوحة وجاهزة للإضافة إلى المحادثة.'
      ]
    }
    for (const [locale, values] of Object.entries(contextCopy)) {
      contextKeys.forEach((key, index) => {
        messages[locale][key] = values[index]
      })
    }

    function decode(value) {
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }

    function resourcePath(address, sessionId) {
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

    /**
     * 每个会话使用独立 iframe，附件索引稍晚落盘时继续等待，再打开对应图纸。
     * 聊天卡片无法区分同名附件时，要求用户从侧栏明确选择来源。
     */
    function DrawingPanel({
      sessionId,
      navigation,
      inputActions,
      readWorkspaceFile,
      t
    }) {
      const frame = useRef(null)
      const sequence = useRef(0)
      const handled = useRef(null)
      const latestContext = useRef(null)
      const pendingContext = useRef(null)
      const contextTimeout = useRef(null)
      const addToChatRef = useRef(null)
      const indexedAttachments = useRef([])
      const workspaceRead = useRef(null)
      const workspaceDrawings = useRef(new Map())
      const [attachments, setAttachments] = useState([])
      const [ready, setReady] = useState(false)
      const [status, setStatus] = useState('loadingViewer')
      const [listFailed, setListFailed] = useState(false)
      const [cadContext, setCadContext] = useState(null)
      const [contextStatus, setContextStatus] = useState(null)
      const [automaticName, setAutomaticName] = useState(null)
      const [armed, setArmed] = useState(false)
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
        workspaceDrawings.current.get(cadContext?.attachmentId) ??
        attachments.find(item => item.attachmentId === cadContext?.attachmentId)
      const ambiguous =
        automaticName &&
        attachments.filter(item => item.name === automaticName).length > 1
      const sourceReady =
        active &&
        !ambiguous &&
        status !== 'opening' &&
        status !== 'openFailed' &&
        status !== 'waitingForAttachment' &&
        status !== 'duplicateName'
      const canArm = Boolean(sourceReady) && !pendingContext.current
      const addingKind = pendingContext.current?.request.kind
      const openStatus =
        listFailed && !path
          ? 'listFailed'
          : ambiguous
            ? 'duplicateName'
            : status

      /** 向查看器 iframe 发消息。iframe 未就绪时挂起到队列，cad.ready 后补发，避免裸 postMessage 抛错。 */
      const queuedFrames = useRef([])
      function sendFrame(message, transfer) {
        const contentWindow = frame.current?.contentWindow
        if (contentWindow) {
          try {
            if (transfer?.length)
              contentWindow.postMessage(message, origin, transfer)
            else contentWindow.postMessage(message, origin)
            return true
          } catch {
            // 跨源异常（如查看器尚未完成加载），落入队列等待 cad.ready。
          }
        }
        if (message.type === 'cad.open') {
          // 打开请求带二进制，未就绪时无法可靠补发，直接放弃（状态机会转 openFailed）。
          return false
        }
        queuedFrames.current.push(message)
        return false
      }

      function open(attachment, bytes) {
        window.clearTimeout(contextTimeout.current)
        pendingContext.current = null
        latestContext.current = null
        setCadContext(null)
        setContextStatus(null)
        setArmed(false)
        sendFrame({ type: 'cad.pick-arm', armed: false })
        setStatus('opening')
        sendFrame(
          {
            type: 'cad.open',
            requestId: ++sequence.current,
            attachmentId: attachment.attachmentId,
            name: attachment.name,
            bytes
          },
          bytes ? [bytes] : undefined
        )
      }

      function addToChat(kind) {
        if (!inputActions?.insertQuote) {
          setContextStatus('draftUnavailable')
          return
        }
        if (!sourceReady || pendingContext.current) return
        const request = {
          type: 'cad.context-request',
          requestId: ++sequence.current,
          attachmentId: active.attachmentId,
          revision: cadContext.revision,
          kind
        }
        pendingContext.current = { request, source: active, automaticName }
        setContextStatus('addingContext')
        contextTimeout.current = window.setTimeout(() => {
          pendingContext.current = null
          setContextStatus('contextStale')
        }, 3000)
        sendFrame(request)
      }
      addToChatRef.current = addToChat

      /** 切换“加入聊天”选取态：开启后由画布内的确认条发起上传。 */
      function toggleArm() {
        const next = !armed
        window.clearTimeout(contextTimeout.current)
        pendingContext.current = null
        setArmed(next)
        setContextStatus(next ? 'pickArmed' : 'pickDisarm')
        sendFrame({ type: 'cad.pick-arm', armed: next })
      }

      useEffect(() => {
        // 新导航可能还在等附件进入索引，此时旧请求也已失效。
        pendingContext.current = null
        window.clearTimeout(contextTimeout.current)
        setArmed(false)
        setContextStatus(null)
      }, [intent])

      useEffect(() => {
        const controller = new AbortController()
        let timer
        async function refresh() {
          try {
            const response = await fetch(
              `/et-dsh/attachments/${encodeURIComponent(sessionId)}`,
              { signal: controller.signal, cache: 'no-store' }
            )
            if (!response.ok) throw new Error()
            const items = await response.json()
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
        function onMessage(event) {
          if (
            event.source !== frame.current?.contentWindow ||
            event.origin !== origin
          )
            return
          const message = event.data
          if (message?.type === 'cad.ready') {
            window.clearTimeout(timeout)
            setReady(true)
            setStatus(null)
            // 补发等待中的选取态消息（打开请求不再补发）。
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
            const bounds = message.bboxWcs
            const ids = message.objectIds
            const payload = {
              type: 'cad-context/v1',
              source: {
                sessionId,
                ...(source.workspace
                  ? {}
                  : { attachmentId: source.attachmentId }),
                name: source.name,
                format: source.name.split('.').at(-1).toLowerCase(),
                ...(source.path ? { path: source.path } : {})
              },
              space: 'model'
            }
            let detail
            if (
              request.kind === 'rectangle' &&
              Array.isArray(bounds) &&
              bounds.length === 4 &&
              bounds.every(Number.isFinite) &&
              bounds[0] < bounds[2] &&
              bounds[1] < bounds[3]
            ) {
              payload.bboxWcs = bounds
              detail = bounds.join(', ')
            } else if (
              request.kind === 'entities' &&
              Array.isArray(ids) &&
              ids.length > 0 &&
              ids.length <= 200 &&
              ids.every(id => typeof id === 'string' && id.length > 0)
            ) {
              payload.objectIds = ids
              detail = t('entityCount', { count: ids.length })
            } else if (request.kind === 'entities' && ids?.length > 200) {
              setContextStatus('tooManyEntities')
              return
            } else {
              setContextStatus('contextStale')
              return
            }
            const added = inputActions?.insertQuote(JSON.stringify(payload), {
              label: source.name,
              title: source.path ?? `${source.name} · ${source.attachmentId}`,
              body: detail
            })
            setContextStatus(added ? 'contextAdded' : 'draftUnavailable')
          } else if (
            message?.type === 'cad.pick-confirm' &&
            (message.kind === 'rectangle' || message.kind === 'entities')
          ) {
            setArmed(false)
            addToChatRef.current?.(message.kind)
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
        if (!ready || !path || handled.current === intent) return
        // 聊天记录沿用会话中已登记的原图，草稿中的新路径才需要读取工作区。
        if (indexedId) {
          handled.current = intent
          setAutomaticName(null)
          open({ attachmentId: indexedId, name: path.split(/[\\/]/).at(-1) })
          return
        }
        const controller = new AbortController()
        workspaceRead.current = controller
        setStatus('opening')
        setAutomaticName(null)
        async function openReference() {
          try {
            // 文件引用在草稿中已带路径，走 DSH 原有的会话授权，无需等消息落盘。
            const { absolutePath, version, bytes } = await readWorkspaceFile(
              sessionId,
              path,
              controller.signal
            )
            if (controller.signal.aborted) return
            const drawing = {
              attachmentId: `workspace:${JSON.stringify([absolutePath, version])}`,
              workspace: true,
              name: path.split(/[\\/]/).at(-1),
              path: absolutePath
            }
            handled.current = intent
            workspaceDrawings.current.set(drawing.attachmentId, drawing)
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

      /** 单一“加入聊天”开关：开启后进入画布选取态，由确认条发起上传。 */
      function renderChatAction() {
        return h(
          'button',
          {
            type: 'button',
            className: 'et-cad-draft-action' + (armed ? ' is-armed' : ''),
            'aria-pressed': armed,
            'aria-busy': Boolean(addingKind),
            disabled: (!canArm && !armed) || Boolean(addingKind),
            onClick: toggleArm
          },
          h('span', {
            className: 'et-cad-action-icon',
            'aria-hidden': true,
            'data-icon': armed ? 'deselect' : 'add'
          }),
          h('span', null, armed ? t('pickDisarm') : t('addToChat'))
        )
      }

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
        h(
          'div',
          { className: 'et-cad-draft-toolbar' },
          attachments.length
            ? h(
                'select',
                {
                  'aria-label': t('attachments'),
                  disabled: !ready,
                  value:
                    ambiguous || active?.workspace
                      ? ''
                      : (active?.attachmentId ?? ''),
                  className: 'et-cad-drawing-select',
                  onChange: event => {
                    const attachment = attachments.find(
                      item => item.attachmentId === event.target.value
                    )
                    if (!attachment) return
                    workspaceRead.current?.abort()
                    handled.current = intent
                    setAutomaticName(null)
                    open(attachment)
                  }
                },
                h('option', { value: '', disabled: true }, t('attachments')),
                attachments.map(item =>
                  h(
                    'option',
                    {
                      key: item.attachmentId,
                      value: item.attachmentId
                    },
                    item.path ??
                      (attachments.filter(other => other.name === item.name)
                        .length > 1
                        ? `${item.name} · ${item.attachmentId.slice(-12)}`
                        : item.name)
                  )
                )
              )
            : path || (intent ? null : t('empty')),
          openStatus
            ? h(
                'div',
                { role: 'status', className: 'et-cad-toolbar-note' },
                t(openStatus)
              )
            : null,
          h('div', { className: 'et-cad-draft-actions' }, renderChatAction()),
          active && !ambiguous
            ? h(
                'div',
                { className: 'et-cad-toolbar-note' },
                h(
                  'span',
                  {
                    className: 'et-cad-toolbar-source',
                    title: active.path ?? active.attachmentId
                  },
                  active.name
                ),
                h(
                  'span',
                  { className: 'et-cad-toolbar-status' },
                  armed
                    ? t('pickActiveFeedback', {
                        count: Math.min(
                          cadContext.tooMany ? 200 : cadContext.entityCount,
                          200
                        )
                      })
                    : cadContext.paperSpace
                      ? t('modelSpaceOnly')
                      : t('pickHint')
                ),
                armed && cadContext.entityCount > 0
                  ? h(
                      'span',
                      {
                        className: 'et-cad-toolbar-badge',
                        'aria-hidden': true
                      },
                      Math.min(
                        cadContext.tooMany ? 200 : cadContext.entityCount,
                        200
                      )
                    )
                  : null
              )
            : null,
          contextStatus
            ? h(
                'div',
                {
                  role: 'status',
                  className: 'et-cad-toolbar-note',
                  'data-tone': 'feedback'
                },
                t(contextStatus)
              )
            : null
        ),
        h('iframe', {
          ref: frame,
          src: `/et-dsh/viewer/?session=${encodeURIComponent(sessionId)}`,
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
        remote: { required: false },
        'remote.workspaceFiles': { required: false }
      },
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, messages),
          'et-dsh-plugin: dictionaries'
        )
        const t = ctx.locale.bind(NS)
        /** 按宿主配置的窗口读图，避免整文件上限，并拒绝拼接不同版本。 */
        async function readWorkspaceFile(sessionId, path, signal) {
          let bytes
          let version
          const chunks = []
          let offset = 0
          while (!signal.aborted) {
            const result = await ctx.remote.workspaceFiles.readBytes(
              sessionId,
              path,
              { range: { offset } },
              signal
            )
            if (!result.ok) throw result.error
            const part = result.value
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
                absolutePath: part.absolutePath,
                version,
                bytes: bytes.buffer
              }
            }
          }
          signal.throwIfAborted()
        }
        const body = props => {
          const { tab } = props.useTabInfo()
          return props.sessionId
            ? h(DrawingPanel, {
                key: props.sessionId,
                sessionId: props.sessionId,
                navigation: {
                  ...tab.navigation,
                  address: tab.navigation?.address ?? tab.contentId
                },
                inputActions: props.inputActions,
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
              canOpen: address => address.startsWith(FILE_PREFIX),
              title: address =>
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

        ctx.effect(() => {
          let requestId = Date.now()
          function onAttachmentClick(event) {
            const card =
              event.target instanceof Element
                ? event.target.closest('[data-message-attachments] span[title]')
                : null
            const name = card?.getAttribute('title')
            if (name && drawingName.test(name)) {
              ctx.sidebarRight.openTab(TAB_KIND, {
                params: { name, requestId: ++requestId }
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
