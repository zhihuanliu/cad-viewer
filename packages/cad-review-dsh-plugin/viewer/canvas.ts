import '../../cad-simple-viewer/src/i18n/index.js'

import { AcApI18n } from '@mlightcad/cad-simple-viewer'
import { type AcDbEntity, AcGeBox2d, AcGePoint2d } from '@mlightcad/data-model'

import { acapGeometryInfo } from '@local/cad-workbench-core/drawing'
import { acapOpenEtReviewCanvas } from '@local/cad-workbench-core/editor/canvas'
import { acapSelectedObjectIds } from '@local/cad-workbench-core/editor/context'
import type { acuiReviewMessages } from '../src/messages.js'
import {
  type AcApBox,
  acapBox,
  type AcApEvidence,
  type AcApResult,
  type AcApScope
} from '../src/model.js'
import { acuiAssembly } from '../src/review-ui/AcUiAssembly.js'
import { acuiPreferences } from './preferences.js'

type Point = { x: number; y: number }
type Mode = 'select' | 'pan' | 'region'
function box(a: Point, b: Point): AcApBox {
  return [
    Math.min(a.x, b.x),
    Math.min(a.y, b.y),
    Math.max(a.x, b.x),
    Math.max(a.y, b.y)
  ]
}
function info(e: AcDbEntity) {
  try {
    return acapGeometryInfo(e)
  } catch {
    return { id: e.objectId, type: e.type, layer: e.layer, bounds: undefined }
  }
}
/** A single read-only document per iframe. All overlays are transient. */
export async function acuiOpen(
  name: string,
  bytes: ArrayBuffer,
  key: string,
  lang: keyof typeof acuiReviewMessages,
  change: () => void,
  inspect: (id?: string, marker?: AcApResult) => void
) {
  const cad = document.querySelector<HTMLElement>('#cad')!
  const marks = document.querySelector<HTMLCanvasElement>('#marks')!
  const ctx = marks.getContext('2d')!
  AcApI18n.setCurrentLocale(lang)
  const manager = await acapOpenEtReviewCanvas(cad, name, bytes)
  const view = manager.curView
  const db = manager.curDocument.database
  const selection = view.selectionSet
  const layers = [...db.tables.layerTable.newIterator()]
  const world = (x: number, y: number) => view.screenToWorld({ x, y })
  const viewport = () => box(world(0, 0), world(view.width, view.height))
  function zoom([x, y, X, Y]: AcApBox, margin = 1) {
    const p = Math.max(X - x, Y - y, 1) * 0.03
    view.zoomTo(
      new AcGeBox2d(
        new AcGePoint2d(x === X ? x - p : x, y === Y ? y - p : y),
        new AcGePoint2d(x === X ? X + p : X, y === Y ? Y + p : Y)
      ),
      margin
    )
  }
  function scale(factor: number, at = world(view.width / 2, view.height / 2)) {
    const [x, y, X, Y] = viewport()
    zoom([
      at.x + (x - at.x) * factor,
      at.y + (y - at.y) * factor,
      at.x + (X - at.x) * factor,
      at.y + (Y - at.y) * factor
    ])
  }
  let mode: Mode = 'select'
  let region: AcApBox | undefined
  let results: AcApResult[] = []
  let highlights: ReturnType<typeof acuiAssembly>
  let emphasized: AcApEvidence[] = []
  let attemptIndex = 0
  let markers = true
  let hits: { item: AcApResult; x: number; y: number; width: number }[] = []
  let focus: AcApBox | undefined
  const badges = new Map<AcApResult, { point?: number[]; text: string }>()
  let frame = 0
  const ids = () => [...selection.ids] as string[]
  function redraw() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        const w = marks.clientWidth,
          h = marks.clientHeight
        if (!w || !h) return
        const ratio = window.devicePixelRatio || 1
        if (marks.width !== Math.round(w * ratio))
          marks.width = Math.round(w * ratio)
        if (marks.height !== Math.round(h * ratio))
          marks.height = Math.round(h * ratio)
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
        ctx.clearRect(0, 0, w, h)
        function rect(
          [x, y, X, Y]: AcApBox,
          color: string,
          item?: AcApResult,
          dash = false
        ) {
          const a = view.worldToScreen({ x, y: Y }),
            b = view.worldToScreen({ x: X, y })
          const pad = item ? 4 : 0
          ctx.setLineDash(dash ? [6, 4] : [])
          ctx.strokeStyle = color
          ctx.lineWidth = 2
          ctx.strokeRect(
            a.x - pad,
            a.y - pad,
            b.x - a.x + 2 * pad,
            b.y - a.y + 2 * pad
          )
          if (item) {
            const marker = badges.get(item)!
            const origin = marker.point
              ? view.worldToScreen({ x: marker.point[0], y: marker.point[1] })
              : a
            ctx.font = 'bold 12px system-ui'
            const width = Math.max(
              23,
              Math.ceil(ctx.measureText(marker.text).width) + 10
            )
            const left = origin.x - (marker.point ? width / 2 : pad)
            const top = origin.y - (marker.point ? 10 : 22)
            hits.push({ item, x: left, y: top, width })
            ctx.fillStyle = color
            ctx.fillRect(left, top, width, 19)
            ctx.fillStyle = '#101a2a'
            ctx.fillText(marker.text, left + 5, top + 14)
          }
        }
        hits = []
        if (markers)
          results.forEach(r =>
            rect(
              r.bounds,
              {
                consistent: '#46d6a6',
                difference: '#ff7777',
                unknown: '#ffcd68'
              }[r.status],
              r,
              r.status === 'difference'
            )
          )
        if (focus) rect(focus, '#fff')
        // Draw the selected finding separately from the editor selection. Reviewing
        // a finding must never change the scope of a subsequent chat quotation.
        for (const item of emphasized) {
          ctx.setLineDash([])
          ctx.strokeStyle = '#60e5ff'
          ctx.lineWidth = 3
          ctx.beginPath()
          if (item.start && item.end) {
            const a = view.worldToScreen(item.start)
            const b = view.worldToScreen(item.end)
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
          } else if (item.center && item.radius) {
            const c = view.worldToScreen(item.center)
            const p = view.worldToScreen({
              x: item.center.x + item.radius,
              y: item.center.y
            })
            ctx.arc(c.x, c.y, Math.abs(p.x - c.x), 0, 2 * Math.PI)
          }
          ctx.stroke()
        }
        const attempt = highlights?.attempts[attemptIndex]
        if (attempt) {
          const lines = (
            segments: typeof attempt.matched,
            color: string,
            dash = false
          ) => {
            ctx.setLineDash(dash ? [7, 4] : [])
            ctx.strokeStyle = color
            ctx.lineWidth = 3
            for (const { start, end } of segments) {
              const a = view.worldToScreen({ x: start[0], y: start[1] })
              const b = view.worldToScreen({ x: end[0], y: end[1] })
              ctx.beginPath()
              ctx.moveTo(a.x, a.y)
              ctx.lineTo(b.x, b.y)
              ctx.stroke()
            }
          }
          lines(attempt.matched, '#46d6a6')
          lines(attempt.missing, '#ffcd68', true)
          for (const d of attempt.dimensions) {
            lines(d.lines, '#ff7777')
            lines(d.target, '#ffcd68', true)
          }
        }
        if (region) rect(region, '#5edbff', undefined, true)
        document.querySelector('#scale')!.textContent = (
          (viewport()[2] - viewport()[0]) /
          view.width
        ).toPrecision(3)
      })
  }
  const save = () => {
    if (view.width && view.height)
      acuiPreferences.set(
        key,
        JSON.stringify({ view: viewport(), ids: ids(), region })
      )
  }
  let timer: number
  const dirty = () => {
    redraw()
    clearTimeout(timer)
    timer = window.setTimeout(save, 250)
  }
  window.addEventListener('pagehide', save)
  view.events.viewChanged.addEventListener(dirty)
  const resize = new ResizeObserver(redraw)
  resize.observe(cad)
  let restored
  try {
    restored = JSON.parse(acuiPreferences.get(key) ?? 'null')
  } catch {
    // Ignore interrupted or obsolete view state.
  }
  if (restored) {
    if (acapBox(restored.view)) zoom(restored.view)
    if (
      acapBox(restored.region) &&
      restored.region[0] < restored.region[2] &&
      restored.region[1] < restored.region[3]
    )
      region = restored.region
    else if (Array.isArray(restored.ids))
      selection.add(
        restored.ids.filter(
          (id: unknown) =>
            typeof id === 'string' &&
            db.tables.blockTable.modelSpace.getIdAt(id)
        )
      )
  }
  let drag:
    | { x: number; y: number; start: Point; initial: AcApBox; pointer: number }
    | undefined
  const mouse = (e: MouseEvent) => {
    const r = marks.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  marks.onpointerdown = e => {
    if (e.button !== 0 && e.button !== 1) return
    const p = mouse(e)
    marks.setPointerCapture(e.pointerId)
    drag = {
      ...p,
      start: world(p.x, p.y),
      initial: viewport(),
      pointer: e.pointerId
    }
    e.preventDefault()
  }
  marks.onpointermove = e => {
    const p = mouse(e),
      point = world(p.x, p.y)
    document.querySelector('#pos')!.textContent =
      point.x.toFixed(2) + ' , ' + point.y.toFixed(2)
    if (!drag || drag.pointer !== e.pointerId) return
    const dx = p.x - drag.x,
      dy = p.y - drag.y
    if (mode === 'pan' || e.buttons === 4) {
      const [x, y, X, Y] = drag.initial,
        u = (dx * (X - x)) / view.width,
        v = (dy * (Y - y)) / view.height
      zoom([x - u, y + v, X - u, Y + v])
    } else if (Math.hypot(dx, dy) > 3) {
      region = box(drag.start, point)
      redraw()
    }
  }
  marks.onpointercancel = () => {
    drag = undefined
    region = undefined
    dirty()
    change()
  }
  marks.onpointerup = e => {
    if (!drag || drag.pointer !== e.pointerId) return
    const start = drag
    drag = undefined
    if (mode === 'pan' || e.button === 1) return
    const p = mouse(e),
      point = world(p.x, p.y)
    const windowed = Math.hypot(p.x - start.x, p.y - start.y) > 3
    focus = undefined
    region = undefined
    if (!(e.shiftKey || e.ctrlKey || e.metaKey) || mode === 'region')
      selection.clear()
    if (windowed) {
      const bounds = box(start.start, point)
      if (mode === 'region') region = bounds
      else
        view.selectByBox(
          new AcGeBox2d().expandByPoint(start.start).expandByPoint(point)
        )
      inspect()
    } else {
      const hit = hits
        .slice()
        .reverse()
        .find(
          ({ x, y, width }) =>
            p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + 19
        )
      const id = hit ? hit.item.objectId : view.pick(point, 6, true)[0]?.id
      const marker =
        hit?.item ??
        (markers
          ? results
              .slice()
              .reverse()
              .find(item => {
                const [x, y, X, Y] = item.bounds
                return (
                  !item.objectId &&
                  !item.objectIds &&
                  x <= point.x &&
                  X >= point.x &&
                  y <= point.y &&
                  Y >= point.y
                )
              })
          : undefined)
      if (id) selection.add([id])
      inspect(id, marker)
    }
    dirty()
    change()
  }
  marks.onwheel = e => {
    e.preventDefault()
    const p = mouse(e)
    scale(e.deltaY > 0 ? 1.2 : 1 / 1.2, world(p.x, p.y))
  }
  marks.ondblclick = () => view.zoomToFitDrawing()
  redraw()
  return {
    dispose() {
      window.removeEventListener('pagehide', save)
      view.events.viewChanged.removeEventListener(dirty)
      resize.disconnect()
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      return manager.destroy()
    },
    ids,
    layers,
    scale,
    save,
    get region() {
      return region
    },
    setMode(m: Mode) {
      mode = m
      marks.style.cursor = m === 'pan' ? 'grab' : 'crosshair'
    },
    fit: () => view.zoomToFitDrawing(),
    clear() {
      selection.clear()
      region = focus = undefined
      dirty()
      change()
    },
    show(items: AcApResult[], active?: AcApResult, index = 0, visible = true) {
      results = items
      badges.clear()
      items.forEach((item, i) => {
        const part =
          item.type === 'assembly' ? acuiAssembly(item.data) : undefined
        badges.set(item, {
          point: part?.balloon,
          text: part?.id.slice(0, 12) ?? String(i + 1)
        })
      })
      markers = visible
      emphasized = []
      for (const id of active?.objectIds ??
        (active?.objectId ? [active.objectId] : [])) {
        const entity = db.openEntityForRead(id)
        if (entity) emphasized.push(info(entity))
      }
      highlights =
        active?.type === 'assembly' ? acuiAssembly(active.data) : undefined
      attemptIndex = index
      if (!active) focus = undefined
      else focus = highlights?.attempts[index]?.bounds ?? active.bounds
      redraw()
    },
    locate(bounds: AcApBox) {
      focus = bounds
      zoom(bounds, 1.55)
      dirty()
    },
    layer(layer: (typeof layers)[number], on: boolean) {
      layer.isOff = !on
      view.updateLayer(layer, { isOff: !on })
      this.clear()
    },
    detail(id: string) {
      const e = db.openEntityForRead(id)
      return e && info(e)
    },
    async scope(
      drawingId: string,
      whole = false
    ): Promise<AcApScope & { unbounded: number }> {
      if (view.activeLayoutBtrId !== view.modelSpaceBtrId) throw Error('layout')
      const selected = whole ? [] : ids(),
        bounds = whole ? undefined : region
      const kind = bounds ? 'region' : selected.length ? 'objects' : 'whole'
      const entities: AcApScope['entities'] = []
      let unbounded = 0,
        count = 0
      let size = 0
      const encoder = new TextEncoder()
      if (
        kind === 'objects' &&
        acapSelectedObjectIds(
          selected,
          db.tables.blockTable,
          view.modelSpaceBtrId!
        ).length !== selected.length
      )
        throw Error('scope')
      const source =
        kind === 'objects'
          ? selected.map(id => db.openEntityForRead(id))
          : db.tables.blockTable.modelSpace.newIterator()
      for (const e of source) {
        if (!e) throw Error('object')
        if (++count % 2500 === 0) await new Promise(requestAnimationFrame)
        const item = info(e),
          b = item.bounds
        if (!acapBox(b)) unbounded++
        if (
          bounds &&
          (!acapBox(b) ||
            b[0] < bounds[0] ||
            b[1] < bounds[1] ||
            b[2] > bounds[2] ||
            b[3] > bounds[3])
        )
          continue
        entities.push(item)
        // Stop before building hundreds of MiB of polyline detail in memory.
        if (entities.length % 256 === 0) {
          size +=
            encoder.encode(JSON.stringify(entities.slice(-256))).length - 1
          if (size > 32 * 1024 * 1024) throw Error('limit')
        }
        if (entities.length > 100000) throw Error('limit')
      }
      return {
        drawingId,
        kind,
        bounds,
        units: db.insunits,
        entities,
        unbounded
      }
    }
  }
}
