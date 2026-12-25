import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const output = new URL('../dist/editor/', import.meta.url)
const forbidden =
  /(?:cad-(?:design|review|agent|llm|paddleocr|script)-|deepseek|dsh[-/]|[/@]ai-sdk\/|\/ai\/dist\/|\/python\/|\.py\b|\/wanwu|\/skills\/)/i

test('editor graph contains native CAD and no external or host integrations', async () => {
  const { modules, external } = JSON.parse(
    await readFile(new URL('../editor-graph.json', output), 'utf8')
  )
  assert.deepEqual(external, [])
  assert.ok(modules.some(id => id.endsWith('/MlCadViewer.vue')))
  assert.ok(modules.some(id => id.endsWith('/AcTrPreviewTextRenderer.ts')))
  assert.deepEqual(
    modules.filter(id => forbidden.test(id)),
    []
  )
})

test(
  'standalone host previews DWG and DXF, draws a line, reopens DXF and disposes',
  { timeout: 120000 },
  async t => {
    await readFile(new URL('index.js', output))
    const { chromium } = await import('playwright')
    const { preview } = await import('vite')
    const server = await preview({
      configFile: false,
      build: { outDir: fileURLToPath(output) },
      preview: { host: '127.0.0.1', port: 0 }
    })
    t.after(() => server.close())
    const installed = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const browser = await chromium.launch({
      executablePath:
        process.env.CAD_TEST_BROWSER ??
        (existsSync(installed) ? installed : undefined),
      args: [
        '--enable-webgl',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader'
      ]
    })
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1400, height: 900 }
    })
    const origin = server.resolvedUrls.local[0]
    const errors = []
    const requests = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('response', res => {
      if (res.status() >= 400) errors.push(res.url())
    })
    await page.route(/^https?:/, route => {
      const url = route.request().url()
      requests.push(url)
      if (url.startsWith(origin) && !forbidden.test(url))
        return route.continue()
      errors.push(url)
      return route.abort()
    })
    await page.goto(origin + 'examples/editor.html')
    await page.evaluate(async () => {
      const { editor } = await import('./editor.js')
      window.editor = editor
    })
    const frame = page.frameLocator('iframe')
    const canvas = frame.locator('.ml-cad-container canvas').first()
    const line = frame
      .locator('[data-ribbon-button-id="cmd-line"]:visible')
      .first()
    await canvas.waitFor()
    await line.waitFor()
    assert.equal(await line.isDisabled(), true)
    const countLines = () =>
      page.evaluate(() => {
        const bytes = window.editor.exportDxf()
        if (!(bytes instanceof Uint8Array)) throw Error('Expected Uint8Array')
        return new TextDecoder()
          .decode(bytes)
          .split(/\r?\n/)
          .filter(value => value.trim() === 'LINE').length
      })
    const before = await countLines()
    assert.ok(before > 0)
    await page.evaluate(async () => {
      const response = await fetch('../cad-data/data/patient-chairs.dwg')
      await window.editor.open(
        'test.dwg',
        await response.arrayBuffer(),
        'preview'
      )
    })
    assert.ok(requests.some(url => url.endsWith('libredwg-web.wasm')))
    assert.ok(requests.some(url => url.endsWith('fonts.json')))
    assert.equal(await line.isDisabled(), true)
    await page.evaluate(async () => {
      const response = await fetch('../cad-data/data/demo-panel.dxf')
      await window.editor.open('test.dxf', await response.arrayBuffer(), 'edit')
    })
    await line.click()
    await canvas.click({ position: { x: 80, y: 110 } })
    await canvas.click({ position: { x: 185, y: 174 } })
    await page.keyboard.press('Escape')
    await page.waitForFunction(total => {
      const output = new TextDecoder().decode(window.editor.exportDxf())
      return (
        output.split(/\r?\n/).filter(value => value.trim() === 'LINE')
          .length === total
      )
    }, before + 1)
    await page.evaluate(async () => {
      const bytes = window.editor.exportDxf()
      await window.editor.open('roundtrip.dxf', bytes.buffer, 'preview')
      if (!bytes.byteLength) throw Error('Source buffer was detached')
    })
    assert.equal(await countLines(), before + 1)
    assert.equal(await line.isDisabled(), true)
    await page.evaluate(async () => {
      await window.editor.dispose()
      await window.editor.dispose()
      const { acuiMountEmbeddedEditor } =
        await import('@local/cad-workbench-core/editor')
      const next = await acuiMountEmbeddedEditor(document.querySelector('main'))
      await next.dispose()
    })
    assert.equal(await page.locator('iframe').count(), 0)
    assert.deepEqual(errors, [])
  }
)
