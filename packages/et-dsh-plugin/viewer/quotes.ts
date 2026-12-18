import type { AcApDocManager } from '@mlightcad/cad-simple-viewer'
import { AcGeBox2d, AcGePoint2d } from '@mlightcad/data-model'
import { ref } from 'vue'

import { acapBox, type AcApQuote } from '../host/quotes.ts'
import { selectedObjectIds } from './context.ts'
import { acuiManualText as t } from './locale.ts'
import type { ManualEditor } from './manual.ts'
import { referenceBounds } from './task.ts'

type Point = { x: number; y: number }
type Pick = PickGeometry & { quoteId: string }
type PickGeometry = {
  pointWcs?: number[]
  bboxWcs?: number[]
  hit?: AcApQuote['hit']
}
/** Shared pressed state of the document bar and canvas. */
export const acuiQuoting = ref(false)

/** Owns the transient overlay and captures only primary CAD gestures. */
export function acuiInstallQuotes(
  manager: AcApDocManager,
  editor: ManualEditor,
  source: () => string | undefined,
  reply: (message: unknown) => void,
  sync: () => void
) {
  const overlay = document.createElement('canvas')
  overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:15'
  overlay.dataset.quoteOverlay = ''
  const actions = document.createElement('div')
  actions.className = 'et-quote-actions'
  actions.setAttribute('role', 'status')
  document.body.append(overlay, actions)
  const pending = new Map<
    string,
    { pick: Pick; number: number; error?: string; timeout?: number }
  >()
  let hoverId: string | undefined, hovered: AcApQuote | undefined
  let fading: AcApQuote[] = [],
    fadeEnd = 0,
    flashEnd = 0
  function refresh() {
    lastPaint = ''
    actions.replaceChildren()
    for (const { pick, number, error } of pending.values()) {
      if (!error) continue
      const row = document.createElement('div')
      row.textContent = number + ' · ' + error
      for (const retry of [true, false]) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = t(retry ? 'quoteRetry' : 'quoteRemove')
        button.onclick = () => {
          if (retry) enqueue(pick)
          else {
            pending.delete(pick.quoteId)
            refresh()
          }
        }
        row.append(button)
      }
      actions.append(row)
    }
    draw()
  }
  function fail(id: string, conflict = false) {
    const item = pending.get(id)
    if (!item) return
    clearTimeout(item.timeout)
    item.error = t(conflict ? 'quoteConflict' : 'failed')
    refresh()
  }
  const ctx = overlay.getContext('2d')!
  let marks: AcApQuote[] = [],
    flash: AcApQuote | undefined,
    timer = 0,
    animation = 0
  let start: Point | undefined,
    end: Point | undefined,
    pointer = -1
  let queue = Promise.resolve()
  let generation = 0
  let lastPaint = ''
  let owner = manager.curDocument
  let key = editor.quoteKey()
  const mode = acuiQuoting
  function ready() {
    const view = manager.curView
    return (
      !!source() &&
      !!view.activeLayoutBtrId &&
      view.activeLayoutBtrId === view.modelSpaceBtrId &&
      !manager.commandManager.activeCommand &&
      !editor.blocked &&
      !editor.state.busy &&
      !editor.state.command
    )
  }
  function reset() {
    start = end = undefined
    if (pointer >= 0 && manager.curView.canvas.hasPointerCapture(pointer))
      manager.curView.canvas.releasePointerCapture(pointer)
    pointer = -1
  }
  function exit() {
    reset()
    mode.value = false
    sync()
  }
  function changed() {
    if (owner !== manager.curDocument || key !== editor.quoteKey()) {
      generation++
      owner = manager.curDocument
      key = editor.quoteKey()
      for (const item of pending.values()) clearTimeout(item.timeout)
      pending.clear()
      actions.replaceChildren()
      fading = []
      hoverId = hovered = undefined
      marks = []
      flash = undefined
      exit()
    }
  }
  manager.events.documentActivated.addEventListener(changed)
  async function toggle() {
    changed()
    if (mode.value) return exit()
    if (!ready()) {
      editor.state.status = t('stale')
      return
    }
    const doc = manager.curDocument
    try {
      await editor.prepareQuote()
    } catch {
      // Preview-only sessions can still send a read-only reference.
    }
    changed()
    if (doc !== manager.curDocument || !ready()) return
    mode.value = true
    sync()
    window.focus()
    draw()
  }
  function draw() {
    if (animation) return
    const tick = () => {
      animation = 0
      changed()
      if (mode.value && !ready()) exit()
      const v = manager.curView,
        r = v.canvas.getBoundingClientRect()
      const a = v.worldToScreen({ x: 0, y: 0 }),
        b = v.worldToScreen({ x: 1, y: 0 })
      const now = performance.now()
      if (now >= fadeEnd) fading = []
      const fadingOut = fading.length > 0 || (!!flash && now > flashEnd - 300)
      const visible =
        mode.value ||
        marks.length ||
        flash ||
        hovered ||
        pending.size ||
        fading.length
      const signature = [
        hovered?.quoteId,
        fading.length,
        pending.size,
        fadingOut ? now : 0,
        r.x,
        r.y,
        r.width,
        r.height,
        a.x,
        a.y,
        b.x,
        b.y,
        mode.value,
        flash?.quoteId,
        start?.x,
        end?.x,
        end?.y,
        v.activeLayoutBtrId,
        t('quoteHint')
      ].join('|')
      if (signature === lastPaint && visible) {
        animation = requestAnimationFrame(tick)
        return
      }
      lastPaint = signature
      ctx.clearRect(0, 0, overlay.width, overlay.height)
      if (!visible) return
      animation = requestAnimationFrame(tick)
      if (v.activeLayoutBtrId !== v.modelSpaceBtrId) return
      actions.style.left = r.left + 12 + 'px'
      actions.style.bottom = innerHeight - r.bottom + 12 + 'px'
      actions.style.maxWidth = Math.max(0, r.width - 24) + 'px'
      overlay.style.left = r.left + 'px'
      overlay.style.top = r.top + 'px'
      if (overlay.width !== Math.round(r.width))
        overlay.width = Math.round(r.width)
      if (overlay.height !== Math.round(r.height))
        overlay.height = Math.round(r.height)
      ctx.lineWidth = 2
      ctx.font = 'bold 13px sans-serif'
      function paint(g: PickGeometry, n: string, color: string) {
        const b = g.bboxWcs,
          p = g.pointWcs
        const pts = b
          ? [
              [b[0], b[1]],
              [b[2], b[1]],
              [b[2], b[3]],
              [b[0], b[3]]
            ]
          : p
            ? [p]
            : []
        const corners = pts.map(([x, y]) => v.worldToScreen({ x, y }))
        if (!corners.length) return
        const { x, y } = corners[0]
        ctx.strokeStyle = color
        ctx.fillStyle = color + '30'
        ctx.beginPath()
        if (b) {
          for (const pt of corners) ctx.lineTo(pt.x, pt.y)
          ctx.closePath()
        } else ctx.arc(x, y, 8, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        if (n) {
          ctx.fillStyle = color
          ctx.fillRect(x + 7, y - 23, 28, 20)
          ctx.fillStyle = 'white'
          ctx.fillText(n, x + 11, y - 8)
        }
      }
      const active =
        hovered?.quoteId ?? (pending.size ? undefined : marks.at(-1)?.quoteId)
      function renderMark(g: Pick, n: number, color: string) {
        const strong = g.quoteId === active
        ctx.globalAlpha = strong ? 1 : hovered ? 0.32 : 0.65
        ctx.lineWidth = strong ? 2.5 : 1
        paint(g, String(n), color)
        ctx.globalAlpha = 1
        ctx.lineWidth = 2
      }
      for (const m of fading) {
        ctx.globalAlpha = Math.max(0, (fadeEnd - now) / 280)
        paint(m, String(m.number ?? ''), '#1675df')
      }
      ctx.globalAlpha = 1
      marks.forEach((m, i) => renderMark(m, m.number ?? i + 1, '#1675df'))
      if (hovered && !marks.some(m => m.quoteId === hovered?.quoteId))
        paint(hovered, '', '#1675df')
      for (const { pick, number, error } of pending.values()) {
        ctx.setLineDash(error ? [] : [6, 4])
        paint(pick, String(number), error ? '#d34b27' : '#1675df')
      }
      ctx.setLineDash([])
      if (flash) {
        ctx.globalAlpha = Math.max(0, Math.min(1, (flashEnd - now) / 300))
        const id = flash.hit?.objectId
        const box =
          id &&
          referenceBounds(
            { objectIds: [id] },
            manager.curDocument.database.tables.blockTable
          )
        if (box)
          paint(
            { bboxWcs: [box.min.x, box.min.y, box.max.x, box.max.y] },
            '',
            '#e07800'
          )
        paint(flash, '', '#ff8200')
        ctx.globalAlpha = 1
      }
      if (start && end) {
        ctx.setLineDash([6, 4])
        paint({ bboxWcs: box(start, end) }, '', '#16865e')
        ctx.setLineDash([])
      }
      if (mode.value) {
        ctx.fillStyle = '#163552'
        ctx.fillRect(12, 12, ctx.measureText(t('quoteHint')).width + 20, 30)
        ctx.fillStyle = 'white'
        ctx.fillText(t('quoteHint'), 22, 32)
      }
    }
    animation = requestAnimationFrame(tick)
  }
  function box(a: Point, b: Point) {
    return acapBox(
      [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }].map(p =>
        manager.curView.screenToWorld(p)
      )
    )
  }
  function enqueue(pick: Pick) {
    // Keep geometry on screen through export and wait for the host's draft acknowledgement.
    const id = pick.quoteId
    const number =
      pending.get(id)?.number ??
      Math.max(
        0,
        ...marks.map(m => m.number ?? 0),
        ...Array.from(pending.values(), m => m.number)
      ) + 1
    pending.set(id, { pick, number })
    refresh()
    const epoch = generation,
      attachmentId = source()
    queue = queue
      .then(async () => {
        changed()
        if (epoch !== generation || !ready()) return fail(id)
        const { taskId, fingerprint, drawingId, version } =
          await editor.conversationSnapshot()
        const sourceHash = editor.state.dirty
          ? undefined
          : await editor.quoteSources.get(manager.curDocument)
        changed()
        if (epoch !== generation || !ready() || attachmentId !== source())
          return fail(id)
        const item = pending.get(id)
        if (!item) return
        item.timeout = window.setTimeout(() => fail(id), 10000)
        reply({
          ...pick,
          type: 'cad.quote',
          number,
          attachmentId,
          taskId,
          fingerprint,
          sourceHash,
          drawingId,
          version,
          units: manager.curDocument.database.insunits
        })
      })
      .catch(() => fail(id))
  }
  function gesture(e: PointerEvent) {
    const view = manager.curView
    if (!mode.value || !e.isPrimary) return
    if (e.type === 'pointerdown') {
      if (e.button !== 0 || e.target !== view.canvas || !ready()) return
      pointer = e.pointerId
      view.canvas.setPointerCapture(pointer)
    }
    if (e.pointerId !== pointer) return
    e.stopImmediatePropagation()
    e.preventDefault()
    const pt = view.viewportToCanvas({ x: e.clientX, y: e.clientY })
    if (e.type === 'pointerdown') {
      start = pt
      return
    }
    if (e.type === 'pointercancel' || !start) {
      reset()
      return
    }
    if (end || Math.hypot(pt.x - start.x, pt.y - start.y) > 5) end = pt
    if (e.type !== 'pointerup') return
    const a = start,
      b = end
    reset()
    const quoteId = Array.from(crypto.getRandomValues(new Uint8Array(16)), b =>
      b.toString(16).padStart(2, '0')
    ).join('')
    if (b) {
      const bboxWcs = box(a, b)
      if (bboxWcs) enqueue({ quoteId, bboxWcs })
      return
    }
    const point = view.screenToWorld(pt)
    const table = manager.curDocument.database.tables.blockTable
    const ids = view.pick(point).map(item => item.id)
    const id = selectedObjectIds(ids, table, view.activeLayoutBtrId!)[0]
    const entity = id && table.getEntityById(id)
    enqueue({
      quoteId,
      pointWcs: [point.x, point.y],
      hit: entity
        ? { objectId: id, type: entity.type, layer: entity.layer }
        : undefined
    })
  }
  for (const name of [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel'
  ] as const)
    window.addEventListener(name, gesture, true)
  for (const name of ['mousedown', 'mouseup', 'click', 'dblclick'] as const)
    window.addEventListener(
      name,
      e => {
        if (mode.value && e.button === 0 && e.target === manager.curView.canvas)
          e.stopImmediatePropagation()
      },
      true
    )
  window.addEventListener(
    'keydown',
    e => {
      if (mode.value && e.key === 'Escape') {
        e.stopImmediatePropagation()
        e.preventDefault()
        exit()
      }
    },
    true
  )
  window.addEventListener('blur', reset)
  window.addEventListener(
    'lostpointercapture',
    event => {
      if (event.pointerId === pointer) reset()
    },
    true
  )
  async function locate(q: AcApQuote) {
    changed()
    const epoch = generation
    if (
      !ready() ||
      !(await editor.matchesQuote(q)) ||
      epoch !== generation ||
      !ready()
    )
      return false
    const v = manager.curView
    const table = manager.curDocument.database.tables.blockTable
    const id = q.hit?.objectId
    const b = id
      ? referenceBounds({ objectIds: [id] }, table)
      : q.bboxWcs
        ? referenceBounds(q, table)
        : undefined
    if (b)
      v.zoomTo(
        new AcGeBox2d(
          new AcGePoint2d(b.min.x, b.min.y),
          new AcGePoint2d(b.max.x, b.max.y)
        ),
        1.5
      )
    else if (q.pointWcs) {
      const [x, y] = q.pointWcs
      const c = v.screenToWorld({ x: 0, y: 0 }),
        d = v.screenToWorld({
          x: v.canvas.clientWidth,
          y: v.canvas.clientHeight
        })
      const w = Math.abs(d.x - c.x) / 2,
        h = Math.abs(d.y - c.y) / 2
      v.zoomTo(
        new AcGeBox2d(
          new AcGePoint2d(x - w, y - h),
          new AcGePoint2d(x + w, y + h)
        ),
        1
      )
    } else return false
    // A click takes over from hover, including its in-flight snapshot check.
    hovered = hoverId = undefined
    flash = q
    flashEnd = performance.now() + 3000
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      flash = undefined
    }, 3000)
    draw()
    return true
  }
  return {
    toggle,
    locate,
    fail,
    async hover(q?: AcApQuote) {
      hoverId = q?.quoteId
      hovered = undefined
      draw()
      if (!q) return
      const match = marks.find(m => m.quoteId === q.quoteId)
      if (!match && !(await editor.matchesQuote(q).catch(() => false))) return
      if (hoverId === q.quoteId) {
        hovered = match ?? q
        draw()
      }
    },
    update(list: AcApQuote[], sent: boolean) {
      changed()
      for (const m of list) {
        clearTimeout(pending.get(m.quoteId)?.timeout)
        pending.delete(m.quoteId)
      }
      const removed = marks.filter(
        m => !list.some(next => next.quoteId === m.quoteId)
      )
      if (removed.some(m => m.quoteId === hoverId))
        hovered = hoverId = undefined
      if (removed.some(m => m.quoteId === flash?.quoteId)) flash = undefined
      if (sent) {
        fading = removed
        fadeEnd = performance.now() + 280
      }
      marks = list
      refresh()
    }
  }
}
