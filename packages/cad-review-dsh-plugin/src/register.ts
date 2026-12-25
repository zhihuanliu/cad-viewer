import {acuiRegisterWorkbench, acuiWorkbenchDock, acuiNavigate, acuiDestination, acuiRemember, acuiAvailable} from '@local/cad-workbench-core/dsh/client'
import type {
  InputActions,
  ReactLike
} from '@local/cad-workbench-core/dsh/client'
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
  const active = Object.values(state.byId).filter(
    s => (s.retainedBy?.mainView ?? 0) > 0
  )
  return active.length === 1 ? active[0] : undefined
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
        ctx.effect(()=>acuiRegisterWorkbench('review',acuiReviewMessages[locale()].title,
           ()=>selected(ctx.sessions.list.getSnapshot())?.id,panel=>ctx.layout.selectPanel(panel)))
        ctx.effect(()=>ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register(
          {name:'conversation.input.dock',id:'cad-review-shortcut',order:31},
          acuiWorkbenchDock(require('react') as ReactLike,'review')
        )))
        function Workbench({ useSessions }: PanelProps) {
          const lang = locale()
          const t = acuiReviewMessages[lang]
          const session = useSessions(selected)
          const sessionId = session && ctx.sessions.binding(session.id) ? session.id : undefined
          const hint=sessionId?acuiDestination(sessionId,'review'):undefined
          const params = new URLSearchParams({session:sessionId??'',lang})
          if(acuiAvailable('design'))params.set('design','1')
          if(hint?.drawingId && hint.version) {
             params.set('drawingId',hint.drawingId)
             params.set('version',String(hint.version))
          } else if(hint?.attachmentId)params.set('attachmentId',hint.attachmentId)
          const frame = useRef<HTMLIFrameElement | null>(null)
          useEffect(() => {
            if (!sessionId) return
            acuiRemember(sessionId,'review')
            function receive(e: MessageEvent) {
              const source = frame.current?.contentWindow
              if (
                !sessionId ||
                !source ||
                e.source !== source ||
                e.origin !== location.origin ||
                selected(ctx.sessions.list.getSnapshot())?.id !== sessionId
              )
                return
              if(e.data?.type==='cad.navigate'){
                const {target,drawingId,version,attachmentId}=e.data
                if(target==='chat')acuiNavigate(sessionId,'chat')
                if(target==='design'){
                  if(typeof drawingId==='string' && Number.isSafeInteger(version) && version>0)
                    acuiNavigate(sessionId,'design',{drawingId,version})
                  else if(typeof attachmentId==='string')acuiNavigate(sessionId,'design',{attachmentId})
                }
                return
              }
              if(e.data?.type!=='review-quote')return
              const { ref, summary, resultId, intent } = e.data
              if (typeof ref !== 'string' || typeof summary !== 'string') return
              const binding = ctx.sessions.binding(sessionId)
              let ok = false
              if (binding) {
                const input = ctx.conversation.input.for(binding.ctx)
                const snapshot=(input as InputActions & {state?:{getSnapshot():{draft?:string;quotes?:{text:string}[]}}}).state?.getSnapshot()
                if(snapshot && /cad-(?:context|task|review)\/v1/.test([snapshot.draft,...(snapshot.quotes??[]).map(q=>q.text)].join('\n'))){
                  source.postMessage({type:'review-added',ok:false},location.origin)
                  return
                }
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
                    params
                })
              : h('p', { style: { margin: 'auto', padding: 24 } }, t.chooseSession)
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
