import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { URLSearchParams } from 'node:url'
import { runInNewContext } from 'node:vm'

test('design uses the full canvas and refuses cross-session or mixed drafts', async () => {
  const source = await readFile('dist/package/client.js', 'utf8')
  let plugin
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {},
    useRef: current => ({ current }),
    useState: value => [value, () => {}]
  }
  const window = {
    __ModuleLoader__: {
      load: ({ factory }) => {
        plugin = factory(() => react)
      }
    },
    location: { pathname: '/dsh/', search: '' }
  }
  runInNewContext(source, { window, URLSearchParams })
  const slots = new Map(),
    quotes = []
  const binding = { ctx: {} }
  const session = { id: 'current', retainedBy: { mainView: 1 } }
  const state = { byId: { current: session } }
  const input = {
    state: { getSnapshot: () => ({ quotes }) },
    insertQuote: text => {
      quotes.push({ text })
      return true
    }
  }
  plugin.apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => k => k },
    layout: { selectPanel() {} },
    slots: {
      inject: (_, fn) => fn(),
      register: (entry, component) =>
        slots.set(entry.name, { entry, component })
    },
    sessions: { binding: () => binding, list: { getSnapshot: () => state } },
    conversation: { input: { for: () => input } }
  })
  assert.deepEqual([...slots.keys()], ['conversation.input.dock','sidebar.panellist', 'main'])
  assert.equal(slots.get('sidebar.panellist').entry.label(), 'CAD 辅助设计工作台')
  const main = slots.get('main')
  assert.equal(main.entry.key, 'et-workbench')
  const tree = main.component({
    useSessions: f => f(state),
    renderFactorySlot: () => assert.fail('no embedded chat')
  })
  const [canvas] = tree.children
  assert.equal(tree.children.length,1)
  const { props } = canvas.type(canvas.props)
  assert.equal(props.workbench, true)
  assert.equal(props.sessionId, 'current')
  const insert = props.inputActions.insertQuote
  quotes.push({text:'{"type":"cad-review/v1"}'})
  assert.equal(insert('{"type":"cad-task/v1"}'), false)
  quotes.length = 0
  session.retainedBy.mainView = 0
  assert.equal(insert('{"type":"cad-review/v1"}'), false)
  assert.equal(quotes.length, 0)
})

test('workbench has one page and owns every declared tool', async () => {
  const { wanwu } = JSON.parse(await readFile('package.json', 'utf8'))
  const client = JSON.parse(await readFile('wanwu.client.json', 'utf8'))
  const { member, pages, tools } = wanwu.capabilities
  assert.equal(member.length, 1)
  assert.equal(member[0].kind, 'workbench')
  assert.equal(pages.length, 1)
  assert.deepEqual(member[0].entries.pages, [pages[0].id])
  assert.deepEqual(
    member[0].entries.tools,
    tools.map(t => t.name)
  )
  assert.deepEqual(
    client.slots.filter(s=>s.name!=='conversation.input.dock').map(s => s.id),
    [pages[0].id, pages[0].id]
  )
})
