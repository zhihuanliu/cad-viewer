/** Minimal probe: open patient-chairs.dwg in the viewer and time the open. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { chromium } from 'playwright'
import { callRoute, services } from './host-fixture.mjs'

const home = await mkdtemp(join(tmpdir(), 'et-dsh-probe-'))
process.env.DSH_HOME = home
const { apply } = await import('../dist/browser-test/index.js')
const sessionId = 'probe'
const dwg = {
  attachmentId: 'dwg',
  name: 'patient-chairs.dwg',
  path: new URL('../static/cad-data/data/patient-chairs.dwg', import.meta.url)
}
const root = join(home, 'et-cad', 'attachments')
await import('node:fs/promises').then(fs => fs.mkdir(root, { recursive: true }))
await writeFile(
  join(root, `${sessionId}.json`),
  JSON.stringify([{ attachmentId: dwg.attachmentId, name: dwg.name }])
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
        [dwg].find(item => item.attachmentId === attachmentId).path
      )
    }
  }
})
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (url.pathname === '/') {
    res.setHeader('Content-Type', 'text/html')
    res.end(`<html lang="zh-CN"><script>
      window.messages = []
      addEventListener('message', event => window.messages.push(event.data))
    </script><iframe allowfullscreen width="420" height="650" src="/et-dsh/viewer/?session=${sessionId}"></iframe>`)
    return
  }
  const route = routes.find(r => url.pathname.startsWith(r.path))
  if (!route) {
    res.writeHead(404).end()
    return
  }
  try {
    const method = req.method ?? 'GET'
    let body
    if (method === 'POST' || method === 'PUT') {
      body = await new Promise(resolve => {
        const chunks = []
        req.on('data', chunk => chunks.push(chunk))
        req.on('end', () => resolve(Buffer.concat(chunks)))
      })
    }
    const result = await callRoute(
      route,
      new Request(url, { method, headers: req.headers, body })
    )
    res.writeHead(result.status, Object.fromEntries(result.headers))
    res.end(Buffer.from(await result.arrayBuffer()))
  } catch (error) {
    res.writeHead(500).end(String(error))
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.ET_DSH_TEST_BROWSER,
    args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  })
  const page = await browser.newPage({ locale: 'en-US' })
  page.setDefaultTimeout(120000)
  page.on('pageerror', error => console.error('PAGEERROR:', error.message))
  page.on('console', message => {
    if (message.type() === 'error' || message.type() === 'warning')
      console.error('CONSOLE:', message.text())
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  await page.goto(origin, { waitUntil: 'load', timeout: 120000 })
  await page.waitForFunction(
    () => window.messages.some(m => m.type === 'cad.ready'),
    undefined,
    { timeout: 120000 }
  )
  const t0 = Date.now()
  await page.evaluate(
    payload => {
      document
        .querySelector('iframe')
        .contentWindow.postMessage(payload, location.origin)
    },
    { type: 'cad.open', requestId: 1, attachmentId: 'dwg', name: 'patient-chairs.dwg' }
  )
  await page.waitForFunction(
    id =>
      window.messages.some(
        m => m.requestId === id && ['cad.opened', 'cad.open-failed'].includes(m.type)
      ),
    1,
    { timeout: 120000 }
  )
  const result = await page.evaluate(() =>
    window.messages.find(m => m.requestId === 1)
  )
  console.log('DWG result:', result.type, 'in', Date.now() - t0, 'ms')
  assert.equal(result.type, 'cad.opened')
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(home, { recursive: true, force: true })
}
