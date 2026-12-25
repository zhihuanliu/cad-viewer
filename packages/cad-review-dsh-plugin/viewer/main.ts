import './style.css'

import {
  type AcUiLabel,
  acuiLocale,
  acuiReviewMessages
} from '../src/messages.js'
import type { AcApResult, AcApReviewView } from '../src/model.js'
import { acuiOpen } from './canvas.js'
import { acuiPreferences } from './preferences.js'

const params = new URLSearchParams(location.search)
const session = params.get('session') ?? ''
const lang = acuiLocale(params.get('lang') || navigator.language)
const t = acuiReviewMessages[lang]
document.documentElement.lang = lang
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
document.title = t.title
const $ = (id: string) => document.getElementById(id)!
const drawing = $('drawing') as HTMLSelectElement
const list = $('list'),
  drawer = $('drawer'),
  nav = document.querySelector('nav')!
const key = 'cad-review:current:' + session
let current = params.get('drawing') ?? acuiPreferences.get(key)
let denied = false
let retryDelay = 1500
let cad: Awaited<ReturnType<typeof acuiOpen>> | undefined
let state: AcApReviewView | undefined
let scopeId: string | undefined
let results: AcApResult[] = []
let notice: number
function message(text: string, permanent = false) {
  if (denied) return
  clearTimeout(notice)
  $('message').textContent = text
  if (!permanent)
    notice = window.setTimeout(() => $('message').replaceChildren(), 3600)
}
function fail(err: unknown) {
  if (denied) return
  console.error(err)
  message(err instanceof Error && err.message === 'limit' ? t.limit : t.error)
}
function element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
function button(id: AcUiLabel, action: () => unknown, icon?: string) {
  const b = element('button', icon ? '' : t[id])
  b.id = id
  b.title = t[id]
  b.setAttribute('aria-label', t[id])
  b.onclick = () => void Promise.resolve().then(action).catch(fail)
  if (icon) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg'),
      p = document.createElementNS(ns, 'path')
    svg.setAttribute('viewBox', '0 0 24 24')
    p.setAttribute('d', icon)
    svg.append(p)
    b.append(svg)
  }
  return b
}
function revoke() {
  if (denied) return
  denied = true
  clearTimeout(notice)
  delete document.body.dataset.ready
  void cad?.dispose().catch(console.error)
  state = undefined
  cad = undefined
  results = []
  drawer.replaceChildren()
  drawing.replaceChildren()
  list.replaceChildren()
  document.body.replaceChildren(element('p', t.error))
}
function checked(response: Response) {
  if (response.status === 403 || response.status === 401) {
    revoke()
  }
  if (denied || !response.ok)
    throw Error(response.status === 413 ? 'limit' : 'request')
  return response
}
async function request(route: string, body?: unknown, since?: number) {
  if (denied) throw Error('forbidden')
  const url = new URL('../api/' + route, location.href)
  url.searchParams.set('session', session)
  if (scopeId) url.searchParams.set('scopeId', scopeId)
  if (since !== undefined) url.searchParams.set('since', String(since))
  const init: RequestInit = {}
  if (route === 'state') init.signal = AbortSignal.timeout(15000)
  if (body) {
    init.method = 'POST'
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
    if (new Blob([init.body]).size > 32 * 1024 * 1024) throw Error('limit')
  }
  return checked(await fetch(url, init))
}
function panel(title: string) {
  drawer.hidden = false
  const head = element('div', title)
  head.append(
    button('close', () => (drawer.hidden = true), 'M6 6l12 12M18 6 6 18')
  )
  drawer.replaceChildren(head)
}
function layerPanel() {
  if (!cad) return
  panel(t.layers)
  for (const l of cad.layers) {
    const row = element('label', l.name)
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = !l.isOff && !l.isFrozen
    input.disabled = l.isFrozen
    input.onchange = () => cad?.layer(l, input.checked)
    row.prepend(input)
    drawer.append(row)
  }
}
function change() {
  if (!cad) return
  const count = cad.ids().length
  const kind = cad.region ? 'region' : count ? 'objects' : 'whole'
  $('count').textContent = t[kind] + (count ? ' · ' + count : '')
  $('quote').title = t.quote + ' · ' + $('count').textContent
}
function send(
  ref: string,
  text: string,
  item?: AcApResult,
  intent?: 'ask' | 'review'
) {
  if (denied) return
  window.parent.postMessage(
    {
      type: 'review-quote',
      ref,
      resultId: item?.id,
      intent,
      summary: drawing.selectedOptions[0].text + ' · ' + text
    },
    location.origin
  )
}
window.addEventListener('message', e => {
  if (
    e.source === parent &&
    e.origin === location.origin &&
    e.data?.type === 'review-added'
  )
    message(e.data.ok ? t.added : t.error)
})
async function quote() {
  if (!cad || !current) return
  const b = $('quote') as HTMLButtonElement
  b.disabled = true
  try {
    const scope = await cad.scope(current)
    const { ref } = await (await request('quote', scope)).json()
    send(ref, t[scope.kind] + ' · ' + scope.entities.length)
    if (scope.unbounded && scope.kind === 'region')
      setTimeout(() => message(t.partial), 500)
  } finally {
    b.disabled = false
  }
}
function detail(item: AcApResult, locate = true) {
  if (locate) cad?.locate(item.bounds)
  panel(item.title)
  const badge = element('strong', t[item.status])
  badge.className = item.status
  drawer.append(badge, element('p', item.reason))
  for (const field of ['expected', 'actual'] as const)
    if (item[field]) drawer.append(element('p', t[field] + ' · ' + item[field]))
  if (item.objectId) drawer.append(element('code', '#' + item.objectId))
  drawer.append(element('small', new Date(item.createdAt).toLocaleString(lang)))
  if (item.confirmedAt) drawer.append(element('p', '✓ ' + t.confirmed))
  else
    drawer.append(
      button('confirm', async () => {
        const updated = await (await request('confirm', { id: item.id })).json()
        detail(updated, false)
      })
    )
  for (const action of ['ask', 'review'] as const)
    drawer.append(
      button(action, () =>
        send(item.ref, t[action] + ' · ' + item.title, item, action)
      )
    )
}
function inspect(id?: string, marker?: AcApResult) {
  drawer.hidden = true
  if (marker) {
    detail(marker, false)
    return
  }
  if (!id || !cad) return
  const matches = results.filter(r => r.objectId === id)
  const latest = matches.at(-1)
  if (latest) detail(latest, false)
  else panel(t.details)
  const info = cad.detail(id)
  if (info) drawer.append(element('pre', JSON.stringify(info, null, 2)))
}
function render() {
  if (!state || !current || !cad) return
  const items = state.results.filter(r => r.drawingId === current)
  const seenKey = key + ':seen:' + current
  if (items.length > Number(acuiPreferences.get(seenKey) ?? 0))
    list.hidden = false
  acuiPreferences.set(seenKey, String(items.length))
  results = items
  cad.show(items)
  $('toggle').textContent = t.results + ' · ' + items.length
  list.replaceChildren()
  if (!items.length) list.append(element('p', t.empty))
  items.forEach((item, i) => {
    const row = element('button', '')
    const status = element('strong', t[item.status])
    status.className = item.status
    row.append(
      element('code', '#' + (i + 1)),
      element('span', item.title),
      status,
      element('span', item.confirmedAt ? '✓' : '')
    )
    row.onclick = () => detail(item)
    list.append(row)
  })
}
function switchDrawing(id: string) {
  cad?.save()
  acuiPreferences.set(key, id)
  const url = new URL(location.href)
  url.searchParams.set('drawing', id)
  location.replace(url)
}
const picker = document.createElement('input')
picker.type = 'file'
picker.accept = '.dxf,.dwg'
picker.hidden = true
const openDrawing = button('open', () => {})
openDrawing.onclick = () => picker.click()
drawing.before(openDrawing, picker)
picker.onchange = async () => {
  const file = picker.files?.[0]
  if (!file) return
  picker.value = ''
  openDrawing.disabled = true
  try {
    if (!/\.(dwg|dxf)$/i.test(file.name) || !file.size) throw Error('file')
    if (file.size > 128 * 1024 * 1024) throw Error('limit')
    message(t.loading, true)
    const url = new URL('../api/import', location.href)
    url.search = new URLSearchParams({ session, name: file.name }).toString()
    if (scopeId) url.searchParams.set('scopeId', scopeId)
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file
    })
    checked(res)
    const { id } = await res.json()
    switchDrawing(id)
  } catch (error) {
    fail(error)
  } finally {
    openDrawing.disabled = false
  }
}
drawing.onchange = () => switchDrawing(drawing.value)
$('toggle').onclick = () => {
  list.hidden = !list.hidden
}
$('toggle').textContent = t.results
$('full').replaceWith(
  button(
    'full',
    () =>
      document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen(),
    'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6'
  )
)
const modes = {
  select: 'M5 3l14 10-7 1-4 7z',
  pan: 'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4',
  region: 'M4 8V4h4m8 0h4v4M4 16v4h4m8 0h4v-4M4 11v2m16-2v2M11 4h2m-2 16h2'
}
for (const mode of Object.keys(modes) as (keyof typeof modes)[]) {
  const b = button(
    mode,
    () => {
      cad?.setMode(mode)
      for (const m of Object.keys(modes))
        $(m).setAttribute('aria-pressed', String(m === mode))
    },
    modes[mode]
  )
  b.setAttribute('aria-pressed', String(mode === 'select'))
  nav.append(b)
}
nav.append(
  button('zoomIn', () => cad?.scale(0.75), 'M4 12h16M12 4v16'),
  button('zoomOut', () => cad?.scale(1 / 0.75), 'M4 12h16'),
  button('fit', () => cad?.fit(), 'M3 6h18v12H3zM7 10h10v4H7z'),
  button(
    'layers',
    layerPanel,
    'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5'
  ),
  button(
    'clear',
    () => {
      cad?.clear()
      drawer.hidden = true
    },
    'M5 5l14 14M19 5 5 19'
  ),
  button('quote', quote)
)
$('scale').title = t.units
document.addEventListener('keydown', e => {
  if (!denied && e.key === 'Escape' && !document.fullscreenElement)
    $('clear').click()
})
async function poll() {
  if (denied) return
  let readingState = true
  try {
    const res = await request('state', undefined, state?.revision)
    const next: AcApReviewView | undefined =
      res.status === 204 ? undefined : await res.json()
    if (denied) return
    readingState = false
    if (retryDelay > 1500) {
      retryDelay = 1500
      message(state && !state.drawings.length ? t.guide : '', true)
    }
    if (next) {
      scopeId = next.scopeId
      const last = next.drawings.at(-1)
      if (!last) {
        state = next
        message(t.guide, true)
        window.setTimeout(poll, 1500)
        return
      }
      const latestKey = key + ':latest'
      const file =
        (!cad &&
        !params.has('drawing') &&
        acuiPreferences.get(latestKey) !== last.id
          ? last
          : next.drawings.find(d => d.id === current)) ?? last
      if (cad && file.id !== current) {
        switchDrawing(file.id)
        return
      }
      if (cad && last.id !== state?.drawings.at(-1)?.id) message(t.available)
      acuiPreferences.set(latestKey, last.id)
      current = file.id
      acuiPreferences.set(key, current)
      drawing.replaceChildren(
        ...next.drawings.map(
          d =>
            new Option(
              d.name + ' · V' + d.version,
              d.id,
              false,
              d.id === current
            )
        )
      )
      if (!cad) {
        message(t.loading, true)
        const bytes = await (await request('file/' + current)).arrayBuffer()
        const opened = await acuiOpen(
          file.name,
          bytes,
          key + ':' + current,
          lang,
          change,
          inspect
        )
        if (denied) {
          await opened.dispose()
          return
        }
        cad = opened
        change()
        message('')
      }
      const focus = next.focus
      if (
        focus &&
        focus.id !== acuiPreferences.get(key + ':focus:' + current) &&
        focus.drawingId === current
      ) {
        cad.locate(focus.bounds)
        document.body.dataset.focus = focus.id
        acuiPreferences.set(key + ':focus:' + current, focus.id)
      }
      state = next
      render()
      document.body.dataset.ready = 'true'
      document.body.dataset.format = file.name.slice(-3).toLowerCase()
    }
  } catch (e) {
    if (denied) return
    if (readingState) {
      message(t.reconnecting, true)
      retryDelay = Math.min(retryDelay * 2, 30000)
      window.setTimeout(poll, retryDelay)
      return
    }
    console.error(e)
    message(t.error, true)
    $('message').append(button('retry', () => location.reload()))
    return
  } finally {
    if (!document.body.dataset.ready) nav.inert = true
    else nav.inert = false
  }
  window.setTimeout(poll, 1500)
}
nav.inert = true
void poll()
