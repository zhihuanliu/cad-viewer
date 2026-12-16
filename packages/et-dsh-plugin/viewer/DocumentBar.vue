<script setup lang="ts">
/** 文档栏只负责业务操作；绘图、选择和命令提示由原生编辑器处理。 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { acapValidDrawingName } from '../host/drawing-name.ts'
import { acuiManualText as t, acuiWorkspaceText as w } from './locale.ts'
import { type ManualEditor } from './manual.ts'

const { editor } = defineProps<{ editor: ManualEditor }>()
const s = editor.state
const { locale } = useI18n()
const root = ref<HTMLElement>()
const field = ref<{ focus(): void; select(): void }>()
const width = ref(innerWidth)
const full = ref(false)
const dialog = ref<'' | 'save' | 'copy'>('')
const shareAfterSave = ref(false)
const drawer = ref<'' | 'history'>('')
const input = ref('')
const error = ref('')
const checking = ref(false)
const editing = computed(() => Boolean(s.draft))
const blocked = computed(() => s.busy || !!s.command)
const extension = '.dxf'
const copyName = (value: string) =>
  value.trim().replace(/\.dxf$/i, '') + extension
const version = (value: number) => 'V' + value
function shortcut(event: KeyboardEvent) {
  if (
    !editing.value ||
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.key.toLowerCase() !== 's'
  )
    return
  event.preventDefault()
  event.stopPropagation()
  if (blocked.value || dialog.value || drawer.value || event.repeat) return
  if (event.shiftKey) open('copy')
  else if (s.dirty) open('save')
}
async function collaborate() {
  if (s.dirty) {
    open('save', true)
    return
  }
  if (editing.value && !(await editor.leave({ keepSelection: true }))) return
  await nextTick()
  await panel('ai')
}
async function panel(name: string) {
  if (document.fullscreenElement) await document.exitFullscreen()
  window.parent.postMessage({ type: 'cad.panel', name }, location.origin)
}
const resize = new ResizeObserver(entries => {
  const rect = entries[0].contentRect
  if (width.value !== rect.width) width.value = rect.width
  window.dispatchEvent(new Event('resize'))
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
function open(kind: 'save' | 'copy', share = false) {
  shareAfterSave.value = share
  s.status = ''
  error.value = ''
  const now = new Date()
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, '')
    .replace('T', '-')
  input.value =
    kind === 'copy'
      ? s.title
          .split(/[\\/]/)
          .pop()!
          .replace(/\.(dwg|dxf)$/i, '') +
        '-' +
        stamp
      : ''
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
  if (!kind || kind === 'save') return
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
    if (dialog.value === 'copy') await editor.save(copyName(input.value))
    else await editor.save(undefined, input.value)
    dialog.value = ''
  })
  if (shareAfterSave.value && !dialog.value && !s.dirty) await collaborate()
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
  if (key === 'copy') open(key)
  if (key === 'ai') void collaborate()
  if (key === 'history') history()
}
</script>
<template>
  <section
    ref="root"
    v-show="s.title"
    class="manual-toolbar"
    :lang="locale"
    :dir="locale === 'ar' ? 'rtl' : 'ltr'"
  >
    <div class="et-doc-row">
      <button
        v-if="editing"
        class="et-icon"
        data-action="exit"
        :title="w('back')"
        :aria-label="w('back')"
        :disabled="s.busy"
        @click="editor.leave()"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M10 3L5 8l5 5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          />
        </svg>
      </button>
      <button
        v-if="!editing"
        class="et-file-switch"
        :title="s.title"
        @click="panel('files')"
      >
        <strong>{{ s.title }}</strong
        ><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="currentColor" />
        </svg></button
      ><strong v-else :title="s.title">{{ s.title }}</strong
      ><span class="et-version">{{ version(s.version) }}</span>
      <span
        v-if="editing"
        class="et-state"
        :class="{ dirty: s.dirty }"
        :title="s.dirty ? w('dirty') : w('saved')"
        ><span>{{ s.dirty ? w('dirty') : w('saved') }}</span></span
      >
      <el-button
        v-if="!editing || width >= 768"
        data-action="history"
        text
        :disabled="blocked"
        @click="history"
        >{{ w('history') }}</el-button
      >
      <el-button
        v-if="!editing || width >= 768"
        data-action="ai"
        text
        :disabled="blocked"
        @click="collaborate"
        >{{ w('ai') }}</el-button
      >
      <el-button
        v-if="!editing"
        type="primary"
        data-action="edit"
        :loading="s.busy"
        @click="editor.run(() => editor.enter())"
        >{{ t('edit') }}</el-button
      >
      <template v-else>
        <el-button
          v-if="width >= 480"
          data-action="copy"
          :disabled="blocked"
          @click="open('copy')"
          >{{ t('copy') }}</el-button
        >
        <el-button
          type="primary"
          data-action="save"
          :disabled="blocked || !s.dirty"
          :title="t('save')"
          :aria-label="t('save')"
          @click="open('save')"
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
        <el-dropdown
          v-if="width < 768"
          trigger="click"
          :disabled="blocked"
          @command="extra"
        >
          <button class="et-icon" data-action="more" :aria-label="w('more')">
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              aria-hidden="true"
              fill="currentColor"
            >
              <circle v-for="x in [4, 9, 14]" :key="x" :cx="x" cy="9" r="1.5" />
            </svg>
          </button>
          <template #dropdown
            ><el-dropdown-menu>
              <el-dropdown-item
                v-if="width < 480"
                command="copy"
                data-action="copy"
                >{{ t('copy') }}</el-dropdown-item
              >
              <el-dropdown-item command="history">{{
                w('history')
              }}</el-dropdown-item>
              <el-dropdown-item command="ai">{{ w('ai') }}</el-dropdown-item>
            </el-dropdown-menu></template
          ></el-dropdown
        >
      </template>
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
    <div v-if="!dialog && s.status" role="status" class="et-feedback">
      {{ s.status }}
    </div>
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
      {{ t('savePrompt') }}
      <template #footer>
        <el-button data-action="cancel" @click="s.confirmExit?.('cancel')">{{
          w('cancel')
        }}</el-button>
        <el-button data-action="discard" @click="s.confirmExit?.('discard')">{{
          t('discard')
        }}</el-button>
        <el-button type="primary" @click="s.confirmExit?.('save')">{{
          t('save')
        }}</el-button>
      </template>
    </el-dialog>
    <el-dialog
      :model-value="!!dialog"
      :title="dialog === 'copy' ? t('copy') : t('save')"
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
        <template v-if="dialog === 'save'"
          ><strong>{{ s.title }}</strong>
          <p v-if="shareAfterSave">{{ t('saveFirst') }}</p>
          <p>
            {{
              [
                version(s.version) + ' → ' + version(s.version + 1),
                w('manual'),
                'DXF'
              ].join(' · ')
            }}
          </p>
          <el-input
            ref="field"
            v-model="input"
            type="textarea"
            maxlength="500"
            :rows="3"
            :placeholder="w('summary')"
            :aria-label="w('summary')"
            @keydown.ctrl.enter.prevent="submit"
        /></template>
        <template v-else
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
          >{{ dialog === 'copy' ? w('saveOpen') : t('save') }}</el-button
        ></template
      >
    </el-dialog>
    <el-drawer
      :model-value="!!drawer"
      :title="w('history')"
      size="min(620px, 96vw)"
      append-to-body
      class="et-doc-drawer"
      @close="drawer = ''"
    >
      <article
        v-for="item in drawer === 'history' ? s.history : []"
        :key="item.version"
      >
        <strong>{{ version(item.version) + ' · ' + item.fileName }}</strong>
        <p>
          {{
            w(item.origin) +
            ' · ' +
            new Date(item.adoptedAt).toLocaleString(locale)
          }}
        </p>
        {{ item.summary }}
      </article>
    </el-drawer>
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
.et-doc-row .et-version,
.et-state,
.et-doc-dialog small,
.et-doc-drawer p {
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
.et-doc-drawer article {
  border-bottom: 1px solid var(--el-border-color-light);
  padding: 12px 0;
  overflow-wrap: anywhere;
}
.et-feedback {
  color: var(--el-color-danger);
  font-size: 12px;
  padding: 4px 12px;
}
@container (max-width:1199px) {
  .et-state span {
    display: none;
  }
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
    max-width: 30%;
  }

  .et-doc-row .et-version {
    max-width: 36px;
    overflow: hidden;
  }
}
</style>
