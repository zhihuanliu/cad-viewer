/** DSH loads the bundled entry as a classic script via its module loader. */
import { decode, drawingName, FILE_PREFIX } from './client/api.js'
import { acuiCreateDrawingPanel } from './client/DrawingPanel.js'
import { acuiMessages as messages } from './client/messages.js'
import { acuiBindLegacyQuotes } from './client/quote-events.js'
import type { InputActions, Navigation, ReactLike } from './client/types.js'
import { acapMaxDrawingBytes } from './host/limits.js'
import { acapDraftText, acapQuotes } from './host/quotes.js'
interface Sessions {
  byId: Record<string, { id: string; retainedBy?: { mainView?: number } }>
}
function currentSession(state: Sessions) {
  const active = Object.values(state.byId).filter(
    s => (s.retainedBy?.mainView ?? 0) > 0
  )
  return active.length === 1 ? active[0].id : undefined
}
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
    const react = require('react') as ReactLike
    const { createElement: h, useRef, useEffect } = react
    const TAB_KIND = 'et-cad'
    const TAB_ID = '@local/et-dsh-plugin/et-cad-viewer'
    const NS = 'etDsh'
    const routeRoot = window.location.pathname?.startsWith('/dsh/')
      ? '/dsh/et-dsh'
      : '/et-dsh'
    const DrawingPanel = acuiCreateDrawingPanel(react, routeRoot)
    return {
      inject: {
        slots: { required: true },
        locale: { required: true },
        layout: { required: false },
        sidebarRightTabs: { required: false },
        sidebarRight: { required: false },
        sessions: { required: false },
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
        layout?: { selectPanel(key: string | null): void }
        sessions?: {
          list: { getSnapshot(): Sessions }
          binding: (
            id: string
          ) =>
            | { ctx: unknown; session: { cancel: () => Promise<unknown> } }
            | undefined
        }
        conversation?: {
          input: {
            for(ctx: unknown): InputActions & {
              state: {
                getSnapshot(): unknown
                subscribe(fn: () => void): () => void
              }
            }
          }
          resolveDraftAttachments?: (ids: string[]) => Array<{
            id: string
            kind?: string
            file: { name: string; size?: number }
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
            entry: {
              name: string
              key?: string
              id?: string
              order?: number
              label?: () => string
            },
            component?: unknown
          ) => unknown
        }
      }) {
        ctx.effect(
          () => ctx.locale.register(NS, messages),
          'et-dsh-plugin: dictionaries'
        )
        const translate = ctx.locale.bind(NS)
        const t =
          routeRoot === '/dsh/et-dsh'
            ? (key: string, params?: Record<string, unknown>) => {
                const value = messages.zh[key] ?? translate(key)
                return params
                  ? value.replace(/\{(\w+)\}/g, (token, name) =>
                      Object.hasOwn(params, name) ? String(params[name]) : token
                    )
                  : value
              }
            : translate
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
            signal.throwIfAborted()
            if (!result.ok) throw result.error
            const part = result.value!
            if (
              (part.bytes !== undefined &&
                (!Number.isSafeInteger(part.bytes) ||
                  part.bytes < 0 ||
                  part.bytes > acapMaxDrawingBytes)) ||
              offset + part.data.length > acapMaxDrawingBytes
            )
              throw new RangeError('Invalid CAD file size')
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
          const quoteDraft = props.useInput?.(state =>
            acapDraftText(state as Parameters<typeof acapDraftText>[0])
          )
          const sendingDraft = props.useInput?.(state => {
            const input = state as { draft?: string; phase?: string }
            return input &&
              ['sending', 'submitting', 'adjudicating'].includes(
                input.phase ?? ''
              )
              ? input.draft
              : undefined
          })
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
          const selected =
            params?.quoteText &&
            acapQuotes(params.quoteText, props.sessionId)[0]
          if (selected)
            return h(DrawingPanel.Snapshot, {
              sessionId: props.sessionId,
              quote: selected,
              key: params?.requestId,
              t
            })
          return props.sessionId
            ? h(DrawingPanel, {
                key: props.sessionId,
                workbench: !!ctx.layout,
                sessionId: props.sessionId,
                navigation: {
                  ...tab.navigation,
                  address: tab.navigation?.address ?? tab.contentId
                },
                quoteDraft,
                sendingDraft,
                stop: () =>
                  ctx.sessions?.binding(props.sessionId)?.session.cancel(),
                inputActions: props.inputActions,
                draftFile,
                readWorkspaceFile,
                t
              })
            : null
        }
        if (ctx.layout) {
          const panel = 'et-workbench'
          function Icon() {
            return h(
              'svg',
              {
                width: 18,
                height: 18,
                viewBox: '0 0 24 24',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.7,
                'aria-hidden': true
              },
              h('path', { d: 'M20 11V3H3v17h8M3 11h8V3m2 14 3 3 6-7' })
            )
          }
          function Views({
            renderSlot
          }: {
            renderSlot: (key: string, input: object) => unknown
          }) {
            return renderSlot('conversation.session', { view: 'chat' })
          }
          function Canvas({ sessionId }: { sessionId: string }) {
            const binding = ctx.sessions?.binding(sessionId)
            const input = binding && ctx.conversation?.input.for(binding.ctx)
            const [value, setValue] = react.useState(input?.state.getSnapshot())
            useEffect(() => {
              if (!input) return
              const refresh = () => setValue(input.state.getSnapshot())
              const unsubscribe = input.state.subscribe(refresh)
              refresh()
              return unsubscribe
            }, [input])
            const draft = acapDraftText(
              value as Parameters<typeof acapDraftText>[0]
            )
            useEffect(
              () => acuiBindLegacyQuotes(sessionId, () => draft),
              [sessionId, draft]
            )
            const actions = useRef<InputActions>({ insertQuote: () => false })
            actions.current.insertQuote = (text, summary) => {
              if (
                !input ||
                !binding ||
                !ctx.sessions ||
                ctx.sessions.binding(sessionId) !== binding ||
                currentSession(ctx.sessions.list.getSnapshot()) !== sessionId
              )
                return false
              const current = input.state.getSnapshot() as {
                draft?: string
                quotes?: { text: string }[]
              }
              const raw = [
                current.draft,
                ...(current.quotes ?? []).map(q => q.text)
              ].join('\n')
              if (
                raw.includes('cad-review/v1') ||
                (text.includes('cad-review/v1') &&
                  /cad-(?:task|context)\/v1/.test(raw))
              )
                return false
              return input.insertQuote(text, summary)
            }
            return body({
              sessionId,
              useTabInfo: () => ({ tab: {} }),
              useInput: select => select(value),
              inputActions: actions.current
            })
          }
          function Workbench({
            useSessions,
            renderFactorySlot
          }: {
            useSessions<T>(select: (state: Sessions) => T): T
            renderFactorySlot?: (
              name: string,
              props: object,
              options: object
            ) => unknown
          }) {
            const id = useSessions(currentSession)
            const chat = renderFactorySlot?.(
              'conversation.content',
              {
                variant: 'embedded',
                phase: 'active',
                hero: false,
                onWorkspaceSelected: async () => {}
              },
              { slots: { views: Views } }
            )
            return h(
              'section',
              {
                style: {
                  display: 'grid',
                  gridTemplateColumns: chat
                    ? 'minmax(0,1fr) clamp(288px,29%,460px)'
                    : 'minmax(0,1fr) auto',
                  width: '100%',
                  height: '100%',
                  minHeight: 0,
                  overflow: 'hidden'
                }
              },
              id
                ? h(Canvas, { key: id, sessionId: id })
                : h('p', { style: { margin: 'auto' } }, t('selectSession')),
              h(
                'aside',
                {
                  'data-sidebar-chat': '',
                  style: {
                    minWidth: 0,
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    borderInlineStart: '1px solid #8793a438'
                  }
                },
                chat ??
                  h(
                    'button',
                    { onClick: () => ctx.layout!.selectPanel(null) },
                    t('chat')
                  )
              )
            )
          }
          ctx.effect(() =>
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                {
                  name: 'sidebar.panellist',
                  id: panel,
                  order: -20,
                  label: () => t('workbench')
                },
                Icon
              )
            )
          )
          let requested =
            new URLSearchParams(window.location.search).get('panel') === panel
          ctx.effect(() =>
            ctx.slots.inject('main', () => {
              const dispose = ctx.slots.register(
                { name: 'main', key: panel },
                Workbench
              )
              if (requested) {
                requested = false
                queueMicrotask(() => ctx.layout!.selectPanel(panel))
              }
              return dispose
            })
          )
          return
        }
        // Older standalone DSH installations use the original tab registration.
        if (!ctx.sidebarRightTabs) return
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
          const draftText = useInput(state =>
            acapDraftText(state as Parameters<typeof acapDraftText>[0])
          )
          useEffect(
            () => acuiBindLegacyQuotes(sessionId, () => draftText),
            [sessionId, draftText]
          )
          useEffect(() => {
            function reopen(event: Event) {
              const text = (event as CustomEvent).detail
              if (
                typeof text !== 'string' ||
                !acapQuotes(text, sessionId).length
              )
                return
              // Let an already mounted drawing handle the click before opening a read-only tab.
              queueMicrotask(() => {
                if (!event.defaultPrevented)
                  ctx.sidebarRight.openTab(TAB_KIND, {
                    params: {
                      sessionId,
                      quoteText: text,
                      requestId: 'quote-' + ++draftRequest
                    }
                  })
              })
            }
            window.addEventListener('dsh-quote-activate', reopen)
            return () =>
              window.removeEventListener('dsh-quote-activate', reopen)
          }, [sessionId])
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
