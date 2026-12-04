/** 在 DSH 插槽与草稿接口的边界验证 CAD 引用的传递。 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('sidebar preserves attachment identity and reads workspace references without sending', async () => {
  const source = await readFile(
    new URL('../client.js', import.meta.url),
    'utf8'
  )
  const origin = 'http://dsh.test'
  const frameMessages = []
  const quotes = []
  const workspaceReads = []
  const sources = [
    { attachmentId: 'older', name: 'same.dxf' },
    { attachmentId: 'chosen', name: 'same.dxf', path: 'C:\\drawings\\same.dxf' }
  ]
  const child = {
    postMessage: (message, target) => {
      assert.equal(target, origin)
      frameMessages.push(message)
    }
  }
  const listeners = new Map()
  const timers = new Set()
  const hostWindow = {
    location: { origin },
    __ModuleLoader__: {
      load({ factory }) {
        plugin = factory(() => react)
      }
    },
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: name => listeners.delete(name),
    setTimeout(fn, ms) {
      const id = setTimeout(fn, ms)
      timers.add(id)
      return id
    },
    clearTimeout
  }
  const hooks = []
  let cursor = 0
  let effects = []
  let plugin
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef(value) {
      const index = cursor++
      return (hooks[index] ??= { current: value })
    },
    useState(value) {
      const index = cursor++
      hooks[index] ??= { value }
      return [
        hooks[index].value,
        next => {
          hooks[index].value = next
        }
      ]
    },
    useEffect(fn, deps) {
      const index = cursor++
      const previous = hooks[index]
      if (
        previous?.deps.length === deps.length &&
        deps.every((value, i) => Object.is(previous.deps[i], value))
      )
        return
      hooks[index] = { deps }
      effects.push(() => {
        previous?.dispose?.()
        hooks[index].dispose = fn()
      })
    }
  }
  const slots = new Map()
  try {
    runInNewContext(source, {
      window: hostWindow,
      document: { addEventListener() {}, removeEventListener() {} },
      AbortController,
      fetch: async () => ({ ok: true, json: async () => sources })
    })
    plugin.apply({
      effect: apply => apply(),
      locale: { register() {}, bind: () => key => key },
      sidebarRightTabs: { register() {} },
      remote: {
        workspaceFiles: {
          async readBytes(sessionId, path, { range }, signal) {
            assert.equal(signal.aborted, false)
            workspaceReads.push({ sessionId, path, offset: range.offset })
            return {
              ok: true,
              value: {
                absolutePath: 'C:/plans/floor 1.dxf',
                version: 'v1',
                bytes: 3,
                offset: range.offset,
                eof: range.offset === 2,
                data:
                  range.offset === 0 ? Uint8Array.of(1, 2) : Uint8Array.of(3)
              }
            }
          }
        }
      },
      slots: {
        inject: (_name, register) => register(),
        register: ({ name }, component) => slots.set(name, component)
      }
    })
    const panel = slots.get('sidebar.right.pane.tab')({
      sessionId: 's',
      useTabInfo: () => ({
        tab: { navigation: { params: { name: 'same.dxf' } } }
      }),
      inputActions: {
        insertQuote(text, summary) {
          quotes.push({ text, summary })
          return true
        },
        submit: () => assert.fail('CAD must not submit the draft')
      }
    })
    function render() {
      cursor = 0
      effects = []
      const tree = panel.type(panel.props)
      tree.children.find(node => node.type === 'iframe').props.ref.current = {
        contentWindow: child
      }
      effects.forEach(apply => apply())
      return tree.children[0].children
    }
    const receive = (data, messageOrigin = origin) =>
      listeners.get('message')({ source: child, origin: messageOrigin, data })

    render()
    receive({ type: 'cad.ready' })
    await new Promise(resolve => setImmediate(resolve))
    render()
    const sidebar = render()
    assert.equal(frameMessages.length, 0)
    const select = sidebar[0]
    assert.equal(select.type, 'select')
    select.props.onChange({ target: { value: 'chosen' } })
    assert.equal(frameMessages.at(-1).attachmentId, 'chosen')
    receive({ type: 'cad.opened', requestId: frameMessages.at(-1).requestId })
    receive({
      type: 'cad.context-state',
      revision: 3,
      attachmentId: 'chosen',
      hasBounds: true
    })
    const actions = render()[2]
    assert.equal(actions.props.className, 'et-cad-draft-actions')
    assert.equal(actions.children.length, 1)
    assert.equal(actions.children[0].props.disabled, false)
    actions.children[0].props.onClick()
    const pendingActions = render()[2]
    assert.equal(pendingActions.children[0].props['aria-busy'], true)
    assert.equal(pendingActions.children[0].props.disabled, true)
    const request = frameMessages.at(-1)
    assert.equal(request.kind, 'rectangle')
    const response = {
      type: 'cad.context-snapshot',
      attachmentId: 'chosen',
      revision: 3,
      requestId: request.requestId,
      bboxWcs: [-20, -10, 50, 40]
    }
    receive(response, 'http://other.test')
    assert.equal(quotes.length, 0)
    receive(response)
    receive(response)
    assert.equal(quotes.length, 1)

    function selection(hasBounds, entityCount) {
      receive({
        type: 'cad.context-state',
        attachmentId: 'chosen',
        revision: 4,
        hasBounds,
        entityCount
      })
      return render()[2].children[0]
    }
    assert.equal(selection(false, 0).props.disabled, true)
    selection(false, 2).props.onClick()
    assert.equal(frameMessages.at(-1).kind, 'entities')
    receive({
      type: 'cad.context-stale',
      requestId: frameMessages.at(-1).requestId
    })
    const picker = selection(true, 2)
    assert.equal(picker.type, 'select')
    assert.deepEqual(
      picker.children.map(option => option.props.value),
      ['', 'rectangle', 'entities']
    )
    picker.props.onChange({ target: { value: 'entities' } })
    assert.equal(frameMessages.at(-1).kind, 'entities')
    receive({
      type: 'cad.context-stale',
      requestId: frameMessages.at(-1).requestId
    })

    const fileTab = address =>
      slots.get('sidebar.right.pane.tab')({
        sessionId: 's',
        inputActions: panel.props.inputActions,
        useTabInfo: () => ({ tab: { contentId: address, navigation: {} } })
      }).props
    panel.props = fileTab('dsh-resource://file/session/s/C:/drawings/same.dxf')
    render()
    assert.equal(frameMessages.at(-1).attachmentId, 'chosen')
    assert.equal(frameMessages.at(-1).type, 'cad.open')
    panel.props = fileTab(
      'dsh-resource://file/session/s/C:/plans/floor%201.dxf'
    )
    render()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(workspaceReads, [
      { sessionId: 's', path: 'C:/plans/floor 1.dxf', offset: 0 },
      { sessionId: 's', path: 'C:/plans/floor 1.dxf', offset: 2 }
    ])
    const workspaceOpen = frameMessages.at(-1)
    assert.equal(workspaceOpen.type, 'cad.open')
    assert.equal(workspaceOpen.name, 'floor 1.dxf')
    assert.deepEqual([...new Uint8Array(workspaceOpen.bytes)], [1, 2, 3])
    receive({ type: 'cad.opened', requestId: workspaceOpen.requestId })
    receive({
      type: 'cad.context-state',
      attachmentId: workspaceOpen.attachmentId,
      revision: 5,
      hasBounds: true
    })
    render()[2].children[0].props.onClick()
    receive({
      ...response,
      attachmentId: workspaceOpen.attachmentId,
      revision: 5,
      requestId: frameMessages.at(-1).requestId
    })
    assert.deepEqual(JSON.parse(quotes.at(-1).text).source, {
      sessionId: 's',
      name: 'floor 1.dxf',
      format: 'dxf',
      path: 'C:/plans/floor 1.dxf'
    })
    assert.deepEqual(JSON.parse(quotes[0].text), {
      type: 'cad-context/v1',
      source: {
        sessionId: 's',
        attachmentId: 'chosen',
        name: 'same.dxf',
        format: 'dxf',
        path: sources[1].path
      },
      space: 'model',
      bboxWcs: [-20, -10, 50, 40]
    })

    render()[2].children[0].props.onClick()
    receive({
      type: 'cad.context-state',
      revision: 4,
      attachmentId: 'older',
      hasBounds: true
    })
    receive({ ...response, requestId: frameMessages.at(-1).requestId })
    assert.equal(quotes.length, 2)
  } finally {
    hooks.forEach(hook => hook.dispose?.())
    timers.forEach(clearTimeout)
  }
})
