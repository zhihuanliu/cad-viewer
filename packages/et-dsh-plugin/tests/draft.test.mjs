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

    // 单一“加入聊天”开关：开启选取态后由画布确认条驱动上传。
    const actions = render()[2]
    assert.equal(actions.props.className, 'et-cad-draft-actions')
    assert.equal(actions.children.length, 1)
    const arm = actions.children[0]
    assert.equal(arm.props.type, 'button')
    assert.equal(arm.props['aria-pressed'], false)
    arm.props.onClick()
    const armedButton = render()[2].children[0]
    assert.equal(armedButton.props['aria-pressed'], true)
    assert.equal(armedButton.props.className.includes('is-armed'), true)
    assert.equal(frameMessages.at(-1).type, 'cad.pick-arm')
    assert.equal(frameMessages.at(-1).armed, true)
    receive({ type: 'cad.pick-confirm', kind: 'rectangle' })
    const request = frameMessages.at(-1)
    assert.equal(request.type, 'cad.context-request')
    assert.equal(request.kind, 'rectangle')
    assert.equal(request.attachmentId, 'chosen')
    assert.equal(request.revision, 3)
    // 确认后立即退出选取态，并等待画布快照回传。
    assert.equal(render()[2].children[0].props['aria-pressed'], false)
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

    // 图元选择路径：确认条发 entities，host 转成图元请求。
    receive({
      type: 'cad.context-state',
      attachmentId: 'chosen',
      revision: 4,
      hasBounds: false,
      entityCount: 2
    })
    render()
    receive({ type: 'cad.pick-confirm', kind: 'entities' })
    assert.equal(frameMessages.at(-1).type, 'cad.context-request')
    assert.equal(frameMessages.at(-1).kind, 'entities')
    receive({
      type: 'cad.context-stale',
      requestId: frameMessages.at(-1).requestId
    })

    // 聊天卡片引用的文件路径直接打开索引中的原图。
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
    receive({ type: 'cad.opened', requestId: frameMessages.at(-1).requestId })

    // 草稿中的新路径走工作区读取。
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
    render()
    render()[2].children[0].props.onClick()
    assert.equal(frameMessages.at(-1).type, 'cad.pick-arm')
    assert.equal(frameMessages.at(-1).armed, true)
    receive({ type: 'cad.pick-confirm', kind: 'rectangle' })
    const workspaceRequest = frameMessages.at(-1)
    assert.equal(workspaceRequest.type, 'cad.context-request')
    assert.equal(workspaceRequest.revision, 5)
    receive({
      ...response,
      attachmentId: workspaceOpen.attachmentId,
      revision: 5,
      requestId: workspaceRequest.requestId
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

    // 上下文已切换到另一附件后，旧 revision 的响应不落草稿。
    render()[2].children[0].props.onClick()
    receive({
      type: 'cad.context-state',
      revision: 4,
      attachmentId: 'older',
      hasBounds: true
    })
    receive({ type: 'cad.pick-confirm', kind: 'rectangle' })
    assert.equal(frameMessages.at(-1).type, 'cad.context-request')
    receive({ ...response, requestId: frameMessages.at(-1).requestId })
    assert.equal(quotes.length, 2)
  } finally {
    hooks.forEach(hook => hook.dispose?.())
    timers.forEach(clearTimeout)
  }
})
