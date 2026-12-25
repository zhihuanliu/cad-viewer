import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('left navigation and main workbench preserve the active session and quote only into its draft', async () => {
  const slots = new Map()
  let plugin, listener, quote, receipt
  const panels = []
  const location = {
    pathname: '/dsh/chat',
    origin: 'https://flash.example',
    search: '?panel=cad-review'
  }
  const win = {
    __ModuleLoader__: { load: entry => (plugin = entry) },
    addEventListener: (_, cb) => (listener = cb),
    removeEventListener: () => {},
    location
  }
  const react = {
    createElement: (tag, props, ...children) => ({ tag, props, children }),
    useEffect: f => f(),
    useRef: current => ({ current })
  }
  const mock = {
    window: win,
    location,
    document: { documentElement: { lang: 'en' } },
    URLSearchParams,
    queueMicrotask
  }
  runInNewContext(await readFile('dist/package/client.js', 'utf8'), mock)
  assert.equal(plugin.id, '@local/cad-review-dsh-plugin')
  const current = id => ({
    byId: { [id]: { id, title: 'A', retainedBy: { mainView: 1 } } }
  })
  let state = current('S')
  const binding = { ctx: {} }
  plugin
    .factory(() => react)
    .apply({
      effect: f => f(),
      layout: { selectPanel: p => panels.push(p) },
      sessions: {
        list: { getSnapshot: () => state },
        binding: id => (id === 'S' ? binding : undefined)
      },
      conversation: {
        input: {
          for: ctx => {
            assert.equal(ctx, binding.ctx)
            return {
              insertQuote: (text, summary) => {
                quote = { text, summary }
                return true
              }
            }
          }
        }
      },
      slots: {
        inject: (_, f) => f(),
        register: (entry, body) => slots.set(entry.name, { entry, body })
      }
    })
  await Promise.resolve()
  assert.deepEqual([...slots.keys()].sort(), ['conversation.input.dock','main', 'sidebar.panellist'])
  const nav = slots.get('sidebar.panellist')
  assert.equal(nav.entry.id, 'cad-review')
  assert.equal(nav.entry.label(), 'CAD 图纸审核工作台')
  assert.equal(slots.get('main').entry.key, nav.entry.id)
  assert.deepEqual(panels, ['cad-review'])
  const render = () =>
    slots.get('main').body({ useSessions: selector => selector(state) })
  const frame = render().children.find(c => c.tag === 'iframe')
  assert.equal(frame.props.src, '/dsh/cad-review/viewer/?session=S&lang=zh')
  const source = { postMessage: data => (receipt = data) }
  frame.props.ref.current = { contentWindow: source }
  const event = {
    source,
    origin: location.origin,
    data: {
      type: 'review-quote',
      ref: '123',
      resultId: '4',
      summary: 'A · V1',
      intent: 'review'
    }
  }
  listener({ ...event, source: {} })
  listener({ ...event, origin: 'https://other.example' })
  state = current('other')
  listener(event)
  assert.equal(quote, undefined)
  state = { byId: { ...current('S').byId, ...current('other').byId } }
  listener(event)
  assert.equal(quote, undefined)
  assert.ok(!render().children.some(c => c?.tag === 'iframe'))
  state = current('S')
  listener(event)
  assert.deepEqual(JSON.parse(quote.text), {
    type: 'cad-review/v1',
    ref: '123',
    resultId: '4',
    intent: 'review'
  })
  assert.equal(quote.summary.label, 'A · V1')
  assert.equal(receipt.ok, true)
  assert.deepEqual(panels, ['cad-review', null])
  state = { byId: {} }
  assert.ok(!render().children.some(c => c?.tag === 'iframe'))
})
