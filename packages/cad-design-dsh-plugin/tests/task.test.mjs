/** 在 DSH 插槽边界验证改图任务主链路：建任务、带用途引用、候选采用、历史重开。 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'
import { runInNewContext } from 'node:vm'

import { callRoute, services } from './host-fixture.mjs'

const SMALL_DXF = '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'
const V2_DXF =
  '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nOBJECT\n10\n0.0\n20\n0.0\n11\n10.0\n21\n0.0\n0\nENDSEC\n0\nEOF\n'

test('task flow: create, purpose refs, whole-dxf candidate, adopt, history reopen', async () => {
  const home = await mkdtemp(join(tmpdir(), 'et-dsh-task-'))
  process.env.DSH_HOME = home
  const attachmentIndexDir = join(home, 'et-cad', 'attachments')
  await mkdir(attachmentIndexDir, { recursive: true })
  await writeFile(
    join(attachmentIndexDir, 's.json'),
    JSON.stringify([
      { attachmentId: 'a5', name: 'site.dxf', bytes: SMALL_DXF.length }
    ])
  )
  const { apply } = await import('../dist/package/index.js?task-test')
  const routes = new Map()
  apply({
    ...services(home),
    on() {},
    effect: callback => callback(),
    webServer: {
      register: route => {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      }
    },
    attachments: {
      async *readFileStream() {
        yield Buffer.from(SMALL_DXF)
      }
    }
  })

  async function fetchShim(url, options = {}) {
    const requestUrl = typeof url === 'string' ? url : url.url
    const resolvedUrl = new URL(requestUrl, origin)
    const request = new Request(resolvedUrl, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      signal: options.signal
    })
    const pathname = resolvedUrl.pathname
    const route = [...routes.values()].find(
      item => pathname === item.path || pathname.startsWith(item.path + '/')
    )
    if (!route)
      return {
        ok: false,
        status: 404,
        async json() {
          return {}
        },
        async arrayBuffer() {
          return new ArrayBuffer(0)
        }
      }
    const response = await callRoute(route, request)
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      headers: response.headers,
      async json() {
        return JSON.parse(await response.text())
      },
      async arrayBuffer() {
        return response.arrayBuffer()
      }
    }
  }

  const origin = 'http://dsh.test'
  const frameMessages = []
  const quotes = []
  const child = {
    postMessage: (message, target) => {
      assert.equal(target, origin)
      frameMessages.push(message)
    }
  }
  const listeners = new Map()
  const timers = new Set()
  const intervals = new Set()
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
    clearTimeout,
    setInterval(fn, ms) {
      const id = setInterval(fn, ms)
      intervals.add(id)
      timers.add(id)
      return id
    },
    clearInterval(id) {
      intervals.delete(id)
      clearInterval(id)
      timers.delete(id)
    },
    fetch: fetchShim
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
          hooks[index].value =
            typeof next === 'function' ? next(hooks[index].value) : next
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
  let tree
  let panel
  const flush = async () => {
    for (let i = 0; i < 4; i++)
      await new Promise(resolve => setImmediate(resolve))
  }
  /** 轮询直到断言条件成立（异步文件/网络链路的稳定等待）。 */
  async function waitFor(predicate, label, tries = 500) {
    for (let attempt = 0; attempt < tries; attempt++) {
      if (await predicate()) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw new Error(`waitFor timeout: ${label}`)
  }
  try {
    runInNewContext(
      await readFile(
        new URL('../dist/package/client.js', import.meta.url),
        'utf8'
      ),
      {
        window: hostWindow,
        document: { addEventListener() {}, removeEventListener() {} },
        console,
        AbortController,
        Request,
        Response,
        TextEncoder,
        TextDecoder,
        URL,
        URLSearchParams,
        fetch: fetchShim,
        btoa: value => Buffer.from(value, 'binary').toString('base64')
      }
    )
    plugin.apply({
      ...services(home),
      effect: apply => apply(),
      locale: { register() {}, bind: () => key => key },
      sidebarRightTabs: { register() {} },
      remote: {
        workspaceFiles: {
          async readBytes() {
            throw new Error('not used in this test')
          }
        }
      },
      slots: {
        inject: (_name, register) => register(),
        register: ({ name }, component) => slots.set(name, component)
      }
    })
    panel = slots.get('sidebar.right.pane.tab')({
      sessionId: 's',
      useTabInfo: () => ({
        tab: { navigation: { params: { name: 'site.dxf' } } }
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
      tree = panel.type(panel.props)
      tree.children.find(node => node?.type === 'iframe').props.ref.current = {
        contentWindow: child
      }
      effects.forEach(apply => apply())
      return tree.children
    }
    const receive = (data, messageOrigin = origin) =>
      listeners.get('message')({ source: child, origin: messageOrigin, data })
    const click = (node, guard) => {
      const found = findNode(node, guard)
      assert.ok(found, 'expected a matching button')
      found.props.onClick?.()
    }
    function findNode(node, guard) {
      if (
        node &&
        typeof node === 'object' &&
        !Array.isArray(node) &&
        guard(node)
      )
        return node
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = findNode(item, guard)
          if (hit) return hit
        }
        return null
      }
      if (!node || typeof node !== 'object') return null
      for (const childNode of node.children ?? []) {
        const hit = findNode(childNode, guard)
        if (hit) return hit
      }
      return null
    }

    const progress = () =>
      findNode(tree, node => node.props?.className === 'et-cad-open-progress')
    const toolbar = () =>
      findNode(tree, node => node.props?.className === 'et-cad-draft-toolbar')
    render()
    assert.ok(progress())
    assert.equal(toolbar(), null)
    receive({ type: 'cad.ready' })
    await flush()
    // 轮询渲染直到 Viewer 收到 cad.open（附件索引与虚拟渲染均为异步）。
    let firstOpen
    for (let attempt = 0; attempt < 150 && !firstOpen; attempt++) {
      render()
      firstOpen = frameMessages.find(message => message.type === 'cad.open')
      if (!firstOpen) await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.ok(firstOpen, 'cad.open was sent to the viewer')
    render()
    assert.ok(progress())
    assert.equal(toolbar(), null)
    receive({ type: 'cad.rendering', openRequestId: firstOpen.requestId - 1 })
    render()
    assert.ok(progress())
    receive({ type: 'cad.rendering', openRequestId: firstOpen.requestId })
    render()
    assert.equal(progress(), null)
    assert.equal(toolbar(), null)
    receive({ type: 'cad.opened', requestId: firstOpen.requestId })
    render()
    const fileList = () =>
      findNode(tree, node => node.props?.className === 'et-cad-files')
    assert.equal(fileList(), null)
    receive({ type: 'cad.panel', name: 'files' })
    render()
    assert.equal(fileList(), null)
    const list = frameMessages.findLast(m => m.type === 'cad.files')
    assert.equal(list.groups[0].items[0].id, 'a5')
    receive({ type: 'cad.file-select', attachmentId: 'unknown' })
    assert.equal(frameMessages.at(-1), list)
    receive({ type: 'cad.panel', name: 'files', ok: false })
    render()
    assert.equal(fileList(), null)
    receive({
      type: 'cad.context-state',
      revision: 1,
      attachmentId: 'a5',
      hasBounds: false,
      entityCount: 0
    })
    await flush()
    render()

    // 新建任务：以当前图纸 a5 为来源。
    receive({ type: 'cad.panel', name: 'ai' })
    render()
    // 首次点击 AI 改图直接创建任务，无需第二次确认。
    let taskState
    for (let attempt = 0; attempt < 150 && !taskState; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10))
      render()
      taskState = frameMessages.find(item => item.type === 'cad.task-state')
    }
    assert.ok(taskState, 'viewer receives task binding')
    assert.equal(taskState.baselineVersion, 1)
    assert.equal(taskState.attachmentId, 'a5')
    render()
    assert.equal(intervals.size, 1)
    assert.equal(
      findNode(tree, node => node.children?.includes('newTask')),
      null
    )
    receive({ type: 'cad.edit-mode', ok: true })
    render()
    assert.equal(
      intervals.size,
      1,
      'chat proposals keep arriving while editing'
    )
    const taskQuote = quotes.find(item =>
      item.text.startsWith('{"type":"cad-task/v1"')
    )
    assert.ok(taskQuote, 'task binding quote inserted')
    const taskId = JSON.parse(taskQuote.text).taskId

    // 用途引用：查看器发 pick-purpose，快照落到任务 refs。
    receive({ type: 'cad.pick-purpose', purpose: 'target', kind: 'entities' })
    const purposeRequest = frameMessages.at(-1)
    assert.equal(purposeRequest.type, 'cad.context-request')
    assert.equal(purposeRequest.attachmentId, 'a5')
    receive({
      type: 'cad.context-snapshot',
      requestId: purposeRequest.requestId,
      attachmentId: 'a5',
      revision: 1,
      objectIds: ['e1', 'e2']
    })
    await waitFor(async () => {
      const check = await fetchShim(`/et-dsh/tasks/${taskId}?session=s`)
      const data = await check.json()
      return data.task.refs.length === 1
    }, 'task ref saved')
    render()
    const refreshed = await fetchShim(`/et-dsh/tasks/${taskId}?session=s`)
    const taskData = await refreshed.json()
    assert.equal(taskData.task.refs.length, 1)
    assert.equal(taskData.task.refs[0].purpose, 'target')
    assert.deepEqual(taskData.task.refs[0].selection.objectIds, ['e1', 'e2'])

    // 扩展回传整图候选（独立于侧栏写入）。
    const candidateResponse = await fetchShim(
      `/et-dsh/tasks/${taskId}/rounds/1/candidates`,
      {
        method: 'POST',
        body: JSON.stringify({
          sessionId: 's',
          baseVersion: 1,
          source: 'whole-dxf',
          fileName: 'site-revised.dxf',
          bytes: Buffer.from(V2_DXF).toString('base64'),
          summary: '盖板替换候选'
        })
      }
    )
    assert.equal(candidateResponse.ok, true)
    const candidate = (await candidateResponse.json()).candidate
    assert.equal(candidate.status, 'pending')

    // 任务卡每 3 秒轮询任务，候选回传后自动出现“采用”按钮。
    let adoptButton = null
    for (let attempt = 0; attempt < 70 && !adoptButton; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      render()
      adoptButton = findNode(
        tree,
        node =>
          node.props?.['data-kind'] === 'primary' && node.type === 'button'
      )
    }
    assert.ok(adoptButton, 'adopt button appears after candidate refresh')
    adoptButton.props.onClick()
    render()
    const pane = findNode(tree, node => !!node.props?.onOpened)
    assert.ok(pane, 'candidate review pane opened')
    pane.props.onOpened()
    render()
    click(
      tree,
      node => node.props?.['data-kind'] === 'primary' && node.type === 'button'
    )

    assert.equal(frameMessages.at(-1).type, 'cad.replace')
    assert.equal(frameMessages.at(-1).candidateId, candidate.candidateId)
    receive({
      type: 'cad.preview-adopted',
      requestId: frameMessages.at(-1).requestId
    })
    render()
    const afterAdopt = (
      await (await fetchShim(`/et-dsh/tasks/${taskId}?session=s`)).json()
    ).task
    assert.equal(afterAdopt.adopted, null)
    assert.equal(
      quotes.some(item => item.text.startsWith('@"')),
      false
    )
    // Legacy delivery API still supports explicit version creation and retries.
    const delivery = await fetchShim(`/et-dsh/tasks/${taskId}/adopt`, {
      method: 'POST',
      body: JSON.stringify({
        sessionId: 's',
        candidateId: candidate.candidateId
      })
    })
    assert.equal((await delivery.json()).version.version, 2)
    const again = await fetchShim(`/et-dsh/tasks/${taskId}/adopt`, {
      method: 'POST',
      body: JSON.stringify({
        sessionId: 's',
        candidateId: candidate.candidateId
      })
    })
    const idempotent = (await again.json()).version
    assert.equal(
      idempotent.version,
      2,
      'duplicate adoption returns the same version'
    )
    const drawingsNow = await (
      await fetchShim('/et-dsh/drawings?session=s')
    ).json()
    assert.equal(drawingsNow.drawings[0].currentVersion, 2)

    // 历史重开：版本文件字节可读。
    const reopen = await fetchShim(
      `/et-dsh/drawings/${drawingsNow.drawings[0].drawingId}/versions/2?session=s`
    )
    assert.equal(reopen.ok, true)
    const bytes = new Uint8Array(await reopen.arrayBuffer())
    assert.equal(new TextDecoder().decode(bytes).includes('LINE'), true)
  } finally {
    hooks.forEach(hook => hook.dispose?.())
    timers.forEach(clearTimeout)
    delete process.env.DSH_HOME
    await rm(home, { recursive: true, force: true })
  }
})
