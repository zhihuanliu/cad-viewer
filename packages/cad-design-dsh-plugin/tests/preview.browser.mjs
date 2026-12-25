/** 在浏览器内验证 DSH 静态路由、DWG/DXF 打开协议和工具栏。 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import {
  AcDbDatabase,
  AcDbLayerTableRecord,
  AcDbLine
} from '@mlightcad/data-model'
import { chromium } from 'playwright'

import { exportDxfBytes } from '../viewer/changes.ts'
import { callRoute, services } from './host-fixture.mjs'

const home = await mkdtemp(join(tmpdir(), 'et-dsh-preview-'))
process.env.DSH_HOME = home
const { apply } = await import('../dist/browser-test/index.js')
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
    path: new URL('../../cad-workbench-core/static/cad-data/data/patient-chairs.dwg', import.meta.url)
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
  ...services(home),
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
  if (url.pathname.startsWith('/dsh/et-dsh/'))
    url.pathname = url.pathname.slice(4)
  if (url.pathname === '/favicon.ico') {
    response.writeHead(204).end()
    return
  }
  if (url.pathname === '/') {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<html lang="zh-CN"><script>
      window.messages = []
      addEventListener('message', event => window.messages.push(event.data))
    </script><iframe allowfullscreen width="420" height="650" src="/et-dsh/viewer/?session=${sessionId}"></iframe>`)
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
    const method = request.method ?? 'GET'
    let body
    if (method === 'POST' || method === 'PUT') {
      body = await new Promise(resolve => {
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => resolve(Buffer.concat(chunks)))
      })
    }
    const result = await callRoute(
      route,
      new Request(url, { method, headers: request.headers, body })
    )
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
  // Use the same Host, version vault, parser and live canvas as the workspace.
  await page.evaluate(() => {
    const frame = document.querySelector('iframe')
    frame.width = '990'
    frame.src = '/dsh/et-dsh/viewer/?session=preview&workbench=1'
  })
  const wb = page.frameLocator('iframe')
  await wb.locator('.et-review-bar').waitFor()
  const reviewDb = new AcDbDatabase()
  for (const y of [0, 0, 5, 5])
    reviewDb.tables.blockTable.modelSpace.appendEntity(
      new AcDbLine({ x: 0, y, z: 0 }, { x: 30, y, z: 0 })
    )
  const importResult = await page.request.post(
    origin + '/et-dsh/drawings/import',
    {
      data: {
        sessionId,
        name: 'check.dxf',
        bytes: Buffer.from(exportDxfBytes(reviewDb)).toString('base64')
      }
    }
  )
  assert.equal(importResult.status(), 200)
  const { drawing } = await importResult.json()
  await page.evaluate(async ({ drawingId, name }) => {
    const response = await fetch(
      '/et-dsh/drawings/' + drawingId + '/versions/1?session=preview'
    )
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.open',
        requestId: 301,
        manualEditing: true,
        attachmentId: 'version:' + drawingId + ':1',
        name,
        bytes: await response.arrayBuffer()
      },
      location.origin
    )
  }, drawing)
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.opened' && m.requestId === 301)
  )
  const reviewCanvas = await wb
    .locator('.ml-cad-main canvas')
    .first()
    .elementHandle()
  await wb.getByRole('button', { name: '图纸审核', exact: true }).click()
  await wb.getByRole('button', { name: '发起审核' }).click()
  await wb.locator('#et-item-g2').waitFor({ timeout: 15000 })
  await wb.locator('.et-pins button').first().click()
  await wb.locator('#et-item-g1 button[aria-expanded=true]').waitFor()
  await wb.getByRole('button', { name: '下一项' }).click()
  await wb.locator('#et-item-g2 button[aria-expanded=true]').waitFor()
  await wb.getByRole('button', { name: '追问此项' }).click()
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.type === 'cad.review-quote' && m.resultId === 'g2' && m.fingerprint
    )
  )
  await wb.getByRole('button', { name: '看图设计' }).click()
  assert.equal(await wb.locator('.et-pins').count(), 0)
  await wb.getByRole('button', { name: '图纸审核', exact: true }).click()
  await wb.locator('#et-item-g2').waitFor()
  assert.ok(await reviewCanvas.evaluate(canvas => canvas.isConnected))
  console.log(
    'Workbench kept the canvas, checked two groups, located both and quoted evidence.'
  )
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
  assert.equal(await viewer.locator('html').getAttribute('lang'), 'zh')
  const setHostLanguage = async language => {
    await page.evaluate(lang => {
      document.documentElement.lang = lang
    }, language)
  }
  await setHostLanguage('en')
  await viewer.locator('html[lang=en]').waitFor()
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
    if (requestId === 0) {
      const stages = await page.evaluate(
        id =>
          window.messages
            .filter(m => m.openRequestId === id || m.requestId === id)
            .map(m => m.type),
        requestId
      )
      assert.deepEqual(stages, ['cad.rendering', 'cad.opened'])
    }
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

  // ---- 改图任务主链路：发起 → 测试扩展生成结构化候选 → 预览 → 逐组调整 → 导出采用 → 历史重开 ----
  const taskCreated = await page.evaluate(async sessionId => {
    const response = await fetch('/et-dsh/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        name: 'minimal-line.dxf',
        source: { attachmentId: 'dxf' },
        requirement: '在旁边区域布灯'
      })
    })
    const body = await response.json()
    return { ok: response.ok, status: response.status, body }
  }, sessionId)
  const task = taskCreated.body.task
  assert.ok(task.taskId, 'task created')
  assert.equal(task.baselineVersion, 1)

  // 测试扩展（布灯式）返回结构化候选。
  const gen = await page.evaluate(
    async ({ taskId, sessionId }) => {
      const response = await fetch(
        `/et-dsh/tasks/${taskId}/rounds/1/candidates`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            baseVersion: 1,
            source: 'structured',
            changes: [
              {
                groupId: 'g-lights',
                intent: 'add',
                label: '布灯 3 盏',
                ops: [
                  {
                    op: 'add',
                    type: 'circle',
                    data: { center: { x: 2, y: 3 }, radius: 0.5 },
                    layer: 'LIGHT'
                  },
                  {
                    op: 'add',
                    type: 'circle',
                    data: { center: { x: 6, y: 3 }, radius: 0.5 },
                    layer: 'LIGHT'
                  },
                  {
                    op: 'add',
                    type: 'circle',
                    data: { center: { x: 10, y: 3 }, radius: 0.5 },
                    layer: 'LIGHT'
                  }
                ]
              }
            ],
            summary: '布灯 3 盏'
          })
        }
      )
      return response.json()
    },
    { taskId: task.taskId, sessionId }
  )
  const candidate = gen.candidate
  assert.equal(candidate.status, 'pending')

  await page.evaluate(() =>
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.open',
        manualEditing: true,
        attachmentId: 'dxf',
        name: 'minimal-line.dxf',
        requestId: 19
      },
      location.origin
    )
  )
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 19 && m.type === 'cad.opened')
  )
  await page.locator('iframe').evaluate(frame => (frame.width = '1000'))
  await setHostLanguage('zh-CN')
  const documentBar = viewer.locator('.manual-toolbar')
  await documentBar.locator('[data-action=history]').waitFor()
  // A second tab has no draft yet. A locked source must already be read-only.
  const sourceState = '**/drawings/source-state'
  await page.route(sourceState, route =>
    route.fulfill({ json: { locked: true } })
  )
  await documentBar
    .locator('[data-action=edit]:disabled')
    .waitFor({ timeout: 5000 })
  await page.unroute(sourceState)
  await documentBar.locator('[data-action=edit]:enabled').waitFor()
  assert.equal(await documentBar.getAttribute('lang'), 'zh')
  assert.equal(
    await documentBar.locator('[data-action=edit]').innerText(),
    '编辑图纸'
  )
  assert.equal(
    await documentBar.locator('[data-action=history]').innerText(),
    '版本历史'
  )
  await setHostLanguage('en')
  await viewer.getByRole('button', { name: 'Edit drawing' }).waitFor()
  await page.locator('iframe').evaluate(frame => (frame.width = '420'))
  await viewer.locator('.manual-toolbar [data-action=edit]').click()
  await viewer.locator('.manual-toolbar [data-action=save]').waitFor()
  // Candidate polling can observe turn/end before the Viewer receives the unlock.
  const lockState = '**/drawings/*/state?*'
  await page.route(lockState, route =>
    route.fulfill({ json: { locked: true, version: 1 } })
  )
  await documentBar
    .locator('[data-action=finish]:disabled')
    .waitFor({ timeout: 5000 })
  await page.unroute(lockState)
  await documentBar.locator('[data-action=finish]:enabled').waitFor()
  // 预览：打开底稿工作副本并应用改动。
  await page.evaluate(
    payload => {
      document
        .querySelector('iframe')
        .contentWindow.postMessage(payload, location.origin)
    },
    {
      type: 'cad.preview-open',
      requestId: 20,
      drawingId: task.drawingId,
      baselineVersion: task.baselineVersion,
      fileName: 'minimal-line.dxf',
      candidateId: candidate.candidateId,
      changes: candidate.changes
    }
  )
  await page.waitForFunction(
    () =>
      window.messages.some(
        message =>
          message.requestId === 20 &&
          ['cad.preview-ready', 'cad.preview-failed'].includes(message.type)
      ),
    undefined,
    { timeout: 20000 }
  )
  const previewReply = await page.evaluate(() =>
    window.messages.find(
      message =>
        message.requestId === 20 &&
        ['cad.preview-ready', 'cad.preview-failed'].includes(message.type)
    )
  )
  if (previewReply.type === 'cad.preview-failed') {
    console.error('[preview-failed]', JSON.stringify(previewReply))
  }
  assert.equal(previewReply.type, 'cad.preview-ready')
  const previewReady = previewReply
  assert.ok(previewReady.state.groups.length === 1)
  assert.equal(previewReady.state.groups[0].accepted, true)

  // 第二轮调整：先撤销整组（只看底稿），再重新采用。
  await page.evaluate(
    candidateId =>
      document.querySelector('iframe').contentWindow.postMessage(
        {
          type: 'cad.preview-apply',
          requestId: 21,
          candidateId,
          acceptedGroupIds: []
        },
        location.origin
      ),
    candidate.candidateId
  )
  await page.waitForFunction(
    () =>
      window.messages.some(
        message =>
          message.type === 'cad.preview-applied' && message.requestId === 21
      ),
    undefined,
    { timeout: 10000 }
  )
  const toggled = await page.evaluate(() =>
    window.messages.find(
      message =>
        message.type === 'cad.preview-applied' && message.requestId === 21
    )
  )
  assert.equal(toggled.state.groups[0].accepted, false)
  await page.evaluate(candidateId => {
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.preview-apply',
        requestId: 22,
        candidateId,
        acceptedGroupIds: ['g-lights']
      },
      location.origin
    )
  }, candidate.candidateId)
  await page.waitForFunction(
    () =>
      window.messages.some(
        message =>
          message.type === 'cad.preview-applied' && message.requestId === 22
      ),
    undefined,
    { timeout: 10000 }
  )

  // 导出并采用为 V2。
  await page.evaluate(
    ({ taskId, candidateId }) => {
      document.querySelector('iframe').contentWindow.postMessage(
        {
          type: 'cad.preview-export',
          requestId: 23,
          taskId,
          candidateId,
          fileName: 'minimal-line-lights.dxf',
          summary: '布灯 3 盏',
          acceptedChangeIds: ['g-lights']
        },
        location.origin
      )
    },
    { taskId: task.taskId, candidateId: candidate.candidateId }
  )
  await page.waitForFunction(
    () =>
      window.messages.some(
        message =>
          message.type === 'cad.preview-adopted' && message.requestId === 23
      ),
    undefined,
    { timeout: 15000 }
  )
  const adopted = await page.evaluate(() =>
    window.messages.find(
      message =>
        message.type === 'cad.preview-adopted' && message.requestId === 23
    )
  )
  assert.equal(adopted.version, undefined)
  const save = viewer.locator('.manual-toolbar [data-action=save]')
  const native = key =>
    viewer.locator('[data-ribbon-button-id="cmd-' + key + '"]:visible').first()
  const line = async () => {
    await native('line').click()
    await canvas.click({ position: { x: 80, y: 110 } })
    await canvas.click({ position: { x: 145, y: 170 } })
    await page.keyboard.press('Escape')
    await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').waitFor()
  }
  const modelSize = () =>
    canvas.evaluate(el => {
      const db =
        el.ownerDocument.defaultView.__etTestManager.curDocument.database
      return [...db.tables.blockTable.modelSpace.newIterator()].length
    })
  const saveState = viewer.locator('[data-save-state]')
  const checkStep = async (position, size) => {
    await viewer
      .locator('[data-save-state][data-position="' + position + '"]')
      .waitFor()
    assert.equal(await modelSize(), size)
    assert.equal(await saveState.innerText(), position ? 'Unsaved' : 'Saved')
    assert.equal(await save.isEnabled(), position !== 0)
    assert.equal(await viewer.locator('.et-version').innerText(), 'V1')
  }
  const afterAI = await modelSize()
  await checkStep(1, afterAI)
  await viewer.getByText('Home', { exact: true }).first().click()
  await line()
  await checkStep(2, afterAI + 1)
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await checkStep(1, afterAI)
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await viewer.locator('.manual-toolbar [data-action=save]:disabled').waitFor()
  await checkStep(0, afterAI - 3)
  await viewer.locator('.ml-ribbon-tabs-after [data-action=redo]').click()
  await checkStep(1, afterAI)
  await viewer.locator('.ml-ribbon-tabs-after [data-action=redo]').click()
  await checkStep(2, afterAI + 1)
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await checkStep(1, afterAI)
  await save.click()
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.manual-saved' && m.version === 2)
  )
  assert.equal(
    await viewer.locator('.manual-toolbar [data-action=exit]').count(),
    0
  )
  await viewer
    .locator('.ml-ribbon-tabs-after [data-action=undo]:disabled')
    .waitFor()
  await viewer.locator('.manual-toolbar [data-action=finish]').click()
  await viewer.locator('.manual-toolbar [data-action=edit]').waitFor()

  // 历史重开：V2 内容可读且包含 LIGHT 图层与新增圆。
  const reopenV2 = await page.evaluate(async drawingId => {
    const response = await fetch(
      `/et-dsh/drawings/${drawingId}/versions/2?session=preview`
    )
    return { ok: response.ok, text: await response.text() }
  }, task.drawingId)
  assert.equal(reopenV2.ok, true)
  assert.ok(
    reopenV2.text.includes('LIGHT'),
    'exported DXF keeps the LIGHT layer'
  )
  assert.equal(
    (reopenV2.text.match(/^CIRCLE\s*$/gm) ?? []).length,
    3,
    'toggle off/on must not duplicate lamps'
  )

  // 结构化差异对比：V1→V2 有对象级 diff。
  const comparison = await page.evaluate(async drawingId => {
    const response = await fetch(
      `/et-dsh/drawings/${drawingId}/compare?session=preview&from=1&to=2`
    )
    return response.json()
  }, task.drawingId)
  assert.equal(comparison.comparison.structured, null)

  // 恢复 V1 为新版本 V3（保留此后交付记录）。
  const restored = await page.evaluate(
    async ({ drawingId, sessionId }) => {
      const response = await fetch(`/et-dsh/drawings/${drawingId}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, version: 1, baseVersion: 2 })
      })
      return response.json()
    },
    { drawingId: task.drawingId, sessionId }
  )
  assert.equal(restored.version.version, 3)
  assert.equal(restored.version.restoredFrom, 1)
  const reopenedBaseline = await page.evaluate(async drawingId => {
    const response = await fetch(
      `/et-dsh/drawings/${drawingId}/versions/3?session=preview`
    )
    return response.text()
  }, task.drawingId)
  assert.ok(
    !reopenedBaseline.includes('LIGHT'),
    'restored V3 reverts to baseline content'
  )
  // 用独立的文档身份重新解析交付物，避免命中已打开文档缓存。
  for (const version of [2, 3]) {
    const requestId = 30 + version
    await page.evaluate(
      async ({ drawingId, sessionId, version, requestId }) => {
        const response = await fetch(
          `/et-dsh/drawings/${drawingId}/versions/${version}?session=${sessionId}`
        )
        if (!response.ok) throw new Error(`version HTTP ${response.status}`)
        const bytes = await response.arrayBuffer()
        document.querySelector('iframe').contentWindow.postMessage(
          {
            type: 'cad.open',
            attachmentId: `version:${drawingId}:${version}`,
            manualEditing: true,
            requestId,
            name: `review-v${version}.dxf`,
            bytes
          },
          location.origin,
          [bytes]
        )
      },
      { drawingId: task.drawingId, sessionId, version, requestId }
    )
    await page.waitForFunction(
      id =>
        window.messages.some(
          m =>
            m.requestId === id &&
            ['cad.opened', 'cad.open-failed'].includes(m.type)
        ),
      requestId
    )
    assert.equal(
      await page.evaluate(
        id => window.messages.find(m => m.requestId === id).type,
        requestId
      ),
      'cad.opened'
    )
  }
  const manualButton = key =>
    viewer.locator('.manual-toolbar [data-action="' + key + '"]')
  const setWidth = async width => {
    await page
      .locator('iframe')
      .evaluate((frame, w) => (frame.width = String(w)), width)
  }
  await page.setViewportSize({ width: 1500, height: 900 })
  await setWidth(1200)
  const title = viewer.locator('.et-file-switch')
  await viewer.locator('[data-action=edit]:enabled').first().waitFor()
  // Wait for the CAD resize observer before comparing the menu's layout effect.
  await page.waitForFunction(() => {
    const frame = document.querySelector('iframe').contentWindow
    const view = frame.document.querySelector('.ml-cad-container canvas')
    return (
      frame.innerWidth === 1200 && view?.getBoundingClientRect().width > 1000
    )
  })
  const beforeCanvas = await canvas.boundingBox()
  const beforeMenu = await title.boundingBox()
  await viewer.locator('.et-file-switch').click()
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.panel' && m.name === 'files')
  )
  const menu = viewer.locator('.et-file-menu')
  const showFiles = () =>
    page.evaluate(() =>
      document.querySelector('iframe').contentWindow.postMessage(
        {
          type: 'cad.files',
          groups: [
            {
              label: 'Session drawings',
              items: [{ id: 'dxf', name: 'floor.dxf', current: true }]
            },
            {
              label: 'Workspace drawings',
              items: [{ id: 'version:d:2', name: 'plan.dxf', version: 2 }]
            }
          ]
        },
        location.origin
      )
    )
  await showFiles()
  await menu.locator('[aria-current=true]').waitFor()
  assert.deepEqual(await title.boundingBox(), beforeMenu)
  assert.deepEqual(await canvas.boundingBox(), beforeCanvas)
  assert.ok((await menu.boundingBox()).y >= beforeMenu.y + beforeMenu.height)
  await menu.getByRole('searchbox').fill('PLAN')
  assert.equal(await menu.getByRole('button').count(), 1)
  await menu.getByRole('searchbox').press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await title.click()
  await showFiles()
  await menu.getByRole('button', { name: /plan.dxf/ }).click()
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.type === 'cad.file-select' && m.attachmentId === 'version:d:2'
    )
  )
  await menu.waitFor({ state: 'hidden' })
  await viewer.getByText('Home', { exact: true }).first().click()
  await native('line').waitFor()
  assert.ok(await native('line').isDisabled())
  await native('layer').click()
  await viewer.locator('.ml-layer-table').waitFor()
  assert.equal(
    await viewer
      .locator('.ml-layer-manager-toolbar-layer-actions button:enabled')
      .count(),
    0,
    'Preview must not edit the layer table'
  )
  await viewer.locator('.ml-tool-palette-action-close:visible').first().click()
  assert.equal(await manualButton('share').count(), 0)
  await manualButton('more').click()
  await viewer
    .getByText('Request edits to the whole drawing', { exact: true })
    .waitFor()
  await page.keyboard.press('Escape')
  await manualButton('edit').click()
  await native('line').waitFor()
  for (const label of [
    'File',
    'Home',
    'Insert',
    'View',
    'Review',
    'Measurement'
  ]) {
    await viewer.getByText(label, { exact: true }).first().waitFor()
  }
  assert.equal(await manualButton('ai').count(), 0)
  await viewer.getByText('Measurement', { exact: true }).first().click()
  await native('tool-measure-distance').waitFor()
  await viewer.getByText('Home', { exact: true }).first().click()
  await native('layer').click()
  await viewer.locator('.ml-layer-table').waitFor()
  await viewer.locator('.ml-tool-palette-action-close:visible').first().click()
  await viewer.locator('.et-doc-drawer').waitFor({ state: 'hidden' })
  await native('line').waitFor()
  const layers = viewer.locator('.ml-layer-select .el-select')
  const selectLayer = async name => {
    await layers.click()
    await viewer
      .locator('.el-select-dropdown:visible .el-select-dropdown__item')
      .filter({ hasText: name })
      .first()
      .click()
  }
  const saveCopy = async name => {
    await manualButton('more').click()
    await viewer.locator('[data-action=copy]:visible').click()
    await viewer.locator('.et-doc-dialog input').fill(name)
    await viewer.locator('.et-doc-dialog [data-action=submit]').click()
    await viewer.locator('.et-doc-dialog').waitFor({ state: 'hidden' })
    await manualButton('edit').waitFor()
    assert.equal(await viewer.locator('.et-version').innerText(), 'V1')
    assert.equal(await manualButton('save').count(), 0)
  }
  assert.ok(await native('move').isEnabled())
  const initialLayer = await layers.innerText()
  await line()
  assert.equal(await layers.innerText(), initialLayer)
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await viewer.locator('.manual-toolbar [data-action=save]:disabled').waitFor()
  await viewer.locator('.ml-ribbon-tabs-after [data-action=redo]').click()
  await page.keyboard.press('Control+s')
  assert.equal(await viewer.locator('.et-doc-dialog').isVisible(), false)
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.manual-saved' && m.version === 4)
  )
  const latest = await page.evaluate(async sessionId => {
    const response = await fetch('/et-dsh/drawings/manual-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        name: 'minimal-line.dxf',
        source: { attachmentId: 'dxf' }
      })
    })
    return response.json()
  }, sessionId)
  assert.equal(latest.drawingId, task.drawingId)
  assert.equal(latest.version, 4)
  await page.route('**/drawings/check-name', route =>
    route.fulfill({ status: 405 })
  )
  await saveCopy('result.dxf')
  await page.unroute('**/drawings/check-name')
  await manualButton('edit').click()
  await manualButton('finish').waitFor()
  await page.keyboard.press('Control+Shift+s')
  await viewer.locator('.et-doc-dialog input').fill('result')
  await viewer
    .locator('.et-doc-dialog [role=alert]')
    .filter({ hasText: /already exists/i })
    .waitFor()
  await page.keyboard.press('Escape')
  await viewer.locator('.et-doc-dialog').waitFor({ state: 'hidden' })
  await manualButton('full').click()
  await page.waitForFunction(() => !!document.fullscreenElement)
  await manualButton('full').click()
  await page.waitForFunction(() => !document.fullscreenElement)
  assert.equal(
    await viewer.locator('.manual-toolbar strong').innerText(),
    'result.dxf'
  )
  for (const theme of ['light', 'dark']) {
    for (const width of [360, 420, 768, 1024, 1440]) {
      await setWidth(width)
      await page.evaluate(
        theme =>
          document
            .querySelector('iframe')
            .contentWindow.postMessage(
              { type: 'cad.theme', theme },
              location.origin
            ),
        theme
      )
      await viewer
        .locator('.manual-toolbar')
        .evaluate(
          el =>
            new Promise(resolve =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve(el.offsetWidth))
              )
            )
        )
      const overflow = await viewer
        .locator('.manual-toolbar')
        .evaluate(el => el.scrollWidth - el.clientWidth)
      assert.ok(
        overflow <= 1,
        theme + ' ' + width + ' toolbar overflow ' + overflow
      )
      assert.equal(
        await viewer.locator('[data-save-state]').innerText(),
        'Saved'
      )
      if (process.env.ET_CAD_SCREENSHOTS)
        await page.locator('iframe').screenshot({
          path: join(
            process.env.ET_CAD_SCREENSHOTS,
            theme + '-' + width + '.png'
          )
        })
    }
  }
  await setWidth(1200)
  await page.waitForFunction(() =>
    window.messages.some(
      m =>
        m.type === 'cad.manual-saved' &&
        m.name === 'result.dxf' &&
        m.version === 1
    )
  )
  assert.match(
    await readFile(join(home, 'drawings', 'result.dxf'), 'utf8'),
    /\bLINE\b/i
  )
  await manualButton('finish').click()
  await manualButton('edit').waitFor()
  // 从一张有锁定层、冻结层以及两个可见层的真实 DXF 验证隔层操作。
  const fixture = new AcDbDatabase()
  for (const name of ['墙体', '门窗', '手工修改', '手工修改-2']) {
    const layer = new AcDbLayerTableRecord({ name })
    if (name === '手工修改') layer.isLocked = true
    if (name === '手工修改-2') layer.isFrozen = true
    fixture.tables.layerTable.add(layer)
  }
  fixture.clayer = '墙体'
  for (const [layer, y] of [
    ['墙体', 0],
    ['门窗', 2],
    ['手工修改', 1]
  ]) {
    const line = new AcDbLine({ x: 0, y, z: 0 }, { x: 10, y, z: 0 })
    line.layer = layer
    fixture.tables.blockTable.modelSpace.appendEntity(line)
  }
  const sourcePath = join(home, 'layers.dxf')
  await writeFile(sourcePath, exportDxfBytes(fixture))
  drawings.push({
    attachmentId: 'layers',
    name: 'layers.dxf',
    path: sourcePath
  })
  await writeFile(
    join(root, sessionId + '.json'),
    JSON.stringify(
      drawings.map(({ attachmentId, name }) => ({ attachmentId, name }))
    )
  )
  await page.evaluate(() =>
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.open',
        manualEditing: true,
        name: 'layers.dxf',
        attachmentId: 'layers',
        requestId: 45
      },
      location.origin
    )
  )
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 45 && m.type === 'cad.opened')
  )
  await manualButton('edit').click()
  await native('line').click()
  await page.keyboard.press('Escape')
  await manualButton('finish').click()
  await manualButton('edit').click()
  await selectLayer('墙体')
  await line()
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await selectLayer('门窗')
  await line()
  await layers.getByText('门窗', { exact: true }).waitFor()
  await selectLayer('墙体')
  const selectAllVisible = async () => {
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + box.width - 6, box.y + 12)
    await page.mouse.down()
    await page.mouse.move(box.x + 6, box.y + box.height - 12, { steps: 8 })
    await page.mouse.up()
  }
  await selectAllVisible()
  assert.equal(await confirmBar.isVisible(), false)
  await native('move').click()
  await canvas.click({ position: { x: 80, y: 110 } })
  await canvas.click({ position: { x: 84, y: 114 } })
  await selectAllVisible()
  await native('erase').click()
  await saveCopy('filtered.dxf')
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.type === 'cad.manual-saved' && m.name === 'filtered.dxf'
    )
  )
  const filtered = new AcDbDatabase()
  const file = await readFile(join(home, 'drawings', 'filtered.dxf'))
  await filtered.read(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.length),
    {},
    'dxf'
  )
  const entities = [...filtered.tables.blockTable.modelSpace.newIterator()]
  const preserved = entities.find(entity => entity.layer === '手工修改')
  assert.equal(preserved.startPoint.y, 1)
  assert.equal(preserved.endPoint.x, 10)
  assert.deepEqual(entities.map(e => e.layer).sort(), ['手工修改'])
  assert.equal(filtered.tables.layerTable.getAt('手工修改').isLocked, true)
  assert.equal(filtered.tables.layerTable.getAt('手工修改-2').isFrozen, true)
  // 从原附件重进，模拟旧宿主固定返回 V1。必须读入最新 V4，再保存 V5。
  await manualButton('edit').waitFor()
  await page.route('**/drawings/manual-start', route =>
    route.fulfill({
      json: { drawingId: task.drawingId, version: 1, name: 'minimal-line.dxf' }
    })
  )
  const openChatSource = async (
    requestId,
    attachmentId = 'dxf',
    name = 'minimal-line.dxf'
  ) => {
    await page.evaluate(
      message =>
        document
          .querySelector('iframe')
          .contentWindow.postMessage(message, location.origin),
      { type: 'cad.open', manualEditing: true, name, attachmentId, requestId }
    )
    await page.waitForFunction(
      id =>
        window.messages.some(
          m => m.type === 'cad.opened' && m.requestId === id
        ),
      requestId
    )
  }
  await openChatSource(76)
  await viewer.locator('.manual-toolbar [data-action=edit]:enabled').waitFor()
  assert.equal(await viewer.locator('.et-version').innerText(), 'V1')
  assert.equal(await manualButton('edit').innerText(), 'Edit latest')
  assert.match(await viewer.locator('[data-latest-version]').innerText(), /V4/)
  await manualButton('edit').click()
  await viewer.locator('.et-version').filter({ hasText: 'V4' }).waitFor()
  await line()
  const submitVersion = async () => {
    await manualButton('save').click()
  }
  await submitVersion()
  await viewer.locator('.et-version').filter({ hasText: 'V5' }).waitFor()
  await line()
  // 并发恢复产生 V6，原草稿升版应被拒绝，但仍可另存。
  const concurrent = await page.evaluate(
    async ({ drawingId, sessionId }) => {
      const response = await fetch(
        '/et-dsh/drawings/' + drawingId + '/restore',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, version: 1, baseVersion: 5 })
        }
      )
      return response.json()
    },
    { drawingId: task.drawingId, sessionId }
  )
  assert.equal(concurrent.version.version, 6)
  await viewer.locator('[data-action=conflict-copy]').waitFor()
  assert.ok(await manualButton('save').isDisabled())
  await page.keyboard.press('Control+s')
  assert.equal(await viewer.locator('.et-version').innerText(), 'V5')
  assert.equal(await viewer.locator('[data-save-state]').innerText(), 'Unsaved')
  await viewer
    .locator('.manual-toolbar [role=status]')
    .filter({ hasText: 'V6' })
    .waitFor()
  await page.keyboard.press('Escape')
  await viewer.locator('.et-doc-dialog').waitFor({ state: 'hidden' })
  const previousSize = await modelSize()
  const leavingConflict = openChatSource(7601, 'layers', 'layers.dxf')
  await viewer.locator('.et-confirm [data-action=keep]').click()
  await leavingConflict
  await viewer.locator('.manual-toolbar [data-action=edit]:enabled').waitFor()
  await openChatSource(7602)
  await viewer
    .locator('[data-recovery-conflict]')
    .filter({ hasText: 'V6' })
    .waitFor()
  assert.match(await viewer.locator('.et-recover').innerText(), /V5/)
  await viewer.locator('.et-recover .el-button--primary').click()
  await viewer.locator('[data-action=conflict-copy]:enabled').waitFor()
  assert.equal(await modelSize(), previousSize)
  assert.equal(await viewer.locator('.et-version').innerText(), 'V5')
  assert.match(await viewer.locator('[data-latest-version]').innerText(), /V6/)
  assert.ok(await manualButton('save').isDisabled())
  await manualButton('conflict-copy').click()
  await viewer.locator('.et-doc-dialog input').fill('recovered')
  await viewer.locator('.et-doc-dialog [data-action=submit]').click()
  await viewer.locator('.et-doc-dialog').waitFor({ state: 'hidden' })
  await manualButton('edit').waitFor()
  assert.equal(await viewer.locator('.et-version').innerText(), 'V1')
  const afterCopy = await page.request.get(
    origin + '/et-dsh/drawings/' + task.drawingId + '?session=preview'
  )
  assert.equal((await afterCopy.json()).drawing.currentVersion, 6)
  assert.match(
    await readFile(join(home, 'drawings', 'recovered.dxf'), 'utf8'),
    /\bLINE\b/i
  )
  const reads = []
  page.on('request', request => {
    if (/\/versions\/\d+\?/.test(request.url())) reads.push(request.url())
  })
  await manualButton('edit').waitFor()
  const start = performance.now()
  for (let i = 0; i < 3; i++) {
    await manualButton('edit').click()
    await native('line').waitFor()
    await manualButton('finish').click()
    await manualButton('edit').waitFor()
  }
  console.log(
    'Three clean round trips (including Playwright clicks), ms:',
    Math.round(performance.now() - start)
  )
  assert.equal(
    reads.length,
    0,
    'Clean mode switches should not download the drawing'
  )
  await manualButton('edit').click()
  await line()
  // Wait past the automatic backup timer before counting real undo steps.
  await page.waitForTimeout(1100)
  await manualButton('finish').click()
  await manualButton('edit').waitFor()
  assert.ok(await manualButton('save').isEnabled())
  assert.ok(await native('line').isDisabled())
  await manualButton('operations').click()
  const historyUndo = viewer.locator('[data-action=history-undo]')
  const historyRedo = viewer.locator('[data-action=history-redo]')
  const steps = viewer.locator('.et-operations button')
  assert.equal(await steps.count(), 2)
  assert.equal(await historyUndo.innerText(), 'Undo')
  assert.equal(await historyRedo.innerText(), 'Redo')
  await historyUndo.click({ timeout: 3000 })
  await viewer
    .locator('.et-operations li:first-child [aria-current=step]')
    .waitFor()
  assert.ok(await historyUndo.isDisabled())
  assert.equal(await saveState.innerText(), 'Saved')
  assert.equal(await saveState.getAttribute('data-position'), '0')
  await historyRedo.click()
  await viewer
    .locator('.et-operations li:last-child [aria-current=step]')
    .waitFor()
  assert.ok(await historyRedo.isDisabled())
  assert.equal(await saveState.innerText(), 'Unsaved')
  assert.equal(await saveState.getAttribute('data-position'), '1')
  await steps.first().click()
  await viewer
    .locator('.et-operations li:first-child [aria-current=step]')
    .waitFor()
  await steps.last().click()
  await viewer
    .locator('.et-operations li:last-child [aria-current=step]')
    .waitFor()
  assert.ok(await manualButton('edit').isVisible())
  await page.keyboard.press('Escape')
  await viewer.locator('.et-doc-drawer').waitFor({ state: 'hidden' })
  await page.keyboard.press('Control+z')
  await manualButton('save').waitFor({ state: 'hidden', timeout: 4000 })
  await page.keyboard.press('Control+y')
  await manualButton('save').waitFor({ timeout: 4000 })
  assert.ok(await manualButton('edit').isVisible())
  assert.ok(await native('line').isDisabled())
  await manualButton('edit').click()
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await viewer.locator('.manual-toolbar [data-action=save]:disabled').waitFor()
  await manualButton('finish').click()
  await manualButton('edit').click()
  await viewer.locator('.ml-ribbon-tabs-after [data-action=redo]').click()
  await manualButton('finish').click()
  const switchToLayers = requestId =>
    page.evaluate(
      requestId =>
        document.querySelector('iframe').contentWindow.postMessage(
          {
            type: 'cad.open',
            manualEditing: true,
            attachmentId: 'layers',
            name: 'layers.dxf',
            requestId
          },
          location.origin
        ),
      requestId
    )
  await switchToLayers(77)
  await viewer.locator('.et-confirm [data-action=cancel]').click()
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.requestId === 77 && m.type === 'cad.open-cancelled'
    )
  )
  assert.ok(await manualButton('save').isEnabled())
  // A failed save must keep the same draft and cancel the pending navigation.
  await page.route('**/drawings/*/manual-save', route =>
    route.fulfill({ status: 503, json: {} })
  )
  await switchToLayers(177)
  await viewer.locator('.et-confirm .el-button--primary').click()
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.requestId === 177 && m.type === 'cad.open-cancelled'
    )
  )
  await page.unroute('**/drawings/*/manual-save')
  await viewer
    .locator('.manual-toolbar [role=status]')
    .filter({ hasText: '503' })
    .waitFor()
  assert.ok(await manualButton('save').isEnabled())
  assert.equal(
    await viewer.locator('.manual-toolbar strong').innerText(),
    'recovered.dxf'
  )
  await switchToLayers(78)
  await viewer.locator('.et-confirm [data-action=discard]').click()
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 78 && m.type === 'cad.opened')
  )
  const recovered = await page.evaluate(() =>
    window.messages.find(
      m => m.type === 'cad.manual-saved' && m.name === 'recovered.dxf'
    )
  )
  await page.evaluate(async ({ drawingId, name, version }) => {
    const bytes = await (
      await fetch(
        '/et-dsh/drawings/' +
          drawingId +
          '/versions/' +
          version +
          '?session=preview'
      )
    ).arrayBuffer()
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.open',
        manualEditing: true,
        name,
        attachmentId: 'version:' + drawingId + ':' + version,
        requestId: 79,
        bytes
      },
      location.origin,
      [bytes]
    )
  }, recovered)
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 79 && m.type === 'cad.opened')
  )
  assert.equal(
    reads.length,
    2,
    'Discard and explicit reopen each read the saved baseline once'
  )
  await manualButton('edit').click()
  await native('line').waitFor()
  await saveCopy('after-discard')
  const countLines = async name => {
    const db = new AcDbDatabase()
    const file = await readFile(join(home, 'drawings', name + '.dxf'))
    await db.read(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.length),
      {},
      'dxf'
    )
    return [...db.tables.blockTable.modelSpace.newIterator()].length
  }
  assert.equal(await countLines('after-discard'), await countLines('recovered'))
  await manualButton('edit').click()
  await line()
  await manualButton('more').click()
  await viewer.locator('[data-action=save-finish]:visible').click()
  await manualButton('edit').waitFor()
  await viewer.locator('.et-version').filter({ hasText: 'V2' }).waitFor()
  const copies = await page.evaluate(() =>
    window.messages.filter(
      m => m.type === 'cad.manual-saved' && m.name === 'after-discard.dxf'
    )
  )
  assert.deepEqual(
    copies.map(m => m.version),
    [1, 2]
  )
  assert.notEqual(copies[0].drawingId, recovered.drawingId)
  assert.equal(copies[0].drawingId, copies[1].drawingId)
  await setWidth(1200)
  await manualButton('edit').click()
  await selectAllVisible()
  assert.equal(await confirmBar.isVisible(), false)
  await canvas.click({ button: 'right', position: { x: 120, y: 120 } })
  await confirmBar.waitFor({ timeout: 5000 })
  await page.keyboard.press('Escape')
  await line()
  await selectAllVisible()
  const shareDraft = async () => {
    await manualButton('more').click()
    await viewer.locator('[data-action=share]:visible').click()
  }
  await viewer.locator('body').evaluate(() => {
    const original = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'drafts')
        throw new DOMException('quota', 'QuotaExceededError')
      return original.apply(this, args)
    }
    window.restoreStorage = () => (IDBObjectStore.prototype.put = original)
  })
  await shareDraft()
  await viewer.getByRole('button', { name: 'Download local DXF' }).waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.messages.some(m => m.type === 'cad.panel' && m.snapshotBytes)
    ),
    false
  )
  await viewer.locator('body').evaluate(() => window.restoreStorage())
  await shareDraft()
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.type === 'cad.panel' && m.name === 'ai' && m.snapshotBytes
    )
  )
  await viewer.locator('.et-version').filter({ hasText: 'V2' }).waitFor()
  assert.ok(await manualButton('save').isEnabled())
  const whole = await page.evaluate(async sessionId => {
    const snapshot = window.messages.findLast(
      m => m.type === 'cad.panel' && m.snapshotBytes
    )
    const ctx = window.messages.findLast(
      m => m.type === 'cad.context-state' && m.drawingId
    )
    if (snapshot.kind || snapshot.objectIds)
      throw Error('Whole-drawing task unexpectedly included a selection')
    async function post(path, body) {
      const response = await fetch('/et-dsh/tasks' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, ...body })
      })
      if (!response.ok) throw Error(await response.text())
      return response.json()
    }
    const { task } = await post('', {
      drawingId: ctx.drawingId,
      baselineVersion: ctx.version,
      snapshotId: snapshot.snapshotId,
      snapshotBytes: snapshot.snapshotBytes
    })
    const source = await fetch(
      '/et-dsh/tasks/' + task.taskId + '/snapshot?session=' + sessionId
    )
    if (!source.ok || !(await source.text()).includes('LINE'))
      throw Error('Draft unavailable')
    const { candidate } = await post(
      '/' + task.taskId + '/rounds/1/candidates',
      {
        baseVersion: ctx.version,
        source: 'whole-dxf',
        fileName: 'replacement.dxf',
        bytes: new Uint8Array(
          await (
            await fetch(
              '/et-dsh/drawings/' +
                ctx.drawingId +
                '/versions/1?session=' +
                sessionId
            )
          ).arrayBuffer()
        ).toBase64(),
        summary: 'Replace drawing'
      }
    )
    const message = {
      type: 'cad.replace',
      requestId: 88,
      taskId: task.taskId,
      candidateId: candidate.candidateId
    }
    document
      .querySelector('iframe')
      .contentWindow.postMessage(message, location.origin)
    return message
  }, sessionId)
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 88)
  )
  assert.equal(
    await page.evaluate(
      () => window.messages.find(m => m.requestId === 88).type
    ),
    'cad.preview-adopted'
  )
  await canvas.click({ position: { x: 70, y: 90 } })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await viewer
    .locator('.ml-ribbon-tabs-after [data-action=redo]:enabled')
    .waitFor()
  await page.keyboard.press('Control+y')
  await viewer
    .locator('.ml-ribbon-tabs-after [data-action=undo]:enabled')
    .waitFor()
  await line()
  await page.evaluate(
    m =>
      document
        .querySelector('iframe')
        .contentWindow.postMessage({ ...m, requestId: 89 }, location.origin),
    whole
  )
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.requestId === 89 && m.type === 'cad.preview-failed'
    )
  )
  const checkDrawer = async name => {
    const drawer = viewer.locator('.et-doc-drawer:visible')
    await drawer.waitFor()
    await drawer.evaluate(el =>
      Promise.all(el.getAnimations().map(animation => animation.finished))
    )
    for (const width of [360, 1200]) {
      await setWidth(width)
      const overflow = await drawer.evaluate(
        el => el.scrollWidth - el.clientWidth
      )
      assert.ok(overflow <= 1, name + ' overflow at ' + width)
    }
    if (process.env.ET_HISTORY_SCREENSHOTS)
      await drawer.screenshot({
        path: join(process.env.ET_HISTORY_SCREENSHOTS, name + '.png')
      })
  }
  await manualButton('operations').click()
  await viewer
    .locator('.et-operations')
    .getByText(/Replace drawing/)
    .waitFor()
  assert.equal(await viewer.locator('.et-operations button').count(), 4)
  assert.equal(
    await viewer.locator('.et-operations [aria-current=step]').count(),
    1
  )
  await checkDrawer('operations')
  await viewer.locator('.et-operations button').first().click()
  await viewer.locator('.manual-toolbar [data-action=save]:disabled').waitFor()
  assert.equal(await viewer.locator('.et-operations .future').count(), 3)
  await viewer.locator('.et-operations button').last().click()
  await viewer.locator('.manual-toolbar [data-action=save]:enabled').waitFor()
  await page.keyboard.press('Escape')
  await viewer.locator('.et-doc-drawer').waitFor({ state: 'hidden' })
  await manualButton('save').click()
  await viewer.locator('.et-version').filter({ hasText: 'V3' }).waitFor()
  await page.evaluate(() =>
    document
      .querySelector('iframe')
      .contentWindow.postMessage(
        { type: 'cad.theme', theme: 'light' },
        location.origin
      )
  )
  await manualButton('history').click()
  await checkDrawer('versions')
  assert.equal(
    await viewer.locator('.et-history-version .et-history-tag').count(),
    1
  )
  await viewer.locator('[data-action=restore]').last().click()
  await viewer.locator('.el-popconfirm .el-button--primary').click()
  await manualButton('edit').waitFor()
  await viewer.locator('.manual-toolbar [data-action=save]:enabled').waitFor()
  assert.equal(await viewer.locator('.et-version').innerText(), 'V3')
  await manualButton('operations').click()
  await historyUndo.click()
  await manualButton('save').waitFor({ state: 'hidden' })
  await historyRedo.click()
  await manualButton('save').waitFor()
  assert.ok(await manualButton('edit').isVisible())
  await page.keyboard.press('Escape')
  await viewer.locator('.et-doc-drawer').waitFor({ state: 'hidden' })
  await manualButton('edit').click()
  await viewer.locator('.ml-ribbon-tabs-after [data-action=undo]').click()
  await viewer.locator('.manual-toolbar [data-action=save]:disabled').waitFor()
  await viewer.locator('.ml-ribbon-tabs-after [data-action=redo]').click()
  await viewer.locator('.manual-toolbar [data-action=save]:enabled').waitFor()
  await manualButton('finish').click()
  await manualButton('save').click()
  await viewer.locator('.et-version').filter({ hasText: 'V4' }).waitFor()
  await manualButton('edit').waitFor()
  await page.evaluate(() =>
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.preview-apply',
        candidateId: 'inactive',
        acceptedGroupIds: [],
        requestId: 90
      },
      location.origin
    )
  )
  await page.waitForFunction(() =>
    window.messages.some(
      m => m.type === 'cad.preview-failed' && m.requestId === 90
    )
  )
  const lastSave = await page.evaluate(() =>
    window.messages.findLast(m => m.type === 'cad.manual-saved')
  )
  const reopenVersion = async (saved, requestId) => {
    await page.evaluate(
      async ({ saved: { drawingId, version, name }, requestId }) => {
        const bytes = await (
          await fetch(
            '/et-dsh/drawings/' +
              drawingId +
              '/versions/' +
              version +
              '?session=preview'
          )
        ).arrayBuffer()
        document.querySelector('iframe').contentWindow.postMessage(
          {
            type: 'cad.open',
            manualEditing: true,
            name,
            attachmentId: 'version:' + drawingId + ':' + version,
            requestId,
            bytes
          },
          location.origin,
          [bytes]
        )
      },
      { saved, requestId }
    )
    await page.waitForFunction(
      id =>
        window.messages.some(
          m => m.requestId === id && m.type === 'cad.opened'
        ),
      requestId
    )
  }
  // A chat link to an older saved file is a preview, never a new edit branch.
  await reopenVersion({ ...lastSave, version: 3 }, 8901)
  await viewer.locator('.manual-toolbar [data-action=edit]:enabled').waitFor()
  assert.equal(await viewer.locator('.et-version').innerText(), 'V3')
  assert.equal(await manualButton('edit').innerText(), 'Edit latest')
  assert.match(await viewer.locator('[data-latest-version]').innerText(), /V4/)
  await manualButton('edit').click()
  await viewer.locator('.et-version').filter({ hasText: 'V4' }).waitFor()
  assert.equal(await saveState.innerText(), 'Saved')
  assert.equal(await viewer.locator('[data-latest-version]').count(), 0)
  await line()
  await manualButton('finish').click()
  await manualButton('edit').waitFor()
  // Wait for the actual local transaction before simulating a lost iframe.
  const backupCount = async () =>
    page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('et-dsh-cad-recovery')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      const req = db.transaction('drafts').objectStore('drafts').count()
      db.close()
      return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    })
  assert.equal(await backupCount(), 1)
  await page.evaluate(() => {
    window.messages = []
    const iframe = document.querySelector('iframe')
    iframe.replaceWith(iframe.cloneNode())
  })
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.ready')
  )
  await reopenVersion(lastSave, 91)
  await viewer.locator('.et-recover .el-button--primary').click()
  await viewer.locator('.manual-toolbar [data-action=save]:enabled').waitFor()
  assert.equal(await viewer.locator('.et-version').innerText(), 'V4')
  await switchToLayers(92)
  await viewer.locator('.et-confirm .el-button--primary').click()
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 92 && m.type === 'cad.opened')
  )
  assert.equal(await backupCount(), 0)
  const switched = await page.evaluate(() =>
    window.messages.findLast(m => m.type === 'cad.manual-saved')
  )
  assert.equal(switched.drawingId, lastSave.drawingId)
  assert.equal(switched.version, 5)
  await reopenVersion(switched, 93)
  await manualButton('edit').click()
  await line()
  await manualButton('more').click()
  await viewer
    .locator('.el-dropdown-menu [data-action=discard]:visible')
    .click()
  await viewer.locator('.et-discard .el-button--danger').click()
  await manualButton('edit').waitFor()
  assert.equal(await backupCount(), 0)
  assert.equal(await viewer.locator('.et-version').innerText(), 'V5')
  console.log(
    'Manual drawing survived undo, redo, version save and named workspace export.'
  )
  await page.evaluate(() => {
    window.messages = []
    const iframe = document.querySelector('iframe')
    iframe.replaceWith(iframe.cloneNode())
  })
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.ready')
  )
  await page.unroute('**/drawings/manual-start')
  // Use a separate drawing so the tracked quote draft cannot affect legacy candidates.
  const densePath = join(root, 'quote.dxf')
  const template = (await readFile(drawings[0].path, 'utf8')).replaceAll(
    '\r\n',
    '\n'
  )
  const lineEntity = /0\nLINE\n[\s\S]*?(?=\n0\nENDSEC)/.exec(template)[0]
  await writeFile(
    densePath,
    template.replace(lineEntity, Array(201).fill(lineEntity).join('\n'))
  )
  drawings.push({
    ...drawings[0],
    path: densePath,
    attachmentId: 'quote-fixture',
    name: 'quote.dxf'
  })
  await writeFile(
    join(root, sessionId + '.json'),
    JSON.stringify(
      drawings.map(({ attachmentId, name }) => ({ attachmentId, name }))
    )
  )
  await page.locator('iframe').evaluate(frame => (frame.width = '1000'))
  await page.evaluate(() => {
    window.messages = []
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.open',
        manualEditing: true,
        attachmentId: 'quote-fixture',
        name: 'quote.dxf',
        requestId: 191
      },
      location.origin
    )
  })
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 191 && m.type === 'cad.opened')
  )
  {
    // The replacement iframe has just resized. Measure only after the canvas
    // can receive pointer events and its bounds are stable across frames.
    await canvas.hover({ trial: true })
    assert.equal(await modelSize(), 201)
    const box = await canvas.boundingBox()
    assert.ok(box)
    const quoteButton = viewer.locator('[data-action=quote]')
    await selectAllVisible()
    await confirmBar.getByText('Select 200 objects or fewer.').waitFor()
    const preparations = []
    const trackPreparation = req => {
      if (req.url().endsWith('/drawings/manual-start')) preparations.push(req)
    }
    page.on('request', trackPreparation)
    await quoteButton.click()
    await viewer.locator('[data-action=quote][aria-pressed=true]').waitFor()
    assert.equal(
      preparations.length,
      0,
      'entering quote mode must not start a draft'
    )
    page.off('request', trackPreparation)
    assert.equal(await confirmBar.isVisible(), false)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.click(box.x + 120, box.y + 96)
    await selectAllVisible()
    await page.waitForFunction(
      () => window.messages.filter(m => m.type === 'cad.quote').length === 3,
      undefined,
      { timeout: 12000 }
    )
    const quotes = await page.evaluate(() =>
      window.messages.filter(m => m.type === 'cad.quote')
    )
    const bound = await page.evaluate(() =>
      window.messages.find(m => m.type === 'cad.quote-task')
    )
    assert.equal(bound?.task.taskId, quotes[0].taskId)
    assert.equal(bound.task.snapshotHash, quotes[0].fingerprint)
    assert.equal(
      quotes[0].fingerprint,
      createHash('sha256')
        .update(await readFile(densePath))
        .digest('hex')
    )
    assert.ok(!bound.task.readOnly)
    assert.ok(quotes[0].hit?.objectId)
    assert.equal(quotes[1].hit, undefined)
    assert.equal(quotes[1].pointWcs.length, 2)
    assert.equal(quotes[2].bboxWcs.length, 4)
    assert.equal(quotes[2].hit, undefined)
    assert.equal(quotes[2].objectIds, undefined)
    assert.equal(quotes[0].taskId, quotes[2].taskId)
    assert.equal(quotes[0].taskId, quotes[1].taskId)
    await page.keyboard.press('Escape')
    assert.equal(await quoteButton.getAttribute('aria-pressed'), 'false')
    const overlay = viewer.locator('[data-quote-overlay]')
    const opacity = () =>
      overlay.evaluate(async node => {
        await new Promise(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
        return node.getContext('2d').getImageData(110, 130, 1, 1).data[3]
      })
    const sendQuote = data =>
      page.evaluate(
        data =>
          document
            .querySelector('iframe')
            .contentWindow.postMessage(data, location.origin),
        data
      )
    assert.ok(
      (await opacity()) > 0,
      'rectangle survives Esc before acknowledgement'
    )
    await sendQuote({ type: 'cad.quote-failed', quoteId: quotes[2].quoteId })
    await viewer.locator('.et-quote-actions button').first().click()
    await page.waitForFunction(
      () => window.messages.filter(m => m.type === 'cad.quote').length === 4
    )
    const list = quotes.map((q, i) => ({
      ...q,
      number: i + 1,
      source: {
        attachmentId: q.attachmentId,
        drawingId: q.drawingId,
        version: q.version
      }
    }))
    await sendQuote({ type: 'cad.quote-list', list })
    const current = await opacity()
    assert.ok(current > 0)
    await sendQuote({ type: 'cad.quote-hover', quote: list[0] })
    assert.ok((await opacity()) < current, 'hover dims the other references')
    await sendQuote({ type: 'cad.quote-hover' })
    assert.equal(await opacity(), current)
    await sendQuote({ type: 'cad.quote-list', list: list.slice(0, 2) })
    assert.equal(await opacity(), 0, 'explicit removal clears the rectangle')
    await sendQuote({
      type: 'cad.quote-list',
      list: list.map(q => ({
        ...q,
        source: { ...q.source, attachmentId: 'other-drawing' }
      }))
    })
    assert.equal(
      await opacity(),
      0,
      'late draft updates cannot paint a different drawing'
    )
    await sendQuote({ type: 'cad.quote-list', list })
    assert.ok((await opacity()) > 0)
    await sendQuote({ type: 'cad.quote-list', list: [], sent: true })
    await page.waitForFunction(
      () =>
        document
          .querySelector('iframe')
          .contentDocument.querySelector('[data-quote-overlay]')
          .getContext('2d')
          .getImageData(110, 130, 1, 1).data[3] === 0
    )
    // Zoom at the opposite corner while dragging; the first corner stays on the drawing.
    await quoteButton.click()
    await page.mouse.move(box.x + 120, box.y + 96)
    await page.mouse.down()
    await page.mouse.move(box.x + 320, box.y + 240, { steps: 4 })
    // DSH focuses its composer on insertQuote, then the panel restores the
    // frame. The previous point may finish uploading during this drag.
    const blurred = await page.evaluate(() => {
      const frame = document.querySelector('iframe')
      const composer = document.createElement('textarea')
      document.body.append(composer)
      let lost = false
      frame.contentWindow.addEventListener('blur', () => (lost = true), {
        once: true
      })
      composer.focus()
      frame.contentWindow.focus()
      composer.remove()
      return lost
    })
    assert.equal(blurred, true, 'the host must exercise a real frame blur')
    await page.mouse.wheel(0, -240)
    await canvas.evaluate(
      () =>
        new Promise(resolve =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
    )
    await page.mouse.up()
    await page.mouse.click(box.x + 120, box.y + 96)
    await page.waitForFunction(
      () => window.messages.filter(m => m.type === 'cad.quote').length === 6
    )
    const [zoomedBox, zoomedPoint] = await page.evaluate(() =>
      window.messages.filter(m => m.type === 'cad.quote').slice(-2)
    )
    const [anchorX, anchorY] = quotes[1].pointWcs
    assert.notDeepEqual(zoomedPoint.pointWcs, quotes[1].pointWcs)
    assert.ok(Math.abs(zoomedBox.bboxWcs[0] - anchorX) < 1e-7)
    assert.ok(Math.abs(zoomedBox.bboxWcs[3] - anchorY) < 1e-7)
    await page.mouse.move(box.x + 80, box.y + 84)
    await page.mouse.down()
    await page.mouse.move(box.x + 200, box.y + 144)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert.equal(await quoteButton.getAttribute('aria-pressed'), 'false')
    for (const [index, selected] of quotes.entries()) {
      await page.evaluate(
        q =>
          document.querySelector('iframe').contentWindow.postMessage(
            {
              type: 'cad.quote-focus',
              quote: {
                ...q,
                source: { drawingId: q.drawingId, version: q.version }
              }
            },
            location.origin
          ),
        selected
      )
      await page.waitForFunction(
        count =>
          window.messages.filter(m => m.type === 'cad.ref-located' && m.ok)
            .length === count,
        index + 1
      )
    }
    assert.equal(
      await page.evaluate(
        () => window.messages.filter(m => m.type === 'cad.quote').length
      ),
      6
    )
  }
  // A quoted, unsaved line must never become part of the saved preview.
  const initialSize = await modelSize()
  await manualButton('edit').click()
  await line()
  await manualButton('finish').click()
  assert.equal(await modelSize(), initialSize + 1)
  await viewer.locator('[data-action=quote]').click()
  await selectAllVisible()
  await page.waitForFunction(
    () => window.messages.filter(m => m.type === 'cad.quote').length === 7
  )
  const navigate = async (
    requestId,
    attachmentId,
    name,
    expected = 'cad.opened'
  ) => {
    await page.evaluate(
      message =>
        document
          .querySelector('iframe')
          .contentWindow.postMessage(message, location.origin),
      {
        type: 'cad.open',
        manualEditing: true,
        requestId,
        attachmentId,
        name
      }
    )
    if ([193, 194, 196].includes(requestId)) {
      await viewer.locator('.et-confirm [data-action=keep]').click()
    }
    await page.waitForFunction(
      ([id, outcome]) =>
        window.messages.some(m => m.requestId === id && m.type === outcome),
      [requestId, expected]
    )
  }
  await page.route('**/attachment/preview/unavailable', route =>
    route.fulfill({ status: 503 })
  )
  await navigate(193, 'unavailable', 'missing.dxf', 'cad.open-failed')
  assert.equal(await modelSize(), initialSize + 1)
  assert.ok(await manualButton('save').isEnabled())
  await navigate(194, 'dwg', 'patient-chairs.dwg')
  await navigate(195, 'quote-fixture', 'quote.dxf')
  await viewer.locator('.et-recover .el-button--primary').click()
  await viewer.locator('.manual-toolbar [data-action=save]:enabled').waitFor()
  assert.equal(
    await modelSize(),
    initialSize + 1,
    'Recovery lost the quoted edit'
  )
  await navigate(196, 'dwg', 'patient-chairs.dwg')
  await navigate(197, 'quote-fixture', 'quote.dxf')
  await viewer
    .locator('.et-recover .el-button:not(.el-button--primary)')
    .click()
  await viewer.locator('.et-recover').waitFor({ state: 'hidden' })
  assert.equal(
    await modelSize(),
    initialSize,
    'Discarded draft leaked into the original preview'
  )
  await manualButton('edit').click()
  await line()
  await manualButton('finish').click()
  await manualButton('save').click()
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.manual-saved' && m.version === 2)
  )
  const saved = await page.evaluate(() =>
    window.messages.findLast(m => m.type === 'cad.manual-saved')
  )
  const savedFile = await page.request.get(
    origin +
      '/et-dsh/drawings/' +
      saved.drawingId +
      '/versions/2?session=' +
      sessionId
  )
  assert.equal(savedFile.status(), 200)
  await viewer.locator('[data-action=quote]').click()
  await selectAllVisible()
  await page.waitForFunction(
    () => window.messages.filter(m => m.type === 'cad.quote').length === 8
  )
  const persistedQuote = await page.evaluate(() =>
    window.messages.findLast(m => m.type === 'cad.quote')
  )
  assert.equal(persistedQuote.version, 2)
  assert.equal(persistedQuote.dirty, false)
  assert.equal(
    persistedQuote.sourceHash,
    createHash('sha256')
      .update(await savedFile.body())
      .digest('hex'),
    'A V2 quote must identify the saved V2 bytes'
  )
  // Quoting alone must not pin each saved viewer session in memory.
  for (let index = 0; index < 3; index++) {
    drawings.push({
      ...drawings[0],
      attachmentId: 'clean-' + index,
      name: 'clean-' + index + '.dxf'
    })
  }
  await writeFile(
    join(root, sessionId + '.json'),
    JSON.stringify(
      drawings.map(({ attachmentId, name }) => ({ attachmentId, name }))
    )
  )
  for (let index = 0; index < 3; index++)
    await navigate(198 + index, 'clean-' + index, 'clean-' + index + '.dxf')
  const parked = await canvas.evaluate(el =>
    el.ownerDocument.defaultView.__etTestManager.documents.map(
      doc => doc.fileName
    )
  )
  assert.deepEqual(
    parked.sort(),
    ['clean-0.dxf', 'clean-1.dxf', 'clean-2.dxf'],
    'A saved drawing stayed resident after quoting'
  )
  // Saving a new vault version leaves the workspace file at its original bytes.
  const { inWorkspace, registerDrawing, saveManualVersion, getTask } =
    await import('../dist/browser-test/host/vault.js')
  const path = join(home, 'workspace.dxf')
  const drawingId = await inWorkspace(home, async () => {
    const { drawingId } = await registerDrawing({
      sessionId,
      name: 'workspace.dxf',
      source: { path },
      readBytes: async () => localBytes
    })
    await saveManualVersion(
      drawingId,
      1,
      sessionId,
      'advance',
      await readFile(densePath)
    )
    return drawingId
  })
  await page.evaluate(
    ({ path, data }) => {
      window.messages = []
      document.querySelector('iframe').contentWindow.postMessage(
        {
          type: 'cad.open',
          requestId: 192,
          manualEditing: true,
          attachmentId: 'workspace:original',
          name: 'workspace.dxf',
          path,
          bytes: Uint8Array.from(data).buffer
        },
        location.origin
      )
    },
    { path, data: [...localBytes] }
  )
  await page.waitForFunction(() =>
    window.messages.some(m => m.requestId === 192 && m.type === 'cad.opened')
  )
  // A workspace path alone identifies the drawing but not the displayed bytes.
  await viewer
    .locator('[data-latest-version]')
    .filter({ hasText: 'V2' })
    .waitFor()
  assert.equal(await viewer.locator('.et-version').count(), 0)
  assert.equal(await manualButton('edit').innerText(), 'Edit latest')
  await viewer.locator('[data-action=quote]').click()
  await selectAllVisible()
  await page.waitForFunction(
    () =>
      window.messages.some(m => m.type === 'cad.quote') ||
      document
        .querySelector('iframe')
        .contentDocument.querySelector('.et-quote-actions button')
  )
  const original = await page.evaluate(() =>
    window.messages.find(m => m.type === 'cad.quote')
  )
  assert.ok(original, await viewer.locator('.et-quote-actions').innerText())
  assert.equal(original.bboxWcs.length, 4)
  assert.equal(original.drawingId, drawingId)
  assert.equal(original.version, 1)
  assert.equal(original.readOnly, true)
  assert.equal(original.sourceHash, expectedId.slice(7))
  assert.equal(await viewer.locator('.et-version').innerText(), 'V1')
  await viewer.locator('[data-quote-readonly]').waitFor()
  assert.equal(await manualButton('edit').innerText(), 'Edit latest')
  const readOnly = await inWorkspace(home, () => getTask(original.taskId))
  assert.equal(readOnly.readOnly, true)
  assert.equal(readOnly.baselineVersion, 1)
  const lookup = readOnly =>
    page.request.post(origin + '/et-dsh/drawings/manual-start', {
      data: {
        sessionId,
        source: { path },
        readOnly,
        verifyContent: true,
        sourceHash: readOnly ? '0'.repeat(64) : original.sourceHash
      }
    })
  assert.equal((await lookup(true)).status(), 409)
  assert.equal((await (await lookup(false)).json()).version, 2)
  await setHostLanguage('en')
  await page.evaluate(() => {
    window.messages = []
    document.querySelector('iframe').src = '/dsh/et-dsh/viewer/?session=preview'
  })
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.ready')
  )
  assert.equal(await viewer.locator('html').getAttribute('lang'), 'zh')
  await page.evaluate(() =>
    document.querySelector('iframe').contentWindow.postMessage(
      {
        type: 'cad.open',
        manualEditing: true,
        requestId: 211,
        attachmentId: 'dxf',
        name: 'minimal-line.dxf'
      },
      location.origin
    )
  )
  await page.waitForFunction(() =>
    window.messages.some(m => m.type === 'cad.opened' && m.requestId === 211)
  )
  assert.equal(
    await viewer.locator('[data-action=quote]').getAttribute('title'),
    '单击取点，拖动框选，Esc 退出'
  )
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(home, { recursive: true, force: true })
}
