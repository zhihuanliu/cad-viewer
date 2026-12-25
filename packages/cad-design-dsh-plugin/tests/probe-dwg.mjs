/** Exercise the plugin's real CAD canvas, static routes and open lifecycle. */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

import { chromium } from 'playwright'

import { callRoute, services } from './host-fixture.mjs'

const home = await mkdtemp(join(tmpdir(), 'et-dsh-probe-'))
process.env.DSH_HOME = home
const releaseRoot = process.env.ET_RELEASE_ROOT
const { apply } = await import(
  releaseRoot
    ? pathToFileURL(join(releaseRoot, 'index.js')).href
    : '../dist/browser-test/index.js'
)
const gateway = process.env.ET_RELEASE_PROXY
  ? await import(pathToFileURL(process.env.ET_RELEASE_PROXY).href)
  : null
const sessionId = 'probe'
const drawings = [
  ['dwg', 'patient-chairs.dwg'],
  ['hatch', 'hatch.dxf'],
  ['canteen', 'canteen.dwg'],
  ['block', 'block-color.dxf'],
  ['slow', 'demo-panel.dxf']
].map(([attachmentId, name]) => ({
  attachmentId,
  name,
  path: new URL('../../cad-workbench-core/static/cad-data/data/' + name, import.meta.url)
}))
// Exercise both text entity paths with a Unicode drawing and real workers.
const textPath = join(home, 'annotation.dxf')
const template = (
  await readFile(
    new URL(
      '../../cad-editor-demo/e2e/fixtures/minimal-line.dxf',
      import.meta.url
    ),
    'utf8'
  )
).replaceAll('\r\n', '\n')
const annotations = [
  '0',
  'TEXT',
  '8',
  '0',
  '10',
  '4',
  '20',
  '20',
  '30',
  '0',
  '40',
  '4',
  '1',
  '轴线 A-01  标高 ±0.000',
  '0',
  'MTEXT',
  '8',
  '0',
  '10',
  '4',
  '20',
  '14',
  '30',
  '0',
  '40',
  '4',
  '41',
  '90',
  '71',
  '1',
  '1',
  '设计说明  门窗  1200×2100'
].join('\n')
await writeFile(
  textPath,
  template
    .replace('AC1015', 'AC1021')
    .replace('0\nENDSEC\n0\nEOF', annotations + '\n0\nENDSEC\n0\nEOF')
)
drawings.splice(-1, 0, {
  attachmentId: 'annotation',
  name: 'annotation.dxf',
  path: textPath
})
if (process.env.ET_CAD_STRESS === '1') {
  const path = join(home, 'grid-100k.dxf')
  const lines = Array.from({ length: 100000 }, (_, i) => {
    const x = (i % 500) * 2
    const y = Math.floor(i / 500) * 2
    return [
      0,
      'LINE',
      8,
      0,
      10,
      x,
      20,
      y,
      30,
      0,
      11,
      x + 1,
      21,
      y + 1,
      31,
      0
    ].join('\n')
  })
  await writeFile(
    path,
    template.replace(
      '0\nENDSEC\n0\nEOF',
      lines.join('\n') + '\n0\nENDSEC\n0\nEOF'
    )
  )
  drawings.splice(-1, 0, {
    attachmentId: 'stress',
    name: 'grid-100k.dxf',
    path
  })
}
let bytes = 0
let lastAsset = 0
const transfers = new Map()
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
      if (attachmentId === 'slow') await delay(1500)
      yield await readFile(
        drawings.find(item => item.attachmentId === attachmentId).path
      )
    }
  }
})
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (url.pathname === '/') {
    res.setHeader('Content-Type', 'text/html')
    // Keep the guide's 443 px model viewport despite the 26 px revision row.
    // Otherwise the same drag selects a different area in drawing coordinates.
    const height = process.env.ET_CAD_GUIDE ? 706 : 680
    res.end(`<html lang="zh-CN"><script>
      window.messages = []
      addEventListener('message', event => window.messages.push(event.data))
    </script><iframe allowfullscreen width="960" height="${height}" src="/et-dsh/viewer/?session=${sessionId}"></iframe>`)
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
    if (process.env.ET_SLOW_FONT && url.pathname.endsWith('/hztxt.shx'))
      await delay(5500)
    const result = await callRoute(
      route,
      new Request(url, { method, headers: req.headers, body })
    )
    res.writeHead(result.status, Object.fromEntries(result.headers))
    const buffer = Buffer.from(await result.arrayBuffer())
    if (url.pathname.startsWith('/et-dsh/viewer/')) {
      bytes += buffer.length
      if (buffer.length)
        transfers.set(url.pathname, (transfers.get(url.pathname) ?? 0) + 1)
      lastAsset = Date.now()
      if (releaseRoot && buffer.length > 100000)
        console.log(url.pathname, buffer.length)
    }
    res.end(buffer)
  } catch (error) {
    res.writeHead(500).end(String(error))
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let proxy
if (gateway) {
  const target = new URL('http://127.0.0.1:' + server.address().port)
  proxy = createServer((req, res) =>
    gateway.proxyHttp(req, res, {
      target,
      path: req.url,
      headers: gateway.pluginRequestHeaders(req)
    })
  )
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
}
let browser
try {
  browser = await chromium.launchPersistentContext(join(home, 'profile'), {
    locale: 'en-US',
    executablePath: process.env.ET_DSH_TEST_BROWSER,
    args: [
      '--enable-webgl',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader'
    ]
  })
  const page = await browser.newPage()
  await page.setContent(
    ['et-dsh/viewer/', 'other/viewer/']
      .map(
        path =>
          `<div class="edrv-full-view">
      <div class="edrv-review-header"><div class="edrv-pathbar">File</div></div>
      <div class="edrv-editor-area"><div><iframe srcdoc="" src="/dsh/${path}"></iframe></div></div>
    </div>`
      )
      .join('')
  )
  await page.addStyleTag({
    content: await readFile(
      new URL('../client/panel.css', import.meta.url),
      'utf8'
    )
  })
  const headers = page.locator('.edrv-review-header')
  assert.equal(await headers.first().isVisible(), false)
  assert.equal(await headers.last().isVisible(), true)
  page.setDefaultTimeout(120000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const origin = `http://127.0.0.1:${(proxy ?? server).address().port}`
  // Observing requests preserves browser caching. Routing them would disable it.
  page.on('request', request => {
    const url = new URL(request.url())
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin)
      errors.push('Unexpected external request ' + url.origin + url.pathname)
  })
  const start = async () => {
    const at = Date.now()
    await page.goto(origin)
    await page.waitForFunction(() =>
      window.messages.some(m => m.type === 'cad.ready')
    )
    const frame = page.frames().find(f => f.url().includes('/et-dsh/viewer/'))
    const traffic = await frame.evaluate(() => {
      const manager = window.__etTestManager
      if (!manager)
        return performance
          .getEntriesByType('resource')
          .reduce((n, r) => n + r.transferSize, 0)
      window.log = []
      for (const key of [
        'documentRead',
        'initialSceneReady',
        'openFailed',
        'openCancelled'
      ]) {
        manager.events[key].addEventListener(
          ({ doc, partialGeometry, recoveredPartialContent, phase }) =>
            window.log.push({
              key,
              name: doc.fileName,
              at: performance.now(),
              partialGeometry,
              recoveredPartialContent,
              phase
            })
        )
      }
      parent.addEventListener('message', ({ data }) => {
        if (data?.type?.startsWith('cad.open'))
          window.log.push({
            key: data.type,
            requestId: data.requestId,
            at: performance.now()
          })
      })
      return performance
        .getEntriesByType('resource')
        .reduce((n, r) => n + r.transferSize, 0)
    })
    console.log('Viewer ready', Date.now() - at, 'ms', traffic, 'bytes')
    return frame
  }
  const send = (attachmentId, requestId) =>
    page.evaluate(
      payload =>
        document
          .querySelector('iframe')
          .contentWindow.postMessage(payload, location.origin),
      {
        type: 'cad.open',
        attachmentId,
        manualEditing: true,
        requestId,
        name: drawings.find(f => f.attachmentId === attachmentId).name
      }
    )
  const complete = async requestId => {
    await page.waitForFunction(
      id =>
        window.messages.some(
          m => m.requestId === id && m.type.startsWith('cad.open')
        ),
      requestId
    )
    return page.evaluate(
      id =>
        window.messages.find(
          m => m.requestId === id && m.type.startsWith('cad.open')
        ).type,
      requestId
    )
  }
  const presetFonts = ['simsun.woff', 'hztxt.shx']
  function checkFonts() {
    for (const file of presetFonts) {
      const count = transfers.get('/et-dsh/viewer/cad-data/fonts/' + file)
      console.log('Font transfers', file, count)
      assert.equal(count, 1, 'Cold font transfer count for ' + file)
    }
  }
  if (releaseRoot) {
    for (let i = 0; i < 2; i++) {
      const before = bytes
      const frame = await start()
      assert.equal(
        await frame.evaluate(() => typeof window.__etTestManager),
        'undefined'
      )
      await send(
        process.env.ET_SLOW_FONT || process.env.ET_CAD_GUIDE
          ? 'canteen'
          : 'dwg',
        i
      )
      assert.equal(await complete(i), 'cad.opened')
      await frame.locator('.ml-cad-container canvas').first().waitFor()
      assert.equal(
        await frame.locator('.et-partial-drawing:visible').count(),
        0
      )
      // Worker requests can still be in flight after a second with no
      // completed responses. Require both bodies before measuring cold bytes.
      const until = Date.now() + 30000
      const pending = () =>
        presetFonts.some(
          file => !transfers.has('/et-dsh/viewer/cad-data/fonts/' + file)
        )
      lastAsset = Date.now()
      while ((pending() || Date.now() - lastAsset < 1000) && Date.now() < until)
        await delay(100)
      if (i === 0) {
        // The worker parses the body before committing it. Reloading the page
        // during that transaction discards the cold cache we want to measure.
        await frame.waitForFunction(
          async names => {
            const api = window.indexedDB
            const dbInfo = await api.databases()
            if (!dbInfo.some(info => info.name === 'mlightcad')) return false
            return new Promise((resolve, reject) => {
              const open = api.open('mlightcad')
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const db = open.result
                const keys = db
                  .transaction('fonts')
                  .objectStore('fonts')
                  .getAllKeys()
                keys.onerror = () => reject(keys.error)
                keys.onsuccess = () =>
                  resolve(names.every(name => keys.result.includes(name)))
                db.close()
              }
            })
          },
          ['simsun', 'hztxt'],
          { timeout: 30000, polling: 150 }
        )
      }
      checkFonts()
      if (
        (process.env.ET_SLOW_FONT || process.env.ET_CAD_GUIDE) &&
        process.env.ET_CAD_CHECK_ORIGINAL_FONTS === '1'
      ) {
        assert.equal(
          await frame.locator('[data-action=missing-fonts]').count(),
          0
        )
        for (const file of [
          'gost.shx',
          'gost_common.ttf',
          'cs_gost2304.shx',
          'romrust.shx'
        ])
          assert.ok(
            transfers.has('/et-dsh/viewer/cad-data/fonts/' + file),
            file
          )
      }
      assert.ok(
        Date.now() - lastAsset >= 1000,
        'Static transfers did not settle'
      )
      console.log(
        'Release viewer static body bytes',
        gateway ? 'Flash' : 'native',
        i,
        bytes - before
      )
      if (process.env.ET_PREVIEW_SHOTS && i === 0)
        await page.locator('iframe').screenshot({
          path: join(
            process.env.ET_PREVIEW_SHOTS,
            process.env.ET_SLOW_FONT
              ? 'slow-font.png'
              : gateway
                ? 'flash.png'
                : 'native.png'
          )
        })
      if (i === 1 && process.env.ET_CAD_GUIDE) {
        const shot = name =>
          page
            .locator('iframe')
            .screenshot({ path: join(process.env.ET_CAD_GUIDE, name + '.png') })
        const box = await frame
          .locator('.ml-cad-container canvas')
          .first()
          .boundingBox()
        assert.ok(box)
        assert.ok(box.width > 572 && box.height > 434, JSON.stringify(box))
        await frame.locator('[data-action=quote]').click()
        await frame.locator('[data-action=quote][aria-pressed=true]').waitFor()
        await page.mouse.move(box.x + 104, box.y + 211)
        await page.mouse.down()
        await page.mouse.move(box.x + 572, box.y + 434, { steps: 16 })
        await shot('drag')
        await page.mouse.up()
        await page.waitForFunction(
          () =>
            window.messages.some(
              m => m.type === 'cad.quote' && m.bboxWcs?.length === 4
            ),
          undefined,
          { timeout: 45000 }
        )
        const quote = await page.evaluate(() =>
          window.messages.find(m => m.type === 'cad.quote')
        )
        assert.equal(quote.objectIds, undefined)
        console.log('Real DWG rectangle (WCS)', quote.bboxWcs)
        const expected = [454.815394, -4261.084364, 64521.190339, 26266.26951]
        for (const [index, value] of expected.entries())
          assert.ok(
            Math.abs(quote.bboxWcs[index] - value) < 0.001,
            'The canteen split must cover the original WCS rectangle'
          )
        await page.mouse.move(box.x + 780, box.y + 275)
        await shot('quote')
        await page.keyboard.press('Escape')
        const hostModule = name =>
          import(pathToFileURL(join(releaseRoot, 'host', name + '.js')).href)
        const { acapTaskSnapshot, inWorkspace } = await hostModule('vault')
        const bytes = await inWorkspace(home, () =>
          acapTaskSnapshot(quote.taskId, sessionId)
        )
        const { AcApWorker } = await hostModule('compute')
        const selection = { bboxWcs: quote.bboxWcs }
        const worker = new AcApWorker(
          bytes,
          [{ purpose: 'target', selection }],
          []
        )
        const signal = AbortSignal.timeout(180000)
        try {
          const context = await worker.run('get_context', {}, signal)
          const found = await worker.run(
            'query',
            { ...selection, limit: 5 },
            signal
          )
          assert.ok(found.total > 0)
          assert.equal(found.partial, true)
          assert.equal(found.unlocatedCount, 72)
          console.log(
            'Stored quote bytes, model objects, rectangle matches',
            bytes.length,
            context.count,
            found.total
          )
        } finally {
          worker.close()
        }
        if (process.env.ET_CAD_PYTHON) {
          const { acapSplitPlan, acapSplitSnapshot } = await hostModule('split')
          const plan = acapSplitPlan(
            { mode: 'rectangle', quoteId: quote.quoteId },
            [quote]
          )
          const output = await acapSplitSnapshot(
            plan,
            {
              taskId: quote.taskId,
              drawingId: quote.drawingId,
              baselineVersion: quote.version,
              fingerprint: quote.fingerprint
            },
            bytes,
            signal,
            async () => home
          )
          assert.equal(output.output_count, 1)
          assert.equal(output.entity_count, 1589)
          assert.equal(output.preview_status, 'ok')
          const manifest = JSON.parse(
            await readFile(join(home, output.manifest), 'utf8')
          )
          assert.deepEqual(manifest.bbox, quote.bboxWcs)
          assert.equal(manifest.fingerprint, quote.fingerprint)
          const part = await readFile(join(home, output.files[0]))
          assert.ok(part.length)
          const { execFileSync } = await import('node:child_process')
          execFileSync(process.env.ET_CAD_PYTHON, [
            '-I',
            '-B',
            '-c',
            `import sys,ezdxf
d=ezdxf.readfile(sys.argv[1])
assert len(d.modelspace())==1589
assert len(d.blocks['equip 0443'])==14
assert len(d.modelspace().query("3DSOLID"))==1
assert all(e.sab for e in list(d.blocks['equip 0443'])+list(d.modelspace().query("3DSOLID")))
assert not d.audit().errors`,
            join(home, output.files[0])
          ])
          const png = await readFile(join(home, output.previews[0]))
          assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
          await writeFile(join(process.env.ET_CAD_GUIDE, 'split.png'), png)
          console.log(
            'DWG rectangle DXF and preview bytes',
            part.length,
            png.length
          )
        }
      }
    }
    assert.deepEqual(errors, [])
    const check = await page.request.get(
      origin + '/et-dsh/viewer/assets/libredwg-web.wasm',
      { headers: { 'Accept-Encoding': 'gzip' } }
    )
    assert.equal(check.headers()['content-encoding'], 'gzip')
    assert.equal(
      check.headers()['cache-control'],
      gateway ? 'private, no-store' : 'private, no-cache'
    )
  } else {
    const frame = await start()
    async function resizeTo(width) {
      await page
        .locator('iframe')
        .evaluate((el, w) => (el.width = String(w)), width)
      await frame.waitForFunction(w => {
        const v = window.__etTestManager.curView
        return (
          innerWidth === w &&
          v.width === v.container.clientWidth &&
          v.height === v.container.clientHeight &&
          !v.isDirty
        )
      }, width)
    }
    const stats = []
    for (const [id, file] of drawings.slice(0, -1).entries()) {
      const at = await frame.evaluate(() => performance.now())
      await send(file.attachmentId, id)
      assert.equal(await complete(id), 'cad.opened', file.name)
      await frame.waitForFunction(
        ({ name, at }) =>
          window.log.some(
            e => e.name === name && e.at >= at && e.key === 'initialSceneReady'
          ),
        { name: file.name, at }
      )
      const row = await frame.evaluate(at => {
        const m = window.__etTestManager,
          v = m.curView
        const { width, height } = v.canvas.getBoundingClientRect()
        const log = window.log.filter(e => e.at >= at)
        const ready = log.find(e => e.key === 'initialSceneReady')
        const timing = key => Math.round(log.find(e => e.key === key).at - at)
        return {
          overlay: !!document.querySelector('.ml-ccl-overlay')?.getClientRects()
            .length,
          name: m.curDocument.fileName,
          frames: v.sceneRenderCount,
          read: timing('documentRead'),
          opened: timing('cad.opened'),
          ready: timing('initialSceneReady'),
          entities: v.cadScene.layouts.get(v.activeLayoutBtrId)?.entityCount,
          partial: ready.partialGeometry || ready.recoveredPartialContent,
          missingFonts: Object.keys(v.missedData.fonts),
          missingImages: v.missedData.images.size,
          unresolvedReferences: v.missedData.xrefs.length,
          width,
          height,
          documents: m.documents.length,
          failures: v.sceneRenderFailureCount
        }
      }, at)
      console.log(row)
      assert.ok(row.width > 0 && row.height > 0 && row.entities > 0)
      assert.equal(row.failures, 0)
      assert.equal(row.name, file.name)
      if (file.attachmentId === 'stress') assert.equal(row.entities, 100001)
      if (
        file.attachmentId === 'canteen' &&
        process.env.ET_CAD_CHECK_ORIGINAL_FONTS === '1'
      ) {
        assert.deepEqual(
          row.missingFonts,
          [],
          'Drawing has unresolved SHX or MTEXT fonts'
        )
        for (const file of [
          'gost.shx',
          'gost_common.ttf',
          'cs_gost2304.shx',
          'romrust.shx'
        ])
          assert.ok(
            [...transfers.keys()].some(path => path.endsWith('/' + file)),
            'No font body for ' + file
          )
      }
      if (file.attachmentId === 'annotation') {
        assert.equal(row.entities, 3, 'Expected line, TEXT and MTEXT')
        assert.deepEqual(row.missingFonts, [])
      }
      stats.push(row)
      await frame
        .locator('.ml-ccl-overlay:visible')
        .first()
        .waitFor({ state: 'hidden' })
      console.log(
        'Unblocked',
        Math.round((await frame.evaluate(() => performance.now())) - at)
      )
      const measure = () =>
        frame.evaluate(() => {
          const v = window.__etTestManager.curView
          const r = v.canvas.getBoundingClientRect()
          const box = v.getDrawingExtents()
          const corners = [box.min, box.max].map(p => v.worldToScreen(p))
          const cli = document
            .querySelector('.ml-cli-bar')
            ?.getBoundingClientRect()
          return {
            width: r.width,
            height: r.height,
            corners: corners.map(p => [p.x, p.y]),
            toolOverlap:
              r.right -
              (document
                .querySelector('.ml-vertical-toolbar-host [role=toolbar]')
                ?.getBoundingClientRect().left ?? Infinity),
            covered: cli?.height ? r.bottom - cli.top : 0
          }
        })
      assert.equal(
        await frame.locator('[data-action=missing-fonts]').count(),
        0
      )
      if (row.missingFonts.length)
        await frame
          .locator('.ml-status-bar .ml-warning-button')
          .waitFor({ timeout: 5000 })
      const bounds = await measure()
      row.bounds = bounds
      console.log('Canvas', bounds)
      if (process.env.ET_PREVIEW_SHOTS)
        await page.locator('iframe').screenshot({
          path: join(process.env.ET_PREVIEW_SHOTS, file.name + '.png')
        })
      if (id === 2) {
        await resizeTo(420)
        await send('hatch', 90)
        assert.equal(await complete(90), 'cad.opened')
        const parked = await measure()
        if (process.env.ET_PREVIEW_SHOTS)
          await page.locator('iframe').screenshot({
            path: join(process.env.ET_PREVIEW_SHOTS, 'resumed.png')
          })
        assert.equal(
          await frame.evaluate(() => window.__etTestManager.curView.isDirty),
          false
        )
        console.log('Resumed', parked)
        assert.equal(
          await frame.evaluate(
            () => window.__etTestManager.curDocument.fileName
          ),
          'hatch.dxf'
        )
        for (const [x, y] of parked.corners)
          assert.ok(
            x >= 0 && x <= parked.width && y >= 0 && y <= parked.height,
            'Cached drawing clipped'
          )
        await resizeTo(960)
      }
      if (id === 0) {
        await resizeTo(420)
        row.narrow = await measure()
        console.log('Narrow', row.narrow)
        if (process.env.ET_PREVIEW_SHOTS)
          await page.locator('iframe').screenshot({
            path: join(process.env.ET_PREVIEW_SHOTS, 'narrow.png')
          })
        await resizeTo(960)
        const canvas = await frame
          .locator('.ml-cad-main canvas')
          .first()
          .boundingBox()
        const x = canvas.x + canvas.width / 2,
          y = canvas.y + canvas.height / 2
        const camera = () =>
          frame.evaluate(() => {
            const v = window.__etTestManager.curView
            return [
              v.internalCamera.zoom,
              v.center.x,
              v.center.y,
              v.sceneRenderCount
            ]
          })
        const before = await camera()
        await frame.evaluate(() => {
          const m = window.__etTestManager
          const ids = []
          for (const e of m.curDocument.database.tables.blockTable.modelSpace.newIterator())
            ids.push(e.objectId)
          m.curView.selectionSet.add(ids.slice(0, 10))
          window.writes = 0
          new MutationObserver(records => {
            window.writes += records.filter(r => r.type === 'childList').length
          }).observe(document.querySelector('.et-dsh-pick-confirm'), {
            childList: true,
            subtree: true
          })
        })
        await page.mouse.move(x, y)
        await page.mouse.wheel(0, -120)
        await frame.waitForFunction(
          z => window.__etTestManager.curView.internalCamera.zoom !== z,
          before[0],
          { timeout: 5000 }
        )
        const zoomed = await camera()
        await page.mouse.down({ button: 'middle' })
        await page.mouse.move(x + 65, y + 40, { steps: 8 })
        await page.mouse.up({ button: 'middle' })
        const panned = await camera()
        row.writes = await frame.evaluate(() => window.writes)
        console.log('View', before, zoomed, panned, 'DOM writes', row.writes)
        await frame.evaluate(() =>
          window.__etTestManager.curView.selectionSet.clear()
        )
        assert.notDeepEqual(panned.slice(1, 3), zoomed.slice(1, 3))
        await resizeTo(420)
        const resized = await camera()
        for (const i of [0, 1, 2])
          assert.ok(Math.abs(resized[i] - panned[i]) < 1e-5)
        await resizeTo(960)
      }
    }
    const old = page.waitForRequest(r =>
      r.url().endsWith('/attachment/probe/slow')
    )
    await send('slow', 100)
    await old
    await send('dwg', 101)
    assert.equal(await complete(101), 'cad.opened')
    const superseded = await complete(100)
    console.log('Superseded:', superseded)
    checkFonts()
    const coldBytes = bytes
    const warm = await start()
    await send('dwg', 102)
    assert.equal(await complete(102), 'cad.opened')
    await warm.waitForFunction(() =>
      window.log.some(e => e.key === 'initialSceneReady')
    )
    console.log(
      'Static bytes for full run and warm DWG reopen',
      coldBytes,
      bytes - coldBytes
    )
    if (gateway) {
      assert.ok(
        bytes - coldBytes < 7 * 1024 * 1024,
        'Unexpected Flash resource transfers'
      )
      checkFonts()
    } else
      assert.ok(
        bytes - coldBytes < 1024 * 1024,
        'Warm reopen re-downloaded viewer resources'
      )
    // Simulate a converter failure without relying on a specific unsupported entity.
    await warm.evaluate(() => {
      const manager = window.__etTestManager
      manager.events.initialSceneReady.dispatch({
        doc: manager.curDocument,
        partialGeometry: true
      })
    })
    await warm.locator('.et-partial-drawing').waitFor()
    await send('block', 103)
    assert.equal(await complete(103), 'cad.opened')
    await warm.locator('.et-partial-drawing').waitFor({ state: 'detached' })
    await send('dwg', 104)
    assert.equal(await complete(104), 'cad.opened')
    await warm.locator('.et-partial-drawing').waitFor()
    await send('canteen', 105)
    assert.equal(await complete(105), 'cad.opened')
    const cameraState = () =>
      warm.evaluate(() => {
        const view = window.__etTestManager.curView
        return {
          zoom: view.internalCamera.zoom,
          x: view.center.x,
          y: view.center.y,
          renders: view.sceneRenderCount,
          failures: view.sceneRenderFailureCount
        }
      })
    const before = await cameraState()
    const canvas = await warm
      .locator('.ml-cad-main canvas')
      .first()
      .boundingBox()
    const x = canvas.x + canvas.width / 2,
      y = canvas.y + canvas.height / 2
    await page.mouse.move(x, y)
    const started = Date.now()
    await page.mouse.wheel(0, -120)
    await warm.waitForFunction(
      z => window.__etTestManager.curView.internalCamera.zoom !== z,
      before.zoom
    )
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(x + 90, y + 36, { steps: 8 })
    await page.mouse.up({ button: 'middle' })
    await warm.waitForFunction(() => !window.__etTestManager.curView.isDirty)
    const after = await cameraState()
    console.log(
      'Large DWG zoom and eight pan steps, ms and renders',
      Date.now() - started,
      after.renders - before.renders
    )
    assert.equal(after.failures, 0)
    assert.notEqual(after.x, before.x)
    assert.ok(after.renders > before.renders)
    const font = stats.find(row => row.name === 'canteen.dwg').missingFonts[0]
    if (font) {
      await warm.locator('.ml-status-bar .ml-warning-button').click()
      await warm
        .getByText(font, { exact: true })
        .first()
        .waitFor({ timeout: 5000 })
      if (process.env.ET_PREVIEW_SHOTS)
        await page.locator('iframe').screenshot({
          path: join(process.env.ET_PREVIEW_SHOTS, 'font-panel.png')
        })
    }
    const url = origin + '/et-dsh/viewer/assets/libredwg-web.wasm'
    const response = await page.request.head(url)
    const plain = await page.request.get(url, {
      headers: { 'Accept-Encoding': 'gzip;q=0' }
    })
    const compressed = await page.request.get(url, {
      headers: { 'Accept-Encoding': 'gzip' }
    })
    assert.equal(plain.headers()['content-encoding'], undefined)
    assert.equal(compressed.headers()['content-encoding'], 'gzip')
    assert.deepEqual(await compressed.body(), await plain.body())
    assert.notEqual(compressed.headers().etag, plain.headers().etag)
    const tag = response.headers().etag
    assert.ok(tag)
    assert.equal(
      (
        await page.request.get(url, { headers: { 'If-None-Match': tag } })
      ).status(),
      304
    )
    assert.equal(
      (
        await page.request.head(url, {
          headers: { 'If-None-Match': '"stale"' }
        })
      ).status(),
      200
    )
    const attachmentCache = (
      await page.request.get(origin + '/et-dsh/attachment/probe/dwg')
    ).headers()['cache-control']
    assert.equal(attachmentCache, gateway ? 'private, no-store' : 'no-store')

    assert.ok(stats.at(-1).documents <= 3)
    assert.deepEqual(errors, [])
    assert.equal(superseded, 'cad.open-cancelled')
    for (const row of stats) {
      assert.ok(row.opened >= row.ready, row.name + ' reported before render')
      assert.equal(row.overlay, false, 'Open completed with a blocking overlay')
      assert.ok(row.bounds.covered <= 0, 'Command line covers the canvas')
      assert.equal(row.partial, false)
      for (const bounds of [row.bounds, row.narrow].filter(Boolean)) {
        for (const [x, y] of bounds.corners) {
          assert.ok(
            x >= 0 && x <= bounds.width && y >= 0 && y <= bounds.height,
            'Preview clipped ' + row.name
          )
        }
        assert.ok(bounds.toolOverlap <= 0, 'Toolbar covers the drawing')
      }
    }
    assert.equal(stats[0].writes, 0, 'Navigation rebuilt selection text')
  }
} finally {
  await browser?.close()
  if (proxy) await new Promise(resolve => proxy.close(resolve))
  await new Promise(resolve => server.close(resolve))
  await rm(home, { recursive: true, force: true })
}
