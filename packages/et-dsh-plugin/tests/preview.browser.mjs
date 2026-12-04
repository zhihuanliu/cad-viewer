/** 在浏览器内验证 DSH 静态路由、DWG/DXF 打开协议和工具栏。 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const home = await mkdtemp(join(tmpdir(), 'et-dsh-preview-'))
process.env.DSH_HOME = home
const { apply } = await import('../index.js')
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
  const page = await browser.newPage()
  page.on('pageerror', error => console.error(error))
  page.on('console', message => {
    if (message.type() === 'error') console.error(message.text())
  })
  await page.goto(`http://127.0.0.1:${server.address().port}`)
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
  assert.ok(await toolbar.locator('button').count() > 1)
  console.log(
    'Opened DXF, opened DWG, and switched back to DXF with the CAD toolbar visible.'
  )
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(home, { recursive: true, force: true })
}
