/** 在浏览器内验证 DSH 静态路由、DWG/DXF 打开协议和工具栏。 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { chromium } from 'playwright'

const home = await mkdtemp(join(tmpdir(), 'et-dsh-preview-'))
process.env.DSH_HOME = home
const { apply } = await import('../dist/package/index.js')
const sessionId = 'preview'
const drawings = [
  {
    attachmentId: 'dxf',
    name: 'minimal-line.dxf',
    path: new URL(
      '../../cad-editor-demo/e2e/fixtures/minimal-line.dxf',
      import.meta.url
    )
  },
  {
    attachmentId: 'dwg',
    name: 'patient-chairs.dwg',
    path: new URL('../static/cad-data/data/patient-chairs.dwg', import.meta.url)
  }
]
const root = join(home, 'et-cad', 'attachments')
await mkdir(root, { recursive: true })
await writeFile(
  join(root, `${sessionId}.json`),
  JSON.stringify(
    drawings.map(({ attachmentId, name }) => ({ attachmentId, name }))
  )
)

const routes = []
apply({
  on() {},
  effect: callback => callback(),
  webServer: { register: route => routes.push(route) },
  attachments: {
    async *readFileStream({ attachmentId }) {
      yield await readFile(
        drawings.find(item => item.attachmentId === attachmentId).path
      )
    }
  }
})

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname === '/favicon.ico') {
    response.writeHead(204).end()
    return
  }
  if (url.pathname === '/') {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<script>
      window.messages = []
      addEventListener('message', event => window.messages.push(event.data))
    </script><iframe width="420" height="650" src="/et-dsh/viewer/?session=${sessionId}"></iframe>`)
    return
  }
  try {
    const route = routes.find(
      route =>
        url.pathname === route.path || url.pathname.startsWith(route.path + '/')
    )
    if (!route) {
      response.writeHead(404).end()
      return
    }
    const result = await route.resource(new Request(url))
    response.writeHead(result.status, Object.fromEntries(result.headers))
    response.end(Buffer.from(await result.arrayBuffer()))
  } catch (error) {
    response.writeHead(500).end(String(error))
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.ET_DSH_TEST_BROWSER,
    args: [
      '--enable-webgl',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader'
    ]
  })
  const page = await browser.newPage({ locale: 'en-US' })
  const origin = `http://127.0.0.1:${server.address().port}`
  const fontsUrl = `${origin}/et-dsh/viewer/cad-data/fonts/`
  const externalRequests = []
  await page.route(/^https?:\/\//, route => {
    const url = route.request().url()
    if (new URL(url).origin === origin) return route.continue()
    externalRequests.push(url)
    return route.abort()
  })
  const catalogResponse = await page.request.get(`${fontsUrl}fonts.json`)
  assert.ok(catalogResponse.ok())
  const [font] = await catalogResponse.json()
  const fontResponse = await page.request.get(
    new URL(encodeURIComponent(font.file), fontsUrl).href
  )
  assert.ok(fontResponse.ok())
  assert.ok((await fontResponse.body()).length > 0)
  page.on('pageerror', error => console.error(error))
  page.on('console', message => {
    if (message.type() === 'error') console.error(message.text())
  })
  await page.goto(origin)
  const localBytes = await readFile(drawings[0].path)
  const expectedId =
    'sha256:' + createHash('sha256').update(localBytes).digest('hex')
  const localId = await page.evaluate(
    data =>
      new Promise((resolve, reject) => {
        const worker = new Worker('/et-dsh/viewer/draft-file.js')
        worker.onerror = event => {
          worker.terminate()
          reject(new Error(event.message))
        }
        worker.onmessage = ({ data: result }) => {
          worker.terminate()
          resolve(result.attachmentId)
        }
        worker.postMessage(new File([Uint8Array.from(data)], 'pending.dxf'))
      }),
    [...localBytes]
  )
  assert.equal(localId, expectedId)
  await page.waitForFunction(() =>
    window.messages.some(message => message.type === 'cad.ready')
  )
  console.log('The CAD viewer announced readiness.')
  const viewer = page.frameLocator('iframe')
  page.setDefaultTimeout(10000)
  await viewer.locator('.ml-cad-main canvas').first().waitFor()
  for (const [requestId, { attachmentId, name }] of [
    ...drawings,
    drawings[0]
  ].entries()) {
    await page.evaluate(
      payload => {
        document
          .querySelector('iframe')
          .contentWindow.postMessage(payload, location.origin)
      },
      { type: 'cad.open', requestId, attachmentId, name }
    )
    await page.waitForFunction(
      id =>
        window.messages.some(
          message =>
            message.requestId === id &&
            ['cad.opened', 'cad.open-failed'].includes(message.type)
        ),
      requestId
    )
    const result = await page.evaluate(
      id => window.messages.find(message => message.requestId === id),
      requestId
    )
    assert.equal(result.type, 'cad.opened', name)
    console.log(`Opened ${name}.`)
  }
  await viewer.locator('.ml-cad-header').waitFor()
  await viewer.locator('.ml-cad-footer .ml-status-bar').waitFor()
  // 上游把覆盖在画布上的工具栏隐藏于可访问性树，仍可用鼠标操作。
  const toolbar = viewer.locator('.ml-vertical-toolbar-host [role="toolbar"]')
  await toolbar.waitFor()
  assert.ok((await toolbar.locator('button').count()) > 1)

  // 测试图只有一条水平线，缩放至全图时经过画布中心。
  const canvas = viewer.locator('.ml-cad-container canvas').first()
  const box = await canvas.boundingBox()
  assert.ok(box)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForFunction(
    () =>
      window.messages.at(-1)?.type === 'cad.context-state' &&
      window.messages.at(-1)?.entityCount === 1,
    undefined,
    { timeout: 8000 }
  )
  const active = await page.evaluate(() => window.messages.at(-1))
  assert.equal(active.attachmentId, 'dxf')
  await page.evaluate(({ attachmentId, revision }) => {
    const child = document.querySelector('iframe').contentWindow
    const request = {
      type: 'cad.context-request',
      kind: 'entities',
      attachmentId
    }
    child.postMessage({ ...request, revision, requestId: 10 }, location.origin)
    child.postMessage(
      { ...request, revision: revision - 1, requestId: 11 },
      location.origin
    )
  }, active)
  await page.waitForFunction(() =>
    window.messages.some(message => message.requestId === 11)
  )
  const snapshots = await page.evaluate(() =>
    window.messages.filter(message => [10, 11].includes(message.requestId))
  )
  assert.equal(snapshots[0].type, 'cad.context-snapshot')
  assert.equal(snapshots[0].attachmentId, 'dxf')
  assert.equal(snapshots[0].objectIds.length, 1)
  assert.equal(snapshots[1].type, 'cad.context-stale')

  // 通过预览工具栏创建矩形，跳过引线说明，再从画布上选中该批注。
  const left = box.x + box.width * 0.3
  const right = box.x + box.width * 0.7
  const top = box.y + box.height * 0.35
  const bottom = box.y + box.height * 0.65
  await toolbar.locator('[data-toolbar-item-id="annotation"]').click()
  await viewer.locator('[data-toolbar-item-id="markup-rect"]').click()
  const help = viewer.getByRole('button', { name: 'Got it', exact: true })
  await help.click()
  await viewer
    .getByRole('button', { name: 'NoCallout(N)', exact: true })
    .click()
  assert.equal(await viewer.locator('.et-dsh-pick-confirm').isVisible(), false)
  await page.mouse.click(right, bottom)
  await page.mouse.click(left, top)
  await page.mouse.click((left + right) / 2, top)
  await page.waitForFunction(
    () => window.messages.at(-1)?.hasBounds === true,
    undefined,
    { timeout: 8000 }
  )
  const marked = await page.evaluate(() => window.messages.at(-1))
  await page.evaluate(({ attachmentId, revision }) => {
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.context-request',
        kind: 'rectangle',
        requestId: 12,
        attachmentId,
        revision
      },
      location.origin
    )
  }, marked)
  await page.waitForFunction(() =>
    window.messages.some(message => message.requestId === 12)
  )
  const rectangle = await page.evaluate(() =>
    window.messages.find(message => message.requestId === 12)
  )
  assert.equal(rectangle.type, 'cad.context-snapshot')
  assert.equal(rectangle.attachmentId, 'dxf')
  assert.ok(rectangle.bboxWcs[0] < rectangle.bboxWcs[2])
  assert.ok(rectangle.bboxWcs[1] < 0 && rectangle.bboxWcs[3] > 0)

  const confirmBar = viewer.locator('.et-dsh-pick-confirm')
  // 清空当前图纸选择，再单选一条线。
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForFunction(
    () =>
      !document
        .querySelector('iframe')
        .contentDocument.querySelector('.et-dsh-pick-confirm').hidden
  )
  assert.ok(
    (await confirmBar.locator('.et-dsh-pick-count').textContent()).includes(
      'Selected'
    )
  )
  await confirmBar.getByRole('button', { name: 'Add to chat' }).click()
  // 点击确认后 viewer 可能紧接着为“清除选择”再发一条 cad.context-state，
  // 因此取最后一条 cad.pick-confirm，而不是窗口消息流的最后一条。
  await page.waitForFunction(
    () => window.messages.some(item => item.type === 'cad.pick-confirm'),
    undefined,
    { timeout: 5000 }
  )
  const pick = await page.evaluate(() =>
    window.messages.filter(item => item.type === 'cad.pick-confirm').at(-1)
  )
  assert.equal(pick.type, 'cad.pick-confirm')
  assert.ok(['rectangle', 'entities'].includes(pick.kind))
  await page.evaluate(kind => {
    const { revision, attachmentId } = window.messages
      .filter(item => item.type === 'cad.context-state')
      .at(-1)
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.context-request',
        requestId: 101,
        revision,
        attachmentId,
        kind
      },
      location.origin
    )
  }, pick.kind)
  await page.waitForFunction(() =>
    window.messages.some(item => item.requestId === 101)
  )
  assert.equal(
    await page.evaluate(
      () => window.messages.find(item => item.requestId === 101).type
    ),
    'cad.context-snapshot'
  )
  await page.waitForFunction(
    () =>
      document
        .querySelector('iframe')
        .contentDocument.querySelector('.et-dsh-pick-confirm').hidden
  )
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForFunction(
    () =>
      !document
        .querySelector('iframe')
        .contentDocument.querySelector('.et-dsh-pick-confirm').hidden
  )
  await confirmBar.getByRole('button', { name: 'Cancel' }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('iframe')
        .contentDocument.querySelector('.et-dsh-pick-confirm').hidden
  )

  assert.equal(
    await page.evaluate(
      () =>
        window.messages.filter(item => item.type === 'cad.context-state').at(-1)
          .entityCount
    ),
    1
  )

  // 此 ID 故意不在 Host 附件索引中，验证未发送引用可以直接加载字节。
  await page.evaluate(
    data => {
      const bytes = Uint8Array.from(data).buffer
      document.querySelector('iframe').contentWindow.postMessage(
        {
          type: 'cad.open',
          requestId: 14,
          attachmentId: 'workspace-only',
          name: 'floor 1.dxf',
          bytes
        },
        location.origin,
        [bytes]
      )
    },
    [...(await readFile(drawings[0].path))]
  )
  await page.waitForFunction(() =>
    window.messages.some(message => message.requestId === 14)
  )
  assert.equal(
    await page.evaluate(
      () => window.messages.find(message => message.requestId === 14)?.type
    ),
    'cad.opened'
  )
  assert.deepEqual(externalRequests, [])
  console.log(
    'Opened DXF, DWG, and an unindexed workspace drawing, and exercised the pick confirmation bar.'
  )
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(home, { recursive: true, force: true })
}
