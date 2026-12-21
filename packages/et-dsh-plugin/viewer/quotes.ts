import type { AcApDocManager } from '@mlightcad/cad-simple-viewer'
import { AcGeBox2d, AcGePoint2d } from '@mlightcad/data-model'
import { ref, watch } from 'vue'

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
  overlay.hidden = true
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
  function fail(id: string, conflict = false, reason?: unknown) {
    const item = pending.get(id)
    if (!item) return
    clearTimeout(item.timeout)
    item.error =
      reason instanceof Error &&
      [
        t('sourceChanged'),
        t('snapshotLimit'),
        t('forbidden'),
        t('stale')
      ].includes(reason.message)
        ? reason.message
        : t(conflict ? 'quoteConflict' : 'failed')
    refresh()
  }
  const ctx = overlay.getContext('2d')!
  let marks: AcApQuote[] = [],
    flash: AcApQuote | undefined,
    timer = 0,
    animation = 0
  let anchorWcs: Point | undefined,
    start: Point | undefined,
    end: Point | undefined,
    pointer = -1
  let capturedCanvas: HTMLCanvasElement | undefined
  let queue = Promise.resolve()
  let generation = 0
  let listRevision = 0
  let owner = manager.curDocument
  let preparing: typeof owner | undefined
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
      (!editor.state.busy || preparing === manager.curDocument) &&
      !editor.state.command
    )
  }
  function reset() {
    anchorWcs = start = end = undefined
    if (capturedCanvas?.hasPointerCapture(pointer))
      capturedCanvas.releasePointerCapture(pointer)
    capturedCanvas = undefined
    pointer = -1
    draw()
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
  let observedView = manager.curView
  observedView.events.viewChanged.addEventListener(draw)
  manager.events.documentActivated.addEventListener(() => {
    if (observedView !== manager.curView) {
      observedView.events.viewChanged.removeEventListener(draw)
      observedView = manager.curView
      observedView.events.viewChanged.addEventListener(draw)
    }
    changed()
    draw()
  })
  watch([() => editor.quoteKey(), ready, () => t('quoteHint')], draw)
  window.addEventListener('scroll', draw, true)
  function toggle() {
    changed()
    if (mode.value) return exit()
    if (!ready()) {
      editor.state.status = t('stale')
      return
    }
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
      const now = performance.now()
      if (now >= fadeEnd) fading = []
      if (now >= flashEnd) flash = undefined
      const visible =
        mode.value ||
        marks.length ||
        flash ||
        hovered ||
        pending.size ||
        fading.length
      if (!visible && overlay.hidden) return
      overlay.hidden = !visible
      ctx.clearRect(0, 0, overlay.width, overlay.height)
      if (!visible) return
      if (fading.length || (flash && now >= flashEnd - 300)) draw()
      const v = manager.curView
      const r = v.canvas.getBoundingClientRect()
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
      if (anchorWcs && end) {
        ctx.setLineDash([6, 4])
        paint({ bboxWcs: box(anchorWcs, end) }, '', '#16865e')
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
  function box(anchor: Point, b: Point) {
    const a = manager.curView.worldToScreen(anchor)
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
        preparing = manager.curDocument
        try {
          await editor.prepareQuote(previousKey => {
            // Recording this snapshot changes its ID without changing geometry.
            if (owner === preparing && key === previousKey)
              key = editor.quoteKey()
          })
        } catch {
          // An older displayed version can still be quoted as a read-only snapshot.
        } finally {
          preparing = undefined
        }
        changed()
        if (epoch !== generation || !ready()) return fail(id)
        const { taskId, fingerprint, drawingId, version, readOnly } =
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
          readOnly,
          dirty: editor.state.dirty,
          fingerprint,
          sourceHash,
          drawingId,
          version,
          units: manager.curDocument.database.insunits
        })
      })
      .catch(error => fail(id, false, error))
  }
  function gesture(e: PointerEvent) {
    const view = manager.curView
    if (!mode.value || !e.isPrimary) return
    if (e.type === 'pointerdown') {
      if (
        !view.isMouseSelectionGesture(e) ||
        e.target !== view.canvas ||
        !ready()
      )
        return
      pointer = e.pointerId
      capturedCanvas = view.canvas
      capturedCanvas.setPointerCapture(pointer)
    }
    if (e.pointerId !== pointer) return
    e.stopImmediatePropagation()
    e.preventDefault()
    const pt = view.viewportToCanvas({ x: e.clientX, y: e.clientY })
    if (e.type === 'pointerdown') {
      start = pt
      anchorWcs = view.screenToWorld(pt)
      return
    }
    if (e.type === 'pointercancel' || !start || !anchorWcs) {
      reset()
      return
    }
    if (end || Math.hypot(pt.x - start.x, pt.y - start.y) > 5) end = pt
    if (e.type !== 'pointerup') {
      draw()
      return
    }
    const a = anchorWcs,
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
  for (const name of [
    'mousedown',
    'mouseup',
    'click',
    'auxclick',
    'contextmenu',
    'dblclick'
  ] as const)
    window.addEventListener(
      name,
      e => {
        if (
          mode.value &&
          manager.curView.isMouseSelectionGesture(e) &&
          e.target === manager.curView.canvas
        ) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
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
  // The host focuses the composer when accepting a previous quote, then
  // immediately restores this frame. Preserve a captured drag across that hop.
  window.addEventListener('blur', () => {
    const anchor = start
    if (!anchor) return
    queueMicrotask(() => {
      if (start === anchor && !document.hasFocus()) reset()
    })
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reset()
  })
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
    timer = window.setTimeout(draw, 2701)
    draw()
    return true
  }
  return {
    toggle,
    invalidate: draw,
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
    async update(quotes: AcApQuote[], sent: boolean) {
      changed()
      const revision = ++listRevision
      const epoch = generation
      const attachmentId = source()
      let list = quotes.filter(
        q => attachmentId && q.source?.attachmentId === attachmentId
      )
      const first = list[0]
      if (first) {
        list = list.filter(
          q => q.taskId === first.taskId && q.fingerprint === first.fingerprint
        )
        if (
          !editor.hasQuoteSnapshot(first) &&
          !(await editor.matchesQuote(first).catch(() => false))
        )
          list = []
        changed()
        if (
          revision !== listRevision ||
          epoch !== generation ||
          attachmentId !== source()
        )
          return
      }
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
