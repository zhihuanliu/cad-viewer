<script setup lang="ts">
/** 文档栏只负责业务操作；绘图、选择和命令提示由原生编辑器处理。 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { acapValidDrawingName } from '../host/drawing-name.ts'
import DrawingSwitcher from './DrawingSwitcher.vue'
import HistoryDrawer from './HistoryDrawer.vue'
import { acuiManualText as t, acuiWorkspaceText as w } from './locale.ts'
import { type ManualEditor } from './manual.ts'

const { editor, quoting } = defineProps<{
  editor: ManualEditor
  quoting: boolean
}>()
const emit = defineEmits<{ toggleQuote: [] }>()
const s = editor.state
const { locale } = useI18n()
const root = ref<HTMLElement>()
const field = ref<{ focus(): void; select(): void }>()
const width = ref(innerWidth)
const full = ref(false)
const dialog = ref<'' | 'copy'>('')
const drawer = ref<'' | 'history' | 'operations'>('')
const input = ref('')
const error = ref('')
const checking = ref(false)
const editing = computed(() => s.editing)
const hasHistory = computed(() => s.operations.length > 0)
const showActions = computed(() => editing.value || hasHistory.value)
const confirmDiscard = ref(false)
const blocked = computed(() => editor.blocked || s.busy || !!s.command)
const canSave = computed(() => s.dirty && !editor.conflict && !blocked.value)
const showLatest = computed(
  () => editor.behind || (!s.version && s.latestVersion > 0)
)
const nextVersion = computed(() => 'V' + (s.version + 1))
const extension = '.dxf'
const copyName = (value: string) =>
  value.trim().replace(/\.dxf$/i, '') + extension
const version = (value: number) => 'V' + value
function shortcut(event: KeyboardEvent) {
  // Activating a whole-drawing history step can move focus back to the canvas.
  if (
    drawer.value === 'operations' &&
    event.key === 'Escape' &&
    !event.isComposing
  ) {
    event.preventDefault()
    event.stopPropagation()
    drawer.value = ''
    return
  }
  if (
    s.reviewing ||
    !s.draft ||
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.isComposing
  )
    return
  // The native command handler only sees shortcuts focused inside the canvas.
  const key = event.key.toLowerCase()
  if (key === 'z' || key === 'y') {
    const target = event.target
    if (
      !hasHistory.value ||
      (s.editing && drawer.value !== 'operations') ||
      drawer.value === 'history' ||
      dialog.value ||
      confirmDiscard.value ||
      (target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input,textarea,select')))
    )
      return
    event.preventDefault()
    event.stopPropagation()
    if (!blocked.value && !event.repeat) {
      const redo = key === 'y' || event.shiftKey
      void editor.jump(s.position + (redo ? 1 : -1))
    }
    return
  }
  if (key !== 's') return
  event.preventDefault()
  event.stopPropagation()
  if (blocked.value || dialog.value || drawer.value || event.repeat) return
  if (event.shiftKey) open('copy')
  else save()
}
function save(finish = false) {
  if (canSave.value) void editor.run(() => editor.save(undefined, finish))
}
async function panel(name: string) {
  if (document.fullscreenElement) await document.exitFullscreen()
  window.parent.postMessage(
    {
      type: 'cad.panel',
      name,
      ...(name === 'ai' ? await editor.share('whole') : {})
    },
    location.origin
  )
}
const resize = new ResizeObserver(entries => {
  const rect = entries[0].contentRect
  if (width.value !== rect.width) width.value = rect.width
})
function resized() {
  full.value = !!document.fullscreenElement
}
onMounted(() => {
  window.addEventListener('keydown', shortcut, true)
  resize.observe(root.value!)
  document.addEventListener('fullscreenchange', resized)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut, true)
  s.confirmExit?.('cancel')
  s.confirmRecovery?.(undefined)
  resize.disconnect()
  document.removeEventListener('fullscreenchange', resized)
})
watch(editing, ok =>
  window.parent.postMessage({ type: 'cad.edit-mode', ok }, location.origin)
)
watch(
  () => s.title,
  () => {
    drawer.value = ''
    dialog.value = ''
  }
)
function open(kind: 'copy') {
  s.status = ''
  error.value = ''
  const now = new Date()
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, '')
    .replace('T', '-')
  input.value =
    s.title
      .split(/[\\/]/)
      .pop()!
      .replace(/\.(dwg|dxf)$/i, '') +
    '-' +
    stamp
  dialog.value = kind
}
function focus() {
  nextTick(() => {
    field.value?.focus()
    field.value?.select()
  })
}
watch([input, dialog], ([text, kind], _, cleanup) => {
  error.value = ''
  checking.value = false
  if (!kind) return
  const name = text.trim()
  if (!acapValidDrawingName(name) || name.length > 240) {
    error.value = w('invalid')
    return
  }
  checking.value = true
  let live = true
  const timer = setTimeout(async () => {
    try {
      const free = await editor.available(copyName(name))
      if (live && !free) error.value = w('exists')
    } catch (reason) {
      // 预检只用于提早提示；提交时宿主仍以 COPYFILE_EXCL 独占创建。
      if (live) console.warn('[et-dsh] filename preflight unavailable', reason)
    } finally {
      if (live) checking.value = false
    }
  }, 200)
  cleanup(() => {
    live = false
    clearTimeout(timer)
  })
})
async function submit() {
  if (checking.value || blocked.value || error.value || !dialog.value) return
  await editor.run(async () => {
    await editor.save(copyName(input.value))
    dialog.value = ''
  })
}
function discard() {
  confirmDiscard.value = false
  void editor.run(() => editor.discard())
}
function copyOnConflict() {
  s.confirmExit?.('cancel')
  open('copy')
}
function restore(version: number) {
  drawer.value = ''
  void editor.run(() => editor.restore(version))
}
function history() {
  editor.run(async () => {
    await editor.history()
    drawer.value = 'history'
  })
}
function fullscreen() {
  editor.run(async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  })
}
function extra(key: string) {
  if (key === 'save') save()
  if (key === 'save-finish') save(true)
  if (key === 'discard') confirmDiscard.value = true
  if (key === 'operations') drawer.value = 'operations'
  if (key === 'copy') open(key)
  if (key === 'ai')
    void panel('ai').catch(
      err =>
        (s.status =
          err instanceof Error && err.message === t('snapshotLimit')
            ? err.message
            : s.backupFailed
              ? t('backupFailed')
              : t('stale'))
    )
  if (key === 'history') history()
}
</script>
<template>
  <section
    ref="root"
    v-show="(s.title || s.openingName) && !s.reviewing"
    :inert="!!s.openingName"
    class="manual-toolbar"
    :lang="locale"
    :dir="locale === 'ar' ? 'rtl' : 'ltr'"
  >
    <div v-if="s.openingName" class="et-doc-row">
      <strong>{{ s.openingName }}</strong>
    </div>
    <div v-else class="et-doc-row">
      <template v-if="s.locked || s.sending">
        <strong>{{ t('working') }}</strong>
        <el-button v-if="s.own" @click="panel('stop')">{{
          t('stop')
        }}</el-button>
      </template>
      <DrawingSwitcher v-if="!editing || s.locked" :title="s.title" />
      <strong v-else :title="s.title">{{ s.title }}</strong>
      <span
        v-if="editor.readOnlyQuote && !editing"
        class="et-state"
        data-quote-readonly
        :title="t('quoteReadOnlyHint')"
        >{{ t('quoteReadOnly') }}</span
      >
      <el-button
        v-if="!showActions || width >= 900"
        data-action="history"
        text
        :disabled="blocked"
        @click="history"
        >{{ w('history') }}</el-button
      >
      <template v-if="showActions">
        <el-button
          v-if="width >= 768"
          data-action="operations"
          text
          :disabled="blocked"
          @click="drawer = 'operations'"
          >{{ t('operations') }}</el-button
        >
        <el-button
          v-if="editing || s.dirty"
          data-action="save"
          :disabled="!canSave"
          :title="canSave ? t('save') + ' · ' + nextVersion : t('save')"
          :aria-label="t('save')"
          @click="save()"
          ><svg
            v-if="width < 480"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.35"
          >
            <path d="M2 2h9l3 3v9H2zM5 2v4h6V2M5 14V9h6v5" /></svg
          ><template v-else>{{ t('save') }}</template></el-button
        >
      </template>
      <el-dropdown
        v-if="showActions || (!s.locked && !s.sending)"
        trigger="click"
        :disabled="blocked"
        @command="extra"
      >
        <button class="et-icon" data-action="more" :aria-label="w('more')">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 4h8L6 9z" fill="currentColor" />
          </svg>
        </button>
        <template #dropdown
          ><el-dropdown-menu>
            <el-dropdown-item
              v-if="showActions"
              command="save"
              :disabled="!canSave"
              >{{ t('save') + ' · Ctrl+S' }}</el-dropdown-item
            >
            <el-dropdown-item
              v-if="editing"
              data-action="save-finish"
              command="save-finish"
              :disabled="!canSave"
              >{{ t('saveFinish') }}</el-dropdown-item
            >
            <el-dropdown-item
              v-if="showActions"
              command="copy"
              data-action="copy"
              >{{ t('copy') + ' · Ctrl+Shift+S' }}</el-dropdown-item
            >
            <el-dropdown-item v-if="showActions" command="operations">{{
              t('operations')
            }}</el-dropdown-item
            ><el-dropdown-item v-if="showActions" command="history">{{
              w('history')
            }}</el-dropdown-item>
            <el-dropdown-item
              command="ai"
              data-action="share"
              :disabled="editor.behind"
              >{{ t('modifyWhole') }}</el-dropdown-item
            >
            <el-dropdown-item
              v-if="s.dirty"
              divided
              command="discard"
              data-action="discard"
              >{{ t('discard') }}</el-dropdown-item
            >
          </el-dropdown-menu></template
        ></el-dropdown
      >
      <el-button
        v-if="editing"
        type="primary"
        data-action="finish"
        :disabled="blocked"
        @click="editor.run(() => editor.finish())"
        >{{ t('finish') }}</el-button
      >
      <el-button
        v-else
        type="primary"
        data-action="edit"
        :disabled="blocked || (editor.conflict && s.dirty)"
        :loading="s.busy"
        @click="editor.run(() => editor.enter())"
        >{{
          showLatest || (editor.readOnlyQuote && !s.draft)
            ? t('editLatest')
            : t('edit')
        }}</el-button
      >
      <el-button
        data-action="quote"
        :type="quoting ? 'primary' : 'default'"
        :aria-pressed="quoting"
        :disabled="(editor.quoteBlocked || s.busy) && !quoting"
        :title="t('quoteHint')"
        @click="emit('toggleQuote')"
        >{{ t('quote') }}</el-button
      >
      <button
        class="et-icon"
        data-action="full"
        :title="full ? w('normal') : w('full')"
        :aria-label="full ? w('normal') : w('full')"
        @click="fullscreen"
      >
        <svg
          viewBox="0 0 16 16"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path
            :d="
              full
                ? 'M1 5h4V1m6 0v4h4M1 11h4v4m6 0v-4h4'
                : 'M6 2H2v4m8-4h4v4M2 10v4h4m4 0h4v-4'
            "
          />
        </svg>
      </button>
    </div>
    <div
      v-if="!s.openingName && (s.version || showLatest)"
      class="et-version-row"
      aria-live="polite"
    >
      <bdi v-if="s.version" class="et-version">{{ version(s.version) }}</bdi>
      <span v-else>{{ w('source') }}</span>
      <span v-if="showLatest" data-latest-version
        >{{ t('latest') }} <bdi>{{ version(s.latestVersion) }}</bdi></span
      >
      <span
        v-if="s.draft"
        class="et-state"
        :class="{ dirty: s.dirty }"
        data-save-state
        :data-position="s.position"
        >{{ s.dirty ? w('dirty') : w('saved') }}</span
      >
      <span v-if="hasHistory" class="et-step-position"
        >{{ t('operations') }}
        <bdi>{{ s.position + ' / ' + s.operations.length }}</bdi></span
      >
      <span v-if="s.dirty && !editor.conflict" class="et-save-target"
        >{{ t('save') + ' → ' }}<bdi>{{ nextVersion }}</bdi></span
      >
    </div>
    <div
      v-if="editor.conflict && s.dirty && !dialog"
      role="status"
      class="et-feedback"
    >
      {{
        t('conflict') +
        ' (' +
        t('latest') +
        ' ' +
        version(s.latestVersion) +
        ')'
      }}
      <el-button
        data-action="conflict-copy"
        size="small"
        :disabled="blocked"
        @click="open('copy')"
        >{{ t('copy') }}</el-button
      >
    </div>
    <div
      v-if="
        !dialog &&
        (s.status ||
          s.backupFailed ||
          s.pendingReceipt ||
          (s.offline && s.dirty))
      "
      role="status"
      class="et-feedback"
    >
      {{
        s.pendingReceipt
          ? t('uncertain')
          : s.backupFailed
            ? t('backupFailed')
            : s.status
      }}
      <template
        v-if="
          s.draft &&
          (s.backupFailed || s.pendingReceipt || (s.offline && s.dirty))
        "
      >
        <el-button
          v-if="s.backupFailed"
          :disabled="s.busy || !!s.command"
          @click="editor.run(() => editor.retryBackup())"
          >{{ t('retry') }}</el-button
        >
        <el-button
          v-if="s.pendingReceipt"
          :disabled="s.busy || s.confirming"
          @click="editor.refreshLock()"
          >{{ t('checkReceipt') }}</el-button
        >
        <el-button
          :disabled="s.busy || !!s.command"
          @click="editor.download()"
          >{{ t('download') }}</el-button
        >
      </template>
    </div>
    <el-dialog
      :model-value="!!s.confirmRecovery"
      :title="t('recover')"
      append-to-body
      align-center
      class="et-recover"
      width="min(440px,calc(100vw - 24px))"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
    >
      {{ t('recoverPrompt') }}
      <p v-if="s.recoveryVersion">
        {{ s.title + ' · ' + version(s.recoveryVersion) }}
        <span v-if="s.latestVersion > s.recoveryVersion" data-recovery-conflict>
          {{
            t('latest') + ' ' + version(s.latestVersion) + ' · ' + t('conflict')
          }}
        </span>
      </p>
      <template #footer>
        <el-button
          v-if="s.latestVersion > s.recoveryVersion"
          @click="s.confirmRecovery?.(undefined)"
          >{{ w('cancel') }}</el-button
        >
        <el-button @click="s.confirmRecovery?.(false)">{{
          t('discard')
        }}</el-button>
        <el-button type="primary" @click="s.confirmRecovery?.(true)">{{
          t('recover')
        }}</el-button>
      </template>
    </el-dialog>
    <el-dialog
      v-model="confirmDiscard"
      :title="t('discard')"
      class="et-discard"
      append-to-body
      align-center
      width="min(440px, calc(100vw - 24px))"
    >
      {{ t('discardPrompt') }}
      <template #footer>
        <el-button @click="confirmDiscard = false">{{ w('cancel') }}</el-button>
        <el-button type="danger" @click="discard">{{ t('discard') }}</el-button>
      </template>
    </el-dialog>
    <el-dialog
      :model-value="!!s.confirmExit"
      :title="t('exit')"
      append-to-body
      align-center
      class="et-confirm"
      width="min(460px, calc(100vw - 24px))"
      :close-on-click-modal="false"
      @close="s.confirmExit?.('cancel')"
    >
      {{ editor.conflict ? t('conflict') : t('savePrompt') }}
      <p>
        {{ s.title + ' · ' + version(s.version) }}
        <span v-if="!editor.conflict">{{ ' → ' + nextVersion }}</span>
      </p>
      <template #footer>
        <el-button data-action="cancel" @click="s.confirmExit?.('cancel')">{{
          w('cancel')
        }}</el-button>
        <el-button data-action="keep" @click="s.confirmExit?.('keep')">{{
          t('keepDraft')
        }}</el-button>
        <el-button
          data-action="discard"
          :disabled="editor.blocked"
          @click="s.confirmExit?.('discard')"
          >{{ t('discard') }}</el-button
        >
        <el-button
          v-if="editor.conflict"
          type="primary"
          :disabled="editor.blocked"
          @click="copyOnConflict"
          >{{ t('copy') }}</el-button
        >
        <el-button
          v-else
          type="primary"
          :disabled="editor.blocked"
          @click="s.confirmExit?.('save')"
          >{{ t('save') }}</el-button
        >
      </template>
    </el-dialog>
    <el-dialog
      :model-value="!!dialog"
      :title="t('copy')"
      class="et-doc-dialog"
      width="min(440px, calc(100vw - 24px))"
      align-center
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="!s.busy"
      :show-close="!s.busy"
      @opened="focus"
      @close="dialog = ''"
    >
      <form @submit.prevent="submit">
        <template v-if="dialog"
          ><label>{{ t('name') }}</label>
          <el-input
            ref="field"
            v-model="input"
            :disabled="s.busy"
            :aria-label="t('name')"
            ><template v-if="dialog === 'copy'" #append>{{
              extension
            }}</template></el-input
          >
          <template v-if="dialog === 'copy'"
            ><p>{{ w('place') + ' · ' + w('work') + ' / drawings' }}</p>
            <p>
              {{ w('source') + ' · ' + s.title + ' ' + version(s.version) }}
            </p>
            <small>{{ w('copyInfo') }}</small></template
          ></template
        >
        <p v-if="error || s.status" role="alert" class="et-feedback">
          {{ error || s.status }}
        </p>
      </form>
      <template #footer
        ><el-button :disabled="s.busy" @click="dialog = ''">{{
          w('cancel')
        }}</el-button
        ><el-button
          data-action="submit"
          type="primary"
          :loading="s.busy"
          :disabled="!!error || checking"
          @click="submit"
          >{{ w('saveOpen') }}</el-button
        ></template
      >
    </el-dialog>
    <HistoryDrawer
      :editor="editor"
      :mode="drawer"
      @close="drawer = ''"
      @restore="restore"
    />
  </section>
</template>
<style>
.manual-toolbar {
  container-type: inline-size;
  flex: none;
  --et-edge: var(--dsw-alias-border-l2, var(--el-border-color-light));
  background: var(--dsw-alias-bg-base, var(--el-bg-color));
  color: var(--dsw-alias-label-primary, var(--el-text-color-primary));
  font:
    13px/1.45 system-ui,
    sans-serif;
  --el-color-primary: var(--dsw-alias-accent-primary, #3068cd);
}
.et-doc-row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  height: 44px;
  border-bottom: 1px solid var(--et-edge);
}

.et-file-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  text-align: start;
  color: inherit;
  background: none;
  border: 0;
  cursor: pointer;
  padding: 0;
}
.et-file-switch:hover {
  color: var(--el-color-primary);
}
.et-doc-row strong {
  font-size: 14px;
  font-weight: 600;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.manual-toolbar .el-button {
  /* Container breakpoints change button padding and font size together. */
  transition-property: color, background-color, border-color;
  margin: 0;
  min-width: 0;
  border-radius: 6px;
  font-size: 13px;
  padding: 0 12px;
  max-width: 38%;
}
.manual-toolbar .el-button span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.et-version-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 12px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--et-edge);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary, var(--el-text-color-secondary));
}
.et-version-row .et-version {
  color: var(--dsw-alias-label-primary, var(--el-text-color-primary));
  font-weight: 600;
}
.et-version-row [data-latest-version],
.et-save-target {
  color: var(--el-color-primary);
}
.et-save-target {
  margin-inline-start: auto;
}
.et-state,
.et-doc-dialog small {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, var(--el-text-color-secondary));
}
.et-state:before {
  content: '';
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  margin-inline-end: 5px;
}
[data-quote-readonly] {
  white-space: nowrap;
  color: var(--el-color-primary);
}
.et-state.dirty {
  color: #cf7813;
}
.et-icon {
  display: inline-grid;
  place-items: center;
  min-width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: 18px system-ui;
}
.et-icon:disabled {
  opacity: 0.4;
  cursor: default;
}
.et-icon:hover {
  background: var(--el-fill-color);
}
.et-icon:focus-visible {
  outline: 2px solid var(--el-color-primary);
}
.et-doc-dialog.el-dialog {
  border-radius: 10px;
  max-height: calc(100dvh - 24px);
  overflow: auto;
  overflow-wrap: anywhere;
}
.et-doc-dialog label {
  display: block;
  margin-bottom: 8px;
}
.et-feedback {
  color: var(--el-color-danger);
  font-size: 12px;
  padding: 4px 12px;
}
@container (max-width:767px) {
  .et-doc-row {
    gap: 4px;
    padding: 0 6px;
  }
  .manual-toolbar .el-button {
    height: 28px;
    padding: 0 8px;
    font-size: 12px;
  }
}
@container (max-width:479px) {
  .et-doc-row .el-button {
    max-width: 34%;
  }

  .et-version-row {
    gap: 2px 8px;
    padding-inline: 6px;
  }
}
</style>
