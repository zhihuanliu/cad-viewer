import type {
  InputActions,
  ReactLike
} from '../../et-dsh-plugin/client/types.js'
import { acuiLocale, acuiReviewMessages } from './messages.js'

interface Session {
  id: string
  title?: string
  retainedBy?: { mainView?: number }
}
interface Sessions {
  byId: Record<string, Session>
}
interface Host {
  effect(callback: () => unknown, name?: string): unknown
  slots: {
    inject(name: string, fn: () => unknown): unknown
    register(
      entry: {
        name: string
        id?: string
        key?: string
        order?: number
        label?: () => string
      },
      body: unknown
    ): unknown
  }
  layout: { selectPanel(key: string | null): void }
  sessions: {
    list: { getSnapshot(): Sessions }
    binding(id: string): { ctx: unknown } | undefined
  }
  conversation: { input: { for(ctx: unknown): InputActions } }
}
interface PanelProps {
  useSessions<T>(selector: (state: Sessions) => T): T
}
const plugin = '@local/cad-review-dsh-plugin'
const panel = 'cad-review'
const base =
  (location.pathname.startsWith('/dsh/') ? '/dsh' : '') + '/cad-review'
const locale = () =>
  acuiLocale(document.documentElement.lang || navigator.language)
// Global main panels receive no sessionId. Match the selection retained by DSH's main view.
function selected(state: Sessions) {
  return Object.values(state.byId).find(s => (s.retainedBy?.mainView ?? 0) > 0)
}
const loader = (
  window as unknown as { __ModuleLoader__: { load(module: unknown): void } }
).__ModuleLoader__
loader.load({
  id: plugin,
  factory(require: (id: string) => unknown) {
    const {
      createElement: h,
      useEffect,
      useRef
    } = require('react') as ReactLike
    function Icon({ size = 18 }: { size?: number }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': true,
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinejoin: 'round'
        },
        h('path', { d: 'M10 21H3V3h18v9M3 12h9V3m1 15 3 3 6-7' })
      )
    }
    return {
      inject: ['slots', 'layout', 'sessions', 'conversation'],
      apply(ctx: Host) {
        const chat = () => ctx.layout.selectPanel(null)
        function Workbench({ useSessions }: PanelProps) {
          const lang = locale()
          const t = acuiReviewMessages[lang]
          const session = useSessions(selected)
          const sessionId = session?.id
          const frame = useRef<HTMLIFrameElement | null>(null)
          useEffect(() => {
            if (!sessionId) return
            function receive(e: MessageEvent) {
              const source = frame.current?.contentWindow
              if (
                !sessionId ||
                !source ||
                e.source !== source ||
                e.origin !== location.origin ||
                e.data?.type !== 'review-quote' ||
                selected(ctx.sessions.list.getSnapshot())?.id !== sessionId
              )
                return
              const { ref, summary, resultId, intent } = e.data
              if (typeof ref !== 'string' || typeof summary !== 'string') return
              const binding = ctx.sessions.binding(sessionId)
              let ok = false
              if (binding) {
                const input = ctx.conversation.input.for(binding.ctx)
                const detail =
                  intent === 'ask' ? t.ask : intent === 'review' ? t.review : ''
                ok =
                  ctx.sessions.binding(sessionId) === binding &&
                  input.insertQuote(
                    JSON.stringify({
                      type: 'cad-review/v1',
                      ref,
                      resultId,
                      intent
                    }),
                    { label: summary, body: detail, title: summary }
                  )
              }
              source.postMessage({ type: 'review-added', ok }, location.origin)
              if (ok) chat()
            }
            window.addEventListener('message', receive)
            return () => window.removeEventListener('message', receive)
          }, [sessionId, lang])
          return h(
            'section',
            {
              style: {
                display: 'flex',
                flexDirection: 'column',
                width: '100%',
                height: '100%',
                minHeight: 0,
                background: '#101823',
                color: '#d7e3ee'
              }
            },
            h(
              'header',
              {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  padding: '12px 16px',
                  gap: 10
                }
              },
              h(Icon, {}),
              h('strong', null, t.title),
              h(
                'span',
                {
                  style: {
                    flex: 1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    opacity: 0.74
                  }
                },
                session?.title
              ),
              h(
                'button',
                {
                  type: 'button',
                  onClick: chat,
                  style: {
                    cursor: 'pointer',
                    background: '#223749',
                    color: '#d7efff',
                    border: 0,
                    borderRadius: 6,
                    padding: '6px 12px'
                  }
                },
                t.chat
              )
            ),
            sessionId
              ? h('iframe', {
                  key: sessionId,
                  ref: frame,
                  title: t.title,
                  allowFullScreen: true,
                  style: {
                    display: 'block',
                    border: 0,
                    width: '100%',
                    flex: 1,
                    minHeight: 0
                  },
                  src:
                    base +
                    '/viewer/?' +
                    new URLSearchParams({ session: sessionId, lang })
                })
              : h('p', { style: { margin: 'auto', padding: 24 } }, t.guide)
          )
        }
        ctx.effect(() =>
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: panel,
                order: -20,
                label: () => acuiReviewMessages[locale()].title
              },
              Icon
            )
          )
        )
        let requested =
          new URLSearchParams(location.search).get('panel') === panel
        ctx.effect(() =>
          ctx.slots.inject('main', () => {
            const dispose = ctx.slots.register(
              { name: 'main', key: panel },
              Workbench
            )
            if (requested) {
              requested = false
              queueMicrotask(() => ctx.layout.selectPanel(panel))
            }
            return dispose
          })
        )
      }
    }
  }
})
