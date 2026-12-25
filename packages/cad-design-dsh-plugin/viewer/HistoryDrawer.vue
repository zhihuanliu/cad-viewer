<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  acuiManualText as text,
  acuiWorkspaceText as workspace
} from './locale.ts'
import type { ManualEditor } from './manual.ts'

const props = defineProps<{
  editor: ManualEditor
  mode: '' | 'operations' | 'history'
}>()
const emit = defineEmits<{ close: []; restore: [version: number] }>()
const state = props.editor.state
const { locale, t } = useI18n()
const operations = computed(() => props.mode === 'operations')
const title = computed(() =>
  operations.value ? text('operations') : workspace('history')
)
const list = ref<HTMLElement>()
const jumping = ref(false)
const blocked = computed(
  () => props.editor.blocked || state.busy || !!state.command || jumping.value
)
const clock = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
)
const timestamp = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      dateStyle: 'medium',
      timeStyle: 'medium'
    })
)
const steps = computed(() => [null, ...state.operations])

function revealCurrent() {
  list.value
    ?.querySelector('[aria-current="step"]')
    ?.scrollIntoView({ block: 'nearest' })
}

async function jump(index: number) {
  if (blocked.value || index === state.position) return
  jumping.value = true
  try {
    await props.editor.jump(index)
    revealCurrent()
  } finally {
    jumping.value = false
  }
}

// Older records store generated descriptions in Chinese. Localize defaults while retaining custom notes.
function description(item: (typeof state.history)[number]) {
  if (
    item.restoredFrom &&
    item.summary === '从 V' + item.restoredFrom + ' 恢复'
  )
    return workspace('restore') + ' · V' + item.restoredFrom
  if (
    item.summary &&
    item.summary !== '手工修改' &&
    item.summary !== '初始底稿(V1 登记)'
  )
    return item.summary
  return item.origin === 'manual' ? '' : workspace(item.origin)
}
</script>

<template>
  <el-drawer
    :model-value="!!mode"
    :title="title"
    size="min(396px, 100vw)"
    append-to-body
    destroy-on-close
    class="et-doc-drawer"
    :direction="locale === 'ar' ? 'ltr' : 'rtl'"
    @close="emit('close')"
    @opened="revealCurrent"
  >
    <template #header="{ titleId }">
      <div class="et-history-heading" :dir="locale === 'ar' ? 'rtl' : 'ltr'">
        <h2 :id="titleId">{{ title }}</h2>
        <div :title="state.title">
          <bdi>{{ state.title }}</bdi>
        </div>
      </div>
    </template>
    <div ref="list" :dir="locale === 'ar' ? 'rtl' : 'ltr'" :lang="locale">
      <div v-if="operations" class="et-history-actions">
        <el-button
          text
          data-action="history-undo"
          :disabled="blocked || state.position === 0"
          @click="jump(state.position - 1)"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="m7 3-5 5 5 5M3 8h9a5 5 0 0 1 5 5v3" />
          </svg>
          {{ t('main.ribbon.command.undo') }}
        </el-button>
        <el-button
          text
          data-action="history-redo"
          :disabled="blocked || state.position === state.operations.length"
          @click="jump(state.position + 1)"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="m13 3 5 5-5 5M17 8H8a5 5 0 0 0-5 5v3" />
          </svg>
          {{ t('main.ribbon.command.redo') }}
        </el-button>
      </div>
      <ol v-if="operations" class="et-operations">
        <li
          v-for="(op, index) in steps"
          :key="index"
          :class="{ future: index > state.position }"
        >
          <button
            type="button"
            :aria-current="index === state.position ? 'step' : undefined"
            :disabled="blocked || index === state.position"
            @click="jump(index)"
          >
            <span class="et-step-title">{{
              op?.label ||
              (op ? workspace(op.ai ? 'ai' : 'manual') : text('initial'))
            }}</span>
            <span v-if="index === state.position" class="et-history-tag">{{
              text('current')
            }}</span>
            <span v-else-if="index > state.position" class="et-step-status">{{
              text('undone')
            }}</span>
            <span v-if="op" class="et-step-meta">
              <span
                v-if="op.label !== workspace(op.ai ? 'ai' : 'manual')"
                :class="{ agent: op.ai }"
                >{{ workspace(op.ai ? 'ai' : 'manual') }}</span
              >
              <time :datetime="new Date(op.time).toISOString()">{{
                clock.format(op.time)
              }}</time>
            </span>
          </button>
        </li>
      </ol>
      <template v-else>
        <p class="et-restore-hint">
          {{ text('restoreHint') }}
        </p>
        <article
          v-for="item in state.history"
          :key="item.version"
          class="et-history-version"
        >
          <div class="et-version-info">
            <div class="et-version-heading">
              <bdi>{{ 'V' + item.version }}</bdi
              ><span
                v-if="item.version === state.latestVersion"
                class="et-history-tag"
                >{{ text('latest') }}</span
              >
              <span
                v-else-if="item.version === state.version"
                class="et-history-tag"
                >{{ text('current') }}</span
              >
            </div>
            <div v-if="description(item)" class="et-version-note">
              {{ description(item) }}
            </div>
            <time :datetime="item.adoptedAt">{{
              timestamp.format(new Date(item.adoptedAt))
            }}</time>
            <bdi v-if="item.fileName !== state.title" class="et-version-file">{{
              item.fileName
            }}</bdi>
          </div>
          <el-popconfirm
            v-if="item.version !== state.latestVersion"
            :title="text('restoreConfirm') + ' V' + item.version + '?'"
            :confirm-button-text="text('restore')"
            :cancel-button-text="workspace('cancel')"
            @confirm="emit('restore', item.version)"
          >
            <template #reference
              ><el-button
                data-action="restore"
                size="small"
                :disabled="blocked || props.editor.conflict"
                >{{ text('restore') }}</el-button
              ></template
            >
          </el-popconfirm>
        </article>
      </template>
    </div>
  </el-drawer>
</template>

<style>
.et-doc-drawer.el-drawer {
  --accent: color-mix(
    in srgb,
    var(--dsw-alias-accent-primary, var(--el-color-primary)) 74%,
    var(--el-text-color-primary)
  );
  --line: var(--dsw-alias-border-l2, var(--el-border-color-lighter));
  --muted: var(--dsw-alias-label-secondary, var(--el-text-color-regular));
  --tint: color-mix(in srgb, var(--accent) 9%, transparent);
  color: var(--dsw-alias-label-primary, var(--el-text-color-primary));
  background: var(--dsw-alias-bg-base, var(--el-bg-color));
  font:
    13px/1.5 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
.et-doc-drawer .el-drawer__header {
  margin: 0;
  padding: 18px 20px 16px;
  border-bottom: 1px solid var(--line);
  color: inherit;
}
.et-doc-drawer .el-drawer__body {
  padding: 0 20px 20px;
}
.et-history-heading {
  min-width: 0;
  flex: 1;
}
.et-history-heading h2 {
  font:
    600 16px/1.5 system-ui,
    sans-serif;
  margin: 0 0 3px;
}
.et-history-heading div {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.et-history-heading div,
.et-step-meta,
.et-step-status,
.et-history-version time,
.et-version-file,
.et-restore-hint {
  color: var(--muted);
  font-size: 12px;
}
.et-history-actions {
  display: flex;
  align-items: center;
  padding: 6px 0;
  border-bottom: 1px solid var(--line);
}
.et-history-actions svg {
  width: 16px;
  height: 16px;
  margin-inline-end: 6px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.et-operations {
  margin: 8px -8px;
  padding: 0;
  list-style: none;
}
.et-operations li {
  position: relative;
  padding-block: 2px;
}
.et-operations li:not(:last-child)::before {
  content: '';
  position: absolute;
  inset-inline-start: 15px;
  top: 24px;
  bottom: -24px;
  border-inline-start: 1px solid var(--el-border-color);
}
.et-operations button {
  position: relative;
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 3px 10px;
  background: transparent;
  border: 0;
  border-radius: 6px;
  padding: 10px 12px;
  padding-inline-start: 32px;
  text-align: start;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.et-operations button::before {
  content: '';
  position: absolute;
  inset-inline-start: 12px;
  top: 17px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--el-text-color-placeholder);
}
.et-operations button:enabled:hover {
  background: var(--el-fill-color-light);
}
.et-operations button:focus-visible {
  outline: 2px solid var(--accent);
}
.et-operations button:disabled {
  cursor: default;
}
.et-operations [aria-current] {
  background: var(--tint);
}
.et-operations [aria-current]::before {
  background: var(--accent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 14%, transparent);
}
.et-step-title {
  font-weight: 550;
  overflow-wrap: anywhere;
  grid-column: 1;
}
.et-step-meta {
  grid-column: 1/-1;
  display: flex;
  align-items: center;
  gap: 12px;
}
.et-step-meta .agent {
  color: var(--accent);
  font-weight: 550;
}
.et-operations .future {
  color: var(--muted);
}
.et-operations .future button::before {
  background: var(--el-bg-color);
  box-shadow: inset 0 0 0 1px var(--el-text-color-placeholder);
}
.et-history-tag {
  color: var(--accent);
  font-size: 12px;
  font-weight: 550;
}
.et-history-version {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 0;
}
.et-history-version + .et-history-version {
  border-top: 1px solid var(--line);
}
.et-version-info {
  min-width: 0;
  overflow-wrap: anywhere;
}
.et-version-heading {
  margin-bottom: 3px;
  display: flex;
  align-items: center;
  gap: 9px;
  font-weight: 600;
  font-size: 14px;
}
.et-version-heading .et-history-tag {
  background: var(--tint);
  padding: 1px 7px;
  border-radius: 4px;
}
.et-version-note {
  margin: 4px 0 2px;
  white-space: pre-wrap;
}
.et-version-file {
  display: block;
}
.et-history-version .el-button {
  margin-inline-start: auto;
  flex: none;
}
.et-restore-hint {
  padding: 10px 12px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
  margin: 14px 0 0;
}
</style>
