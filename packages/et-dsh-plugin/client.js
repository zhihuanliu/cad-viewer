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

    function decode(value) {
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }

    function resourcePath(address, sessionId) {
      if (!address?.startsWith(FILE_PREFIX)) return null
      const [scope, ...parts] = address.slice(FILE_PREFIX.length).split('/')
      return decode(scope) === sessionId
        ? parts.map(decode).join('/').replaceAll('\\', '/')
        : null
    }

    /**
     * 每个会话使用独立 iframe，附件索引稍晚落盘时继续等待，再打开对应图纸。
     * 侧栏列表用附件 ID 区分同名文件，聊天卡片仅提供文件名时匹配最近一次上传。
     */
    function DrawingPanel({ sessionId, navigation, t }) {
      const frame = useRef(null)
      const sequence = useRef(0)
      const handled = useRef(null)
      const [attachments, setAttachments] = useState([])
      const [ready, setReady] = useState(false)
      const [status, setStatus] = useState('loadingViewer')
      const [listFailed, setListFailed] = useState(false)
      const origin = window.location.origin
      const path = resourcePath(navigation.address, sessionId)
      const name = navigation.params?.name
      const intent = navigation.params?.requestId ?? (path || name)

      function open(attachment) {
        setStatus('opening')
        frame.current.contentWindow.postMessage(
          {
            type: 'cad.open',
            requestId: ++sequence.current,
            attachmentId: attachment.attachmentId,
            name: attachment.name
          },
          origin
        )
      }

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
          } else if (message?.requestId === sequence.current) {
            if (message.type === 'cad.opened') setStatus(null)
            if (message.type === 'cad.open-failed') setStatus('openFailed')
          }
        }
        window.addEventListener('message', onMessage)
        return () => {
          window.clearTimeout(timeout)
          window.removeEventListener('message', onMessage)
        }
      }, [origin])

      useEffect(() => {
        if (!ready || !intent || handled.current === intent) return
        const attachment = path
          ? attachments.find(item => item.path?.replaceAll('\\', '/') === path)
          : attachments.findLast(item => item.name === name)
        if (attachment) {
          handled.current = intent
          open(attachment)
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
        h(
          'div',
          { style: { padding: '6px 10px', flex: 'none', fontSize: '12px' } },
          attachments.length
            ? h(
                'select',
                {
                  'aria-label': t('attachments'),
                  disabled: !ready,
                  value: '',
                  style: { maxWidth: '100%' },
                  onChange: event => {
                    const attachment = attachments.find(
                      item => item.attachmentId === event.target.value
                    )
                    if (!attachment) return
                    handled.current = intent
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
                    item.path ?? item.name
                  )
                )
              )
            : t('empty'),
          status || listFailed
            ? h(
                'div',
                { role: 'status', style: { paddingTop: '4px' } },
                t(listFailed ? 'listFailed' : status)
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
        })
      )
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, messages),
          'et-dsh-plugin: dictionaries'
        )
        const t = ctx.locale.bind(NS)
        const body = props => {
          const { tab } = props.useTabInfo()
          return props.sessionId
            ? h(DrawingPanel, {
                key: props.sessionId,
                sessionId: props.sessionId,
                navigation: tab.navigation,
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
