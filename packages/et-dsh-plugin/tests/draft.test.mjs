/** 在 DSH 插槽与草稿接口的边界验证 CAD 引用的传递。 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'
import { runInNewContext } from 'node:vm'

test('native sidebar preserves attachment identity and reads workspace references without sending', () =>
  checkSidebar('/et-dsh'))

test('Flash sidebar inserts CAD references into the chat draft under the /dsh prefix', () =>
  checkSidebar('/dsh/et-dsh'))

async function checkSidebar(routeRoot) {
  const source = await readFile(
    new URL('../dist/package/client.js', import.meta.url),
    'utf8'
  )
  const origin = 'http://dsh.test'
  const frameMessages = []
  const quotes = []
  const workspaceReads = []
  const lateVersion = Promise.withResolvers()
  const versionId = 'version:d-0123456789abcdef0123:2'
  let versionSignal
  let viewerTimeouts = 0
  const draftFile = { name: 'same.dxf' }
  const contentId = 'sha256:' + 'ab'.repeat(32)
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
    location: {
      origin,
      pathname: routeRoot.startsWith('/dsh/') ? '/dsh/' : '/'
    },
    __ModuleLoader__: {
      load({ factory }) {
        plugin = factory(() => react)
      }
    },
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: name => listeners.delete(name),
    setTimeout(fn, ms) {
      if (ms === 20000) viewerTimeouts++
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
      Worker: class {
        postMessage(file) {
          assert.equal(file, draftFile)
          queueMicrotask(() =>
            this.onmessage({
              data: {
                bytes: Uint8Array.of(7, 8).buffer,
                attachmentId: contentId
              }
            })
          )
        }
        terminate() {}
      },
      fetch: async (path, options) => {
        assert.ok(path.startsWith(routeRoot + '/'))
        if (path.includes('/drawings?'))
          return {
            ok: true,
            json: async () => ({
              drawings: [
                {
                  drawingId: 'd-0123456789abcdef0123',
                  name: 'saved.dxf',
                  currentVersion: 2
                }
              ]
            })
          }
        if (path.includes('/versions/2')) {
          versionSignal = options.signal
          return {
            ok: true,
            headers: { get: () => null },
            arrayBuffer: () => lateVersion.promise
          }
        }
        return { ok: true, json: async () => sources }
      }
    })
    plugin.apply({
      effect: apply => apply(),
      locale: { register() {}, bind: () => key => key },
      sidebarRightTabs: { register() {} },
      conversation: {
        resolveDraftAttachments: () => [{ id: 'draft-1', file: draftFile }]
      },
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
    if (routeRoot.startsWith('/dsh/'))
      assert.equal(panel.props.t('entityCount', { count: 2 }), '2 个图元')
    function render() {
      cursor = 0
      effects = []
      const tree = panel.type(panel.props)
      const iframe = tree.children.find(node => node?.type === 'iframe')
      assert.equal(iframe.props.src, `${routeRoot}/viewer/?session=s`)
      iframe.props.ref.current = {
        contentWindow: child
      }
      effects.forEach(apply => apply())
      return tree.children
    }
    const receive = (data, messageOrigin = origin) =>
      listeners.get('message')({ source: child, origin: messageOrigin, data })

    render()
    receive({ type: 'cad.ready' })
    await new Promise(resolve => setImmediate(resolve))
    render()
    const sidebar = render()
    assert.equal(frameMessages.length, 0)
    const files = sidebar[1].children.at(-1)
    files.children
      .flat()
      .find(node => node?.props?.key === 'chosen')
      .props.onClick()
    assert.equal(frameMessages.at(-1).attachmentId, 'chosen')
    receive({ type: 'cad.opened', requestId: frameMessages.at(-1).requestId })
    receive({
      type: 'cad.context-state',
      revision: 3,
      attachmentId: 'chosen',
      hasBounds: true
    })

    assert.ok(
      render().every(item => item?.props?.className !== 'et-cad-draft-actions')
    )
    receive({ type: 'cad.pick-confirm', kind: 'rectangle' })
    const request = frameMessages.at(-1)
    assert.equal(request.type, 'cad.context-request')
    assert.equal(request.kind, 'rectangle')
    assert.equal(request.attachmentId, 'chosen')
    assert.equal(request.revision, 3)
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

    // 草稿 ID 始终属于输入框；发给模型的引用携带 DSH 的内容 ID。
    const draftProps = ids =>
      slots.get('sidebar.right.pane.tab')({
        sessionId: 's',
        inputActions: panel.props.inputActions,
        useInput: select => select({ attachmentIds: ids }),
        useTabInfo: () => ({
          tab: {
            navigation: {
              params: {
                draftId: 'draft-1',
                sessionId: 's',
                requestId: 'draft-click'
              }
            }
          }
        })
      }).props
    panel.props = draftProps(['draft-1'])
    render()
    await new Promise(resolve => setImmediate(resolve))
    const localOpen = frameMessages.at(-1)
    assert.equal(localOpen.attachmentId, contentId)
    assert.deepEqual([...new Uint8Array(localOpen.bytes)], [7, 8])
    receive({ type: 'cad.opened', requestId: localOpen.requestId })
    receive({
      type: 'cad.context-state',
      attachmentId: contentId,
      revision: 8,
      entityCount: 1
    })
    render()
    receive({ type: 'cad.pick-confirm', kind: 'entities' })
    receive({
      type: 'cad.context-snapshot',
      attachmentId: contentId,
      revision: 8,
      requestId: frameMessages.at(-1).requestId,
      objectIds: ['1A']
    })
    panel.props = draftProps([])
    render()
    assert.equal(quotes.length, 3)
    const localQuote = JSON.parse(quotes.at(-1).text)
    assert.equal(localQuote.source.attachmentId, contentId)
    assert.deepEqual(localQuote.objectIds, ['1A'])
    // Two documents can have the same revision. A reply belongs to its original attachment only.
    receive({ type: 'cad.pick-confirm', kind: 'rectangle' })
    const pending = frameMessages.at(-1)
    assert.equal(pending.type, 'cad.context-request')
    receive({ type: 'cad.context-state', attachmentId: 'older', revision: 8 })
    receive({
      ...response,
      attachmentId: contentId,
      revision: 8,
      requestId: pending.requestId
    })
    assert.equal(quotes.length, 3)
    panel.props = draftProps(['draft-1'])
    render()
    receive({
      type: 'cad.context-state',
      attachmentId: contentId,
      revision: 9,
      reviewReady: false
    })
    render()
    const point = {
      type: 'cad.quote',
      attachmentId: contentId,
      quoteId: 'a',
      version: 2,
      readOnly: true,
      taskId: 't-123456789abc',
      drawingId: 'd-0123456789abcdef0123',
      fingerprint: 'ab'.repeat(32),
      pointWcs: [12, 34],
      hit: { objectId: '1A', type: 'LINE', layer: '0' }
    }
    receive(point)
    assert.match(
      quotes.at(-1).summary.label,
      routeRoot.startsWith('/dsh/') ? /V2.*只读引用/ : /V2.*quoteReadOnly/
    )
    receive({ ...point, quoteId: 'foreign', fingerprint: 'two' })
    assert.equal(frameMessages.at(-1).type, 'cad.quote-conflict')
    const first = quotes.at(-1).text
    assert.equal(JSON.parse(first).hit.objectId, '1A')
    assert.equal(JSON.parse(first).source.version, 2)
    assert.equal(JSON.parse(first).source.drawingId, point.drawingId)
    assert.equal(JSON.parse(first).fingerprint, point.fingerprint)
    receive({
      ...point,
      quoteId: 'b',
      pointWcs: undefined,
      hit: undefined,
      bboxWcs: [1, 2, 3, 4]
    })
    assert.equal(quotes.length, 5)
    receive({ ...point, quoteId: 'c', taskId: 't-abcdef123456' })
    assert.equal(frameMessages.at(-1).type, 'cad.quote-conflict')
    assert.equal(quotes.length, 5)
    listeners.get('dsh-quote-activate')({ detail: first, preventDefault() {} })
    assert.equal(frameMessages.at(-1).type, 'cad.quote-focus')
    listeners.get('dsh-quote-hover')({ detail: { text: first, active: true } })
    assert.equal(frameMessages.at(-1).type, 'cad.quote-hover')
    assert.equal(frameMessages.at(-1).quote.quoteId, 'a')
    listeners.get('dsh-quote-hover')({ detail: { text: first, active: false } })
    assert.equal(frameMessages.at(-1).quote, undefined)
    panel.props.quoteDraft = first
    render()
    assert.equal(frameMessages.at(-1).type, 'cad.quote-list')
    assert.deepEqual(
      [...frameMessages.at(-1).list].map(q => q.quoteId),
      ['a']
    )
    panel.props.sendingDraft = first
    render()
    assert.equal(frameMessages.at(-1).list.length, 1)
    panel.props.sendingDraft = undefined
    render()
    assert.equal(frameMessages.at(-1).list.length, 1)
    panel.props.sendingDraft = first
    render()
    panel.props.sendingDraft = undefined
    panel.props.quoteDraft = ''
    render()
    assert.equal(frameMessages.at(-1).list.length, 0)
    assert.equal(frameMessages.at(-1).sent, true)
    listeners.get('dsh-quote-activate')({ detail: first, preventDefault() {} })
    assert.equal(frameMessages.at(-1).type, 'cad.quote-focus')
    assert.equal(quotes.length, 5)

    // A completed download can still settle after abort. Only the last choice may open.
    receive({ type: 'cad.file-select', attachmentId: versionId })
    await new Promise(resolve => setImmediate(resolve))
    receive({ type: 'cad.file-select', attachmentId: 'chosen' })
    lateVersion.resolve(Uint8Array.of(1).buffer)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(frameMessages.at(-1).attachmentId, 'chosen')
    assert.equal(versionSignal.aborted, true)
    panel.props.inputActions = { ...panel.props.inputActions }
    render()
    assert.equal(
      viewerTimeouts,
      1,
      're-render must not rearm the startup timeout'
    )
    draftFile.size = 128 * 1024 * 1024 + 1
    panel.props = draftProps(['draft-1'])
    panel.props.navigation.params.requestId = 'oversized-draft'
    render()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(frameMessages.at(-1).attachmentId, 'chosen')
    assert.match(
      render()[0].children[0],
      routeRoot.startsWith('/dsh/') ? /128 MiB/ : /drawingTooLarge/
    )
  } finally {
    hooks.forEach(hook => hook.dispose?.())
    timers.forEach(clearTimeout)
  }
}
test('draft attachment clicks select the exact File from the scoped composer rail', async () => {
  const slots = new Map()
  const opened = []
  const callbacks = new Map()
  let plugin
  let effect
  const composer = {
    addEventListener: (key, fn) => callbacks.set(key, fn),
    removeEventListener: key => callbacks.delete(key)
  }
  const marker = { current: { closest: () => composer } }
  const react = {
    createElement: (type, props) => ({ type, props }),
    useRef: () => marker,
    useEffect: fn => {
      effect = fn
    }
  }
  runInNewContext(
    await readFile(
      new URL('../dist/package/client.js', import.meta.url),
      'utf8'
    ),
    {
      window: {
        location: {},
        __ModuleLoader__: {
          load: ({ factory }) => {
            plugin = factory(() => react)
          }
        }
      },
      document: { addEventListener() {} }
    }
  )
  const items = ['first', 'second'].map(id => ({
    id,
    kind: 'file',
    file: { name: 'same.dxf' }
  }))
  plugin.apply({
    locale: { register() {}, bind: () => key => key },
    effect: fn => fn(),
    sidebarRightTabs: { register() {} },
    sidebarRight: {
      openTab: (_, navigation) => opened.push(navigation.params)
    },
    conversation: {
      resolveDraftAttachments: ids =>
        items.filter(item => ids.includes(item.id))
    },
    slots: {
      inject: (_, fn) => fn(),
      register: ({ name }, component) => slots.set(name, component)
    }
  })
  const ids = items.map(item => item.id)
  slots.get('conversation.input.left')({
    sessionId: 's',
    useInput: pick => pick({ attachmentIds: ids })
  })
  const dispose = effect()
  const card = { title: 'same.dxf' }
  const rail = {
    children: [],
    closest: selector =>
      selector === '[data-slot="conversation.input.attachments"]'
  }
  const item = { parentElement: rail }
  rail.children = [{}, item]
  card.parentElement = item
  card.closest = () => rail
  let button = false
  const target = {
    closest: selector => (selector === 'button' ? (button ? {} : null) : card)
  }
  callbacks.get('click')({ target })
  assert.equal(opened[0].draftId, 'second')
  button = true
  callbacks.get('click')({ target })
  assert.equal(opened.length, 1)
  dispose()
  assert.equal(callbacks.size, 0)
})

test('HTTP worker hashes the original file bytes without Web Crypto', async () => {
  const worker = await readFile(
    new URL('../dist/package/viewer/draft-file.js', import.meta.url),
    'utf8'
  )
  const fallback = await readFile(
    new URL('../viewer/vendor/fast-sha256/sha256.js', import.meta.url),
    'utf8'
  )
  let result
  const scope = {
    postMessage: value => {
      result = value
    },
    importScripts: path => {
      assert.equal(path, './fast-sha256.js')
      runInNewContext(fallback, scope)
    }
  }
  scope.self = scope
  runInNewContext(worker, scope)
  for (const content of ['floor A', 'floor B']) {
    await scope.onmessage({ data: new File([content], 'same.dxf') })
    assert.equal(
      result.attachmentId,
      'sha256:' + createHash('sha256').update(content).digest('hex')
    )
    assert.equal(Buffer.from(result.bytes).toString(), content)
  }
})
