<script setup lang="ts">
import { AcGeBox2d, AcGePoint2d } from '@mlightcad/data-model'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch
} from 'vue'

import type {
  AcApDrawingReview,
  AcApReviewResult as Finding
} from '../host/review.js'
import { acuiReviewText as t } from './locale.ts'
import type { ManualEditor } from './manual.ts'

const props = defineProps<{
  editor: ManualEditor
  source?: string
  partial: boolean
  sessionId: string
}>()
const { editor } = props
const manager = editor.manager
type Snapshot = Awaited<ReturnType<ManualEditor['conversationSnapshot']>>
const active = ref(false),
  marks = ref(true),
  busy = ref(false),
  query = ref(''),
  filter = ref('all'),
  selected = ref('')
const notice = ref<'added' | 'error'>()
const snapshot = shallowRef<Snapshot>()
const review = shallowRef<AcApDrawingReview>()
const history = new WeakMap<Snapshot['doc'], Snapshot>()
const file = ref<HTMLInputElement>()
const available = computed(
  () =>
    !!props.source &&
    !props.partial &&
    !editor.state.dirty &&
    !editor.state.reviewing
)
const ready = computed(
  () =>
    available.value &&
    !editor.state.busy &&
    !editor.quoteBlocked &&
    !editor.blocked &&
    !busy.value
)
const statuses = ['all', 'difference', 'unknown', 'consistent'] as const
const labels = computed(() => ({
  all: t('all'),
  difference: t('difference'),
  consistent: t('consistent'),
  unknown: t('unknown')
}))
const results = computed(() => review.value?.results ?? [])
const rows = computed(() =>
  results.value
    .map((item, i) => ({ item, n: i + 1 }))
    .filter(({ item }) => {
      const term = query.value.trim().toLocaleLowerCase()
      return (
        (filter.value === 'all' || filter.value === item.conclusion) &&
        (!term ||
          [
            title(item),
            item.type,
            item.description,
            item.basis,
            item.actual,
            item.expected,
            ...item.objectIds
          ]
            .join(' ')
            .toLocaleLowerCase()
            .includes(term))
      )
    })
)
function title(item: Finding) {
  return item.source === 'geometry'
    ? t('overlap') + ' · ' + item.name + ' × ' + item.objectIds.length
    : item.name
}
function current(s: Snapshot) {
  return (
    available.value &&
    s.doc === manager.curDocument &&
    s.key === editor.quoteKey()
  )
}
function reset() {
  const s = history.get(manager.curDocument)
  snapshot.value = s && current(s) ? s : undefined
  review.value = undefined
  selected.value = query.value = ''
  filter.value = 'all'
  notice.value = undefined
}
watch([() => props.source, available, () => editor.quoteKey()], reset)
async function start() {
  if (!ready.value) return
  busy.value = true
  notice.value = undefined
  try {
    const s = await editor.conversationSnapshot(true)
    if (!current(s)) return
    history.set(s.doc, s)
    reset()
  } catch {
    notice.value = 'error'
  } finally {
    busy.value = false
  }
}
watch([snapshot, active], ([s, visible], _, cleanup) => {
  if (!s || !visible) return
  let timer: number | undefined,
    known = '',
    focus = review.value?.focus?.revision
  const abort = new AbortController()
  cleanup(() => {
    abort.abort()
    clearTimeout(timer)
  })
  async function poll() {
    if (!s || abort.signal.aborted || !current(s)) return
    try {
      if (document.hidden) return
      const url =
        '../tasks/' +
        s.taskId +
        '?' +
        new URLSearchParams({ session: props.sessionId, poll: '1', known })
      const response = await fetch(url, {
        signal: abort.signal,
        cache: 'no-store'
      })
      if (!response.ok) {
        if (
          [403, 404].includes(response.status) &&
          !abort.signal.aborted &&
          current(s)
        ) {
          history.delete(s.doc)
          reset()
          notice.value = 'error'
          return
        }
        throw Error()
      }
      const data = await response.json()
      if (abort.signal.aborted || !current(s) || data.unchanged) return
      const task = data.task
      if (
        !task.readOnly ||
        task.snapshotHash !== s.fingerprint ||
        task.drawingId !== s.drawingId ||
        task.baselineVersion !== s.version ||
        !task.review
      )
        throw Error()
      known = data.revision
      const next: AcApDrawingReview = task.review
      review.value = next
      if (next.focus && next.focus.revision !== focus) {
        focus = next.focus.revision
        const item = next.results.find(r => r.id === next.focus!.resultId)
        if (item) {
          filter.value = 'all'
          query.value = ''
          marks.value = true
          locate(item)
        }
      }
    } catch {
      if (!abort.signal.aborted) notice.value = 'error'
    } finally {
      if (!abort.signal.aborted) timer = window.setTimeout(poll, 2500)
    }
  }
  void poll()
})
function send(data: object) {
  window.parent.postMessage(data, location.origin)
}
function open() {
  const drawing = file.value?.files?.[0]
  if (drawing) send({ type: 'cad.import', file: drawing })
  if (file.value) file.value.value = ''
}
function quote(item?: Finding) {
  const s = snapshot.value
  if (!s || !current(s)) return
  notice.value = undefined
  send({
    type: 'cad.review-quote',
    attachmentId: props.source,
    taskId: s.taskId,
    fingerprint: s.fingerprint,
    resultId: item?.id,
    summary:
      'V' +
      s.version +
      ' · ' +
      (item ? title(item) + ' · ' + t('ask') : t('skill'))
  })
}
function receive(e: MessageEvent) {
  if (
    e.origin === location.origin &&
    e.source === window.parent &&
    e.data?.type === 'cad.review-added'
  )
    notice.value = e.data.ok ? 'added' : 'error'
}
function locate(item: Finding) {
  if (!snapshot.value || !current(snapshot.value)) return
  selected.value = item.id
  const x = item.boxes.flatMap(b => [b[0], b[2]]),
    y = item.boxes.flatMap(b => [b[1], b[3]])
  const left = Math.min(...x),
    right = Math.max(...x),
    bottom = Math.min(...y),
    top = Math.max(...y)
  const margin = (Math.max(right - left, top - bottom) || 1) * 0.12
  manager.curView.zoomTo(
    new AcGeBox2d(
      new AcGePoint2d(left - margin, bottom - margin),
      new AcGePoint2d(right + margin, top + margin)
    ),
    1.35
  )
  void nextTick(() =>
    document
      .getElementById('et-item-' + item.id)
      ?.scrollIntoView({ block: 'nearest' })
  )
}
function step(delta: number) {
  const list = rows.value
  const index = list.findIndex(r => r.item.id === selected.value)
  if (list.length)
    locate(
      list[
        index < 0
          ? delta > 0
            ? 0
            : list.length - 1
          : (index + delta + list.length) % list.length
      ].item
    )
}
const frame = ref(0)
let pending = 0
function redraw() {
  if (!pending && active.value && marks.value)
    pending = requestAnimationFrame(() => {
      pending = 0
      frame.value++
    })
}
let view = manager.curView
const resize = new ResizeObserver(redraw)
function bind() {
  view.events.viewChanged.removeEventListener(redraw)
  resize.disconnect()
  view = manager.curView
  view.events.viewChanged.addEventListener(redraw)
  resize.observe(view.canvas)
  reset()
  redraw()
}
onMounted(() => {
  bind()
  manager.events.documentActivated.addEventListener(bind)
  window.addEventListener('message', receive)
})
onBeforeUnmount(() => {
  cancelAnimationFrame(pending)
  resize.disconnect()
  view.events.viewChanged.removeEventListener(redraw)
  manager.events.documentActivated.removeEventListener(bind)
  window.removeEventListener('message', receive)
})
const overlay = computed(() => {
  if (!active.value || !marks.value || !rows.value.length) return
  void frame.value
  const r = view.canvas.getBoundingClientRect()
  const style = {
    left: r.left + 'px',
    top: r.top + 'px',
    width: r.width + 'px',
    height: r.height + 'px'
  }
  const pins = rows.value.map(row => {
    // Only the selected item needs all of its outlines while panning.
    const locations =
      row.item.id === selected.value ? row.item.boxes : [row.item.boxes[0]]
    const boxes = locations.map(([a, b, c, d]) => {
      const p = [
        [a, b],
        [c, b],
        [c, d],
        [a, d]
      ].map(([x, y]) => view.worldToScreen({ x, y }))
      const xs = p.map(v => v.x),
        ys = p.map(v => v.y)
      const left = Math.min(...xs),
        top = Math.min(...ys)
      return {
        left: left - 4 + 'px',
        top: top - 4 + 'px',
        width: Math.max(...xs) - left + 8 + 'px',
        height: Math.max(...ys) - top + 8 + 'px'
      }
    })
    return { ...row, boxes }
  })
  return { style, pins }
})
</script>
<template>
  <header class="et-review-bar">
    <input ref="file" type="file" hidden accept=".dwg,.dxf" @change="open" />
    <button :disabled="busy || editor.state.busy" @click="file?.click()">
      {{ t('open') }}
    </button>
    <button :aria-pressed="!active" @click="active = false">
      {{ t('design') }}
    </button>
    <button :aria-pressed="active" @click="active = true">
      {{ t('review') }}
    </button>
    <template v-if="active">
      <button class="start" :disabled="!ready" @click="start">
        {{ busy ? t('running') : t('start') }}
      </button>
      <template v-if="review">
        <span v-for="s in statuses.slice(1)" :key="s" :class="s"
          >{{ labels[s] }}
          {{ results.filter(r => r.conclusion === s).length }}</span
        >
        <label
          ><input v-model="marks" type="checkbox" />{{ t('markers') }}</label
        >
      </template>
    </template>
  </header>
  <aside v-if="active" class="et-findings">
    <p v-if="!available">{{ t('blocked') }}</p>
    <p v-else-if="!snapshot">{{ t('idle') }}</p>
    <p v-if="notice" role="status">
      {{ notice === 'added' ? t('added') : t('error') }}
    </p>
    <template v-if="review && snapshot">
      <div>
        {{ 'V' + snapshot.version + ' · ' + t('checked') }}
        <b>{{ review.checked + ' / ' + review.total }}</b>
      </div>
      <p v-if="review.omitted">{{ t('omitted') }} {{ review.omitted }}</p>
      <button @click="quote()">{{ t('skill') }}</button>
      <p v-if="!results.length && !review.omitted">{{ t('empty') }}</p>
      <template v-if="results.length">
        <input
          v-model="query"
          type="search"
          :placeholder="t('search')"
          :aria-label="t('search')"
        />
        <nav>
          <select v-model="filter" :aria-label="t('review')">
            <option v-for="s in statuses" :key="s" :value="s">
              {{ labels[s] }}
            </option>
          </select>
          <span>{{ rows.length }}</span>
          <button
            :disabled="!rows.length"
            :aria-label="t('previous')"
            @click="step(-1)"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M3 10L8 5l5 5"
                stroke="currentColor"
                stroke-width="2"
                fill="none"
              />
            </svg>
          </button>
          <button
            :disabled="!rows.length"
            :aria-label="t('next')"
            @click="step(1)"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M3 6l5 5 5-5"
                stroke="currentColor"
                stroke-width="2"
                fill="none"
              />
            </svg>
          </button>
        </nav>
        <section>
          <article
            v-for="{ item, n } in rows"
            :id="'et-item-' + item.id"
            :key="item.id"
            :class="item.conclusion"
          >
            <button :aria-expanded="selected === item.id" @click="locate(item)">
              {{ n + ' · ' + title(item)
              }}<small
                >{{ labels[item.conclusion] + ' · ' }}
                {{
                  item.source === 'geometry' ? t('overlap') : item.type
                }}</small
              >
            </button>
            <div v-if="selected === item.id">
              <p>
                {{ item.source === 'geometry' ? t('layer') + ' · ' : ''
                }}{{ item.description }}
              </p>
              <p v-if="item.actual">{{ t('actual') + ' · ' + item.actual }}</p>
              <p v-if="item.expected">
                {{ t('expected') + ' · ' + item.expected }}
              </p>
              <b>{{ t('basis') }}</b>
              <p>{{ item.basis }}</p>
              <p>{{ item.objectIds.join(' · ') }}</p>
              <button @click="quote(item)">{{ t('ask') }}</button>
            </div>
          </article>
        </section>
      </template>
    </template>
  </aside>
  <div v-if="overlay" class="et-pins" :style="overlay.style">
    <div
      v-for="{ item, n, boxes } in overlay.pins"
      :key="item.id"
      :class="item.conclusion"
    >
      <template v-if="item.id === selected"
        ><i v-for="(box, i) in boxes" :key="i" :style="box"
      /></template>
      <button
        :style="{ left: boxes[0].left, top: boxes[0].top }"
        :title="title(item)"
        :aria-pressed="item.id === selected"
        @click="locate(item)"
      >
        {{ n }}
      </button>
    </div>
  </div>
</template>
<style scoped>
:global(#app:has(.et-review-bar)) {
  --rail: clamp(215px, 30vw, 310px);
}
:global(#app:has(.et-review-bar) .ml-cad-viewer-container) {
  top: 42px;
}
:global(#app:has(.et-findings) .ml-cad-viewer-container) {
  left: var(--rail);
}
.et-review-bar,
.et-findings {
  position: fixed;
  left: 0;
  z-index: 50;
  background: var(--ml-ui-bg, #18212f);
  color: var(--ml-ui-text, #dfeaf5);
  font: 13px/1.5 system-ui;
  display: flex;
  gap: 7px;
  box-sizing: border-box;
  padding: 6px 10px;
}
.et-review-bar {
  top: 0;
  right: 0;
  height: 42px;
  align-items: center;
  white-space: nowrap;
  overflow: auto;
  border-bottom: 1px solid #8793a444;
}
.et-findings {
  top: 42px;
  bottom: 0;
  width: var(--rail);
  flex-direction: column;
  overflow: auto;
  border-right: 1px solid #8793a444;
  overflow-wrap: anywhere;
}
button,
select,
input[type='search'] {
  border: 1px solid #8793a459;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  padding: 5px 8px;
  font: inherit;
  cursor: pointer;
}
select option {
  color: #1e293b;
  background: white;
}
button:hover,
button[aria-pressed='true'],
button[aria-expanded='true'] {
  background: #508ff335;
}
button.start {
  background: #2465ce;
  color: white;
  border: none;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
nav {
  display: flex;
  gap: 6px;
  align-items: center;
}
nav select {
  flex: 1;
  min-width: 0;
}
section {
  overflow: auto;
  min-height: 100px;
}
article {
  margin-bottom: 6px;
  border-inline-start: 3px solid var(--ink);
}
article > button {
  width: 100%;
  text-align: start;
}
article > div {
  padding: 8px;
}
p {
  margin: 5px 0;
}
small {
  display: block;
  color: var(--ink);
}
.difference {
  --ink: #ef6262;
}
.unknown {
  --ink: #ed992e;
}
.consistent {
  --ink: #29b684;
}
span {
  color: var(--ink);
}
.et-pins {
  position: fixed;
  overflow: hidden;
  pointer-events: none;
  z-index: 15;
}
.et-pins button,
.et-pins i {
  position: absolute;
  border: 2px solid var(--ink);
  box-sizing: border-box;
}
.et-pins button {
  background: #142133;
  color: white;
  min-width: 25px;
  height: 25px;
  padding: 1px 4px;
  pointer-events: auto;
  border-radius: 20px;
  transform: translate(-25%, -25%);
  font: 600 12px system-ui;
}
.et-pins button[aria-pressed='true'] {
  background: var(--ink);
  color: #101823;
  z-index: 2;
}
.et-pins i {
  background: color-mix(in srgb, var(--ink) 15%, transparent);
}
</style>
