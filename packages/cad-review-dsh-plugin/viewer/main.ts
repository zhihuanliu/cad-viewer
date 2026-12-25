import './style.css'

import {
  type AcUiLabel,
  acuiLocale,
  acuiReviewMessages
} from '../src/messages.js'
import type {
  AcApResult,
  AcApReviewView,
  AcApWorkspaceDrawing
} from '../src/model.js'
import { acuiAssembly, acuiReviewItems } from '../src/review-ui/AcUiAssembly.js'
import { acuiRenderEvidence } from '../src/review-ui/AcUiReviewEvidence.js'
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
const resultsPanel = $('results')
const search = $('search') as HTMLInputElement
search.placeholder = t.search
search.setAttribute('aria-label', t.search)
const markers = $('markers') as HTMLInputElement
markers.after(t.markers)
const grip = $('grip')
grip.setAttribute('aria-label', t.resize)
let width = Number(acuiPreferences.get('cad-review:width')) || 360
function resizePanel(size: number) {
  width = Math.min(720, Math.max(280, size))
  document.body.style.setProperty('--panel', width + 'px')
  grip.setAttribute('aria-valuenow', String(width))
  acuiPreferences.set('cad-review:width', String(width))
}
grip.setAttribute('aria-valuemin', '280')
grip.setAttribute('aria-valuemax', '720')
resizePanel(width)
grip.onpointerdown = e => grip.setPointerCapture(e.pointerId)
grip.onpointermove = e => {
  if (grip.hasPointerCapture(e.pointerId))
    resizePanel(lang === 'ar' ? e.clientX : innerWidth - e.clientX)
}
grip.onkeydown = e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    resizePanel(
      resultsPanel.clientWidth +
        ((e.key === 'ArrowRight') === (lang === 'ar') ? 20 : -20)
    )
  }
}
const toggle = button('results', () => expand(resultsPanel.hidden))
toggle.id = 'toggle'
toggle.setAttribute('aria-controls', 'results')
function expand(open: boolean) {
  resultsPanel.hidden = !open
  toggle.setAttribute('aria-expanded', String(open))
  acuiPreferences.set(key + ':panel', open ? '1' : '0')
}
expand(acuiPreferences.get(key + ':panel') !== '0')
const filters = [
  'all',
  'difference',
  'unknown',
  'consistent',
  'confirmed'
] as const
let filter: (typeof filters)[number] = 'all'
let active: AcApResult | undefined
let candidate = 0
const drafts = new Map<string, Record<string, string>>()
const objects = (item: AcApResult) =>
  item.objectIds ?? (item.objectId ? [item.objectId] : [])
const assembly = (item: AcApResult) =>
  item.type === 'assembly' ? acuiAssembly(item.data) : undefined
const nameOf = (item: AcApResult) =>
  item.source === 'geometry' && item.type === 'overlap'
    ? t.overlap + ' · ' + item.title
    : item.title
const ruleName = (reason: string) =>
  reason === 'intersection_not_matched'
    ? t.intersection
    : reason === 'matched'
      ? t.consistent
      : reason
function highlight() {
  cad?.show(results, active, candidate, markers.checked)
}
markers.onchange = highlight
function show(item: AcApResult, locate = true, index = 0) {
  active = item
  candidate = index
  expand(true)
  drawer.hidden = true
  const bounds = assembly(item)?.attempts[index]?.bounds ?? item.bounds
  highlight()
  if (locate) cad?.locate(bounds)
  renderList()
  const selected = list.querySelector<HTMLElement>('[aria-current=true]')
  if (selected) list.scrollTop = selected.offsetTop
}
function detail(item: AcApResult) {
  const body = element('div', '')
  body.className = 'detail'
  const part = assembly(item)
  const reason = part
    ? ruleName(part.attempts[candidate]?.reason || t[item.status])
    : item.source === 'geometry'
      ? t.layers + ' · ' + item.reason
      : item.reason
  body.append(element('p', reason))
  if (item.expected !== undefined || item.actual !== undefined)
    acuiRenderEvidence(
      body,
      { expected: item.expected, actual: item.actual },
      t
    )
  if (part) {
    const attempts = element('div', '')
    attempts.className = 'attempts'
    part.attempts.forEach((_, i) => {
      const b = element('button', t.candidate + ' ' + (i + 1))
      b.setAttribute('aria-pressed', String(i === candidate))
      b.onclick = () => show(item, true, i)
      attempts.append(b)
    })
    body.append(attempts)
    const a = part.attempts[candidate]
    if (a) {
      const legend = element('p', '')
      for (const [key, kind] of [
        ['matched', 'consistent'],
        ['missing', 'unknown'],
        ['actual', 'difference']
      ] as const) {
        const label = element('span', '━ ' + t[key] + '  ')
        label.className = kind
        legend.append(label)
      }
      body.append(legend)
      if (a.visible !== undefined)
        body.append(
          element(
            'p',
            t.dimensions +
              ' · ' +
              (a.count ?? '—') +
              ' / ' +
              a.visible +
              '   ' +
              t.tolerance +
              ' · ' +
              (a.tolerance ?? '—')
          )
        )
      for (const d of a.dimensions) {
        acuiRenderEvidence(
          body,
          {
            axis: d.axis,
            expected: d.expected,
            actual: d.actual,
            deviation: d.deviation
          },
          t
        )
        if (d.reason) body.append(element('p', d.reason))
      }
    }
  }
  const read =
    !part && item.data !== undefined
      ? acuiRenderEvidence(
          body,
          item.data,
          t,
          item.ui,
          item.answers,
          drafts.get(item.id)
        )
      : undefined
  body.oninput = () => {
    const answers = read?.()
    if (answers) drafts.set(item.id, answers)
  }
  if (objects(item).length)
    body.append(
      element(
        'code',
        objects(item)
          .map(id => '#' + id)
          .join(' · ')
      )
    )
  const previous = results.find(r => r.id === item.parentId)
  if (previous) {
    const back = element('button', t.previous + ' · ' + nameOf(previous))
    back.onclick = () => {
      resetFilters()
      show(previous)
    }
    body.append(back)
  }
  body.append(element('small', new Date(item.createdAt).toLocaleString(lang)))
  const actions = element('div', '')
  actions.className = 'actions'
  if (item.confirmedAt) actions.append(element('strong', '✓ ' + t.confirmed))
  else {
    const confirm = button('confirm', async () => {
      confirm.disabled = true
      try {
        const updated = await (
          await request('confirm', { id: item.id, answers: read?.() })
        ).json()
        Object.assign(item, updated)
        drafts.delete(item.id)
        if (active?.id === item.id) show(item, false, candidate)
      } finally {
        confirm.disabled = false
      }
    })
    actions.append(confirm)
  }
  for (const action of ['ask', 'review'] as const)
    actions.append(
      button(action, () =>
        send(item.ref, t[action] + ' · ' + nameOf(item), item, action)
      )
    )
  body.append(actions)
  return body
}
function inspect(id?: string, marker?: AcApResult) {
  drawer.hidden = true
  const latest =
    marker ??
    (id ? results.filter(r => objects(r).includes(id)).at(-1) : undefined)
  if (latest) {
    resetFilters()
    show(latest, false)
    return
  }
  if (active) {
    active = undefined
    highlight()
    renderList()
  }
  if (id && cad) {
    panel(t.details)
    const info = cad.detail(id)
    if (info) drawer.append(element('pre', JSON.stringify(info, null, 2)))
  }
}
function resetFilters() {
  search.value = ''
  filter = 'all'
}
function renderList() {
  const query = search.value.trim().toLowerCase()
  const matches = (item: AcApResult, status: typeof filter) =>
    status === 'all' ||
    item.status === status ||
    (status === 'confirmed' && !!item.confirmedAt)
  $('filters').replaceChildren()
  for (const status of filters) {
    const count = results.filter(item => matches(item, status)).length
    const b = element('button', t[status] + ' ' + count)
    b.dataset.status = status
    b.className = status
    b.setAttribute('aria-pressed', String(status === filter))
    b.onclick = () => {
      filter = status
      renderList()
    }
    $('filters').append(b)
  }
  list.replaceChildren()
  let count = 0,
    visible = false
  results.forEach((item, i) => {
    if (
      !matches(item, filter) ||
      (query &&
        ![
          nameOf(item),
          item.reason,
          item.expected,
          item.actual,
          item.type,
          ...objects(item)
        ]
          .join(' ')
          .toLowerCase()
          .includes(query))
    )
      return
    count++
    const row = element('button', '')
    row.className = 'result'
    const status = element('strong', t[item.status])
    status.className = item.status
    row.append(
      element('code', '#' + (i + 1)),
      element('span', nameOf(item)),
      status,
      element('span', item.confirmedAt ? '✓' : '')
    )
    row.onclick = () => show(item)
    list.append(row)
    if (item.id === active?.id) {
      visible = true
      row.setAttribute('aria-current', 'true')
      list.append(detail(item))
    }
  })
  if (!visible && active) {
    active = undefined
    highlight()
  }
  if (!count) list.append(element('p', results.length ? t.noMatch : t.empty))
  $('summary').textContent = t.results + '   ' + count + ' / ' + results.length
}
search.oninput = renderList
function render() {
  if (!state || !cad || !current) return
  results = state.results.filter(r => r.drawingId === current)
  const seenKey = key + ':seen:' + current
  if (results.length > Number(acuiPreferences.get(seenKey) ?? 0)) expand(true)
  acuiPreferences.set(seenKey, String(results.length))
  active = results.find(item => item.id === active?.id)
  highlight()
  toggle.textContent = t.results + ' · ' + results.length
  renderList()
}
function switchDrawing(id: string) {
  cad?.save()
  acuiPreferences.set(key, id)
  const url = new URL(location.href)
  url.searchParams.delete('drawingId')
  url.searchParams.delete('version')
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

$('heading').textContent = t.title + ' · ' + t.readOnly
drawing.setAttribute('aria-label', t.open)
const chat = button('chat', () =>
  parent.postMessage({ type: 'cad.navigate', target: 'chat' }, location.origin)
)
$('heading').before(chat)
async function link(drawingId: string, version: number) {
  const { id } = await (await request('link', { drawingId, version })).json()
  switchDrawing(id)
}
const workspace = button('workspace', async () => {
  const { drawings }: { drawings: AcApWorkspaceDrawing[] } = await (
    await request('workspace')
  ).json()
  panel(t.workspace)
  if (!drawings.length) drawer.append(element('p', t.noMatch))
  for (const d of drawings) {
    const b = element('button', d.name + ' · V' + d.version)
    b.onclick = () => link(d.drawingId, d.version).catch(fail)
    drawer.append(b)
  }
})
drawing.before(workspace)
if (params.get('design') === '1') {
  drawing.after(
    button('design', () => {
      const file = state?.drawings.find(d => d.id === current)
      if (!file || (!file.workspaceDrawingId && !file.attachmentId))
        return message(t.register)
      parent.postMessage(
        {
          type: 'cad.navigate',
          target: 'design',
          drawingId: file.workspaceDrawingId,
          attachmentId: file.attachmentId,
          version: file.version
        },
        location.origin
      )
    })
  )
}
const json = document.createElement('input')
json.type = 'file'
json.accept = '.json'
json.hidden = true
const importResults = button('importResults', () => json.click())
json.onchange = async () => {
  const file = json.files?.[0]
  json.value = ''
  if (!file || !cad || !current) return
  importResults.disabled = true
  try {
    if (file.size > 8 * 1024 * 1024) throw Error('results')
    const items = acuiReviewItems(JSON.parse(await file.text()))
    const { ref } = await (
      await request('quote', await cad.scope(current, true))
    ).json()
    await request('results', { ref, items })
    resetFilters()
    expand(true)
    message(t.results + ' · ' + items.length)
  } catch {
    message(t.invalidResults)
  } finally {
    importResults.disabled = false
  }
}
const overlap = button('overlap', async () => {
  if (!cad || !current) return
  overlap.disabled = true
  try {
    const { ref } = await (
      await request('quote', await cad.scope(current))
    ).json()
    const { checked, total, omitted } = await (
      await request('overlap', { ref })
    ).json()
    resetFilters()
    expand(true)
    message(
      t.checked +
        ' ' +
        checked +
        ' · ' +
        t.overlap +
        ' ' +
        total +
        ' · ' +
        t.omitted +
        ' ' +
        omitted
    )
  } finally {
    overlap.disabled = false
  }
})
overlap.title = t.rule
renderList()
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
      inspect()
      drawer.hidden = true
    },
    'M5 5l14 14M19 5 5 19'
  ),
  button('quote', quote),
  json,
  importResults,
  overlap,
  toggle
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
      const linked = params.get('drawingId')
      if (linked) {
        params.delete('drawingId')
        try {
          await link(linked, Number(params.get('version')))
          return
        } catch (e) {
          if (denied) return
          fail(e)
        }
      }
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
      state = next
      render()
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
