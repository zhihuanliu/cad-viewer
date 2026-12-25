import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import playwright from 'playwright'

import { apply } from '../dist/package/index.js'
const home = await mkdtemp(join(tmpdir(), 'review-browser-'))
process.env.DSH_HOME = home
const handlers = {},
  tools = {},
  routes = [],
  session = { id: 'session' }
apply({
  effect: f => f(),
  on: (name, f) => (handlers[name] = f),
  tools: { register: t => (tools[t.name] = t) },
  webServer: { register: r => routes.push(r) },
  remoteAccess: { decide: () => ({ kind: 'allow' }) },
  workspaceRegistry: { list: () => [{ id: 'ws', sessionIds: ['session'] }] },
  workspaceFiles: {
    scopeOf: async sessionId => ({ sessionId, workspaceRoot: '/ws' })
  },
  attachments: {
    async *readFileStream(ref) {
      yield await readFile('../et-dsh-plugin/static/cad-data/data/' + ref.name)
    }
  }
})
const emit = (type, data) => handlers['session/event'](session, { type, data })
const send = content =>
  emit('user/message', { source: { kind: 'user' }, content })
await send(
  ['baseline-sample.dwg', 'demo-panel.dxf'].map(name => ({
    type: 'file',
    attachment: { name, attachmentId: name }
  }))
)
const server = createServer(async (req, res) => {
  if (req.url === '/') {
    res.setHeader('content-type', 'text/html')
    res.end(
      '<html lang="zh"><body style="margin:0"><iframe allowfullscreen src="/cad-review/viewer/?session=session&lang=zh" style="width:100%;height:100%;border:0"></iframe><script>onmessage=e=>{window.quote=e.data;e.source.postMessage({type:\'review-added\',ok:true},location.origin)}</script></body></html>'
    )
    return
  }
  if (req.url === '/favicon.ico') {
    res.writeHead(204).end()
    return
  }
  const route = routes.find(r => req.url.startsWith(r.path + '/'))
  if (!route) {
    res.writeHead(404).end()
    return
  }
  if (route.handler)
    return route.handler(req, res, { principal: { kind: 'owner' } })
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }
  const response = await route.resource(
    new Request('http://' + req.headers.host + req.url, {
      headers: req.headers,
      method: req.method,
      body: req.method === 'POST' ? req : undefined,
      duplex: 'half'
    }),
    { principal: { kind: 'owner' } }
  )
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await playwright.chromium.launch({
    executablePath: process.env.REVIEW_CHROMIUM,
    args: [
      '--enable-webgl',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader'
    ]
  })
  const page = await browser.newPage({ viewport: { width: 920, height: 660 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => console.log(e))
  page.on('console', m => {
    if (m.type() === 'error') console.log(m.text().slice(0, 240))
  })
  const frame = page.frameLocator('iframe')
  await page.goto('http://127.0.0.1:' + server.address().port)
  const click = id => frame.locator('#' + id).click()
  const ready = () => frame.locator('body[data-ready="true"]').waitFor()
  await ready()
  // Transient gateway failure must not permanently stop status polling.
  const statePoll = /\/api\/state\?.*since=/
  await page.route(statePoll, route => route.fulfill({ status: 503 }), {
    times: 1
  })
  await page.waitForResponse(res => res.status() === 503)
  await page.waitForResponse(
    res => statePoll.test(res.url()) && res.status() === 204
  )
  if (process.env.REVIEW_SCREENSHOTS)
    await page.screenshot({ path: '../../.scratch/cad-review.png' })
  await click('full')
  await page.waitForFunction(() => !!document.fullscreenElement)
  await click('full')
  await page.waitForFunction(() => !document.fullscreenElement)
  await click('layers')
  await frame.locator('#drawer input').first().click()
  await frame.locator('#drawer input').first().click()
  await click('close')
  await click('region')
  await page.mouse.move(22, 105)
  await page.mouse.down()
  await page.mouse.move(896, 570, { steps: 5 })
  await page.mouse.up()
  await click('quote')
  await page.waitForFunction(() => window.quote?.ref)
  const ref = await page.evaluate(() => window.quote.ref)
  await emit('turn/start', { turn: 1 })
  await send([
    { type: 'text', text: JSON.stringify({ type: 'cad-review/v1', ref }) }
  ])
  const exec = (name, args) =>
    tools['cad_review_' + name].execute(
      { ref, ...args },
      {
        agent: { session },
        signal: new AbortController().signal,
        callId: 'browser'
      }
    )
  const context = await exec('context', {})
  assert.equal(context.kind, 'region')
  assert.ok(context.total > 0)
  const targets = context.entities.filter(e => e.layer === 'TARGET')
  assert.equal(targets.length, 2)
  const objectId = targets[0].id
  await click('select')
  const center = async () => {
    const b = await frame.locator('#marks').boundingBox()
    assert.equal(
      await frame.locator('#marks').evaluate(n => {
        const b = n.getBoundingClientRect()
        return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
          ?.id
      }),
      'marks'
    )
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  }
  const locate = async id => {
    const focus = await exec('locate', { objectId: id })
    await frame.locator('body[data-focus="' + focus.id + '"]').waitFor()
  }
  await locate(objectId)
  await center()
  await frame.getByText('选中对象 · 1', { exact: true }).waitFor()
  await click('close')
  await click('zoomOut')
  await locate(targets[1].id)
  await page.keyboard.down('Shift')
  await center()
  await page.keyboard.up('Shift')
  await frame.getByText('选中对象 · 2', { exact: true }).waitFor()
  await click('close')
  await click('quote')
  await page.waitForFunction(ref => window.quote?.ref !== ref, ref)
  assert.equal((await exec('context', {})).kind, 'region')
  await exec('publish', {
    items: [
      {
        objectId,
        title: 'Fixture result',
        status: 'difference',
        reason: 'Check radius'
      }
    ]
  })
  await frame.getByText('Fixture result', { exact: true }).click()
  await frame.getByText('Check radius', { exact: true }).waitFor()
  if (process.env.REVIEW_SCREENSHOTS)
    await page.screenshot({ path: '../../.scratch/cad-review-detail.png' })
  await click('confirm')
  await frame.getByText('✓ 已确认', { exact: true }).first().waitFor()
  await click('review')
  await page.waitForFunction(() => window.quote?.resultId)
  // New uploads must not silently change the active review version.
  await send([
    {
      type: 'file',
      attachment: { name: 'demo-panel.dxf', attachmentId: 'second' }
    }
  ])
  await frame.locator('#drawing option').nth(2).waitFor({ state: 'attached' })
  assert.match(
    await frame.locator('#drawing option:checked').innerText(),
    /V1$/
  )
  await page.reload()
  await ready()
  await frame.getByText('选中对象 · 2', { exact: true }).waitFor()
  await click('toggle')
  await frame.getByText('Fixture result', { exact: true }).waitFor()
  await frame.locator('#drawing').selectOption({ index: 0 })
  await frame.locator('body[data-ready="true"][data-format="dwg"]').waitFor()
  await click('quote')
  await page.waitForFunction(() => window.quote?.ref)
  const dwgRef = await page.evaluate(() => window.quote.ref)
  await emit('turn/start', { turn: 2 })
  await send([
    {
      type: 'text',
      text: JSON.stringify({ type: 'cad-review/v1', ref: dwgRef })
    }
  ])
  const dwgPage = await exec('context', { ref: dwgRef })
  assert.equal(dwgPage.kind, 'whole')
  assert.ok(dwgPage.total > 0 && dwgPage.bounds)
  assert.equal(
    await frame.getByText('Fixture result', { exact: true }).count(),
    0
  )
  const picked =
    process.env.REVIEW_FILE ||
    '../et-dsh-plugin/static/cad-data/data/demo-panel.dxf'
  const chooser = page.waitForEvent('filechooser')
  await click('open')
  await (await chooser).setFiles(picked)
  await frame
    .locator('body[data-ready="true"][data-format="dxf"]')
    .waitFor({ timeout: 120000 })
  assert.ok(
    (await frame.locator('#drawing option:checked').innerText()).includes(
      picked.split(/[\\/]/).at(-1)
    )
  )
  const live = page.frames().find(f => f.url().includes('/cad-review/viewer/'))
  await live.evaluate(() => {
    const key = 'cad-review:current:session'
    localStorage.setItem(key + ':' + localStorage.getItem(key), '{broken')
  })
  await page.reload()
  await ready()
  console.log(
    'Direct import',
    await frame.locator('#drawing option:checked').innerText()
  )
  await page.route(statePoll, route => route.fulfill({ status: 403 }), {
    times: 1
  })
  await frame.getByText('操作失败，请检查权限后重试。').waitFor()
  assert.equal(await frame.locator('#cad').count(), 0)
  await frame
    .locator('body')
    .evaluate(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    )
  assert.deepEqual(errors, [])
  console.log(
    'DWG, DXF, layers, window, quote, result, confirmation, re-review and reload OK'
  )
} finally {
  await browser?.close()
  server.close()
  await rm(home, { recursive: true, force: true })
}
