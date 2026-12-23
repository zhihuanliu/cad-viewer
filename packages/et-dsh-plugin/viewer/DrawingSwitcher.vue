<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { acuiManualText as t } from './locale.ts'

interface FileGroup {
  label: string
  items: {
    id: string
    name: string
    version?: number
    detail?: string
    current?: boolean
  }[]
}
const props = defineProps<{ title: string }>()
const trigger = ref<HTMLButtonElement>()
const popover = ref<{ hide: () => void }>()
const search = ref<HTMLInputElement>()
const query = ref('')
const groups = ref<FileGroup[]>()
const expanded = ref(false)
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  return groups.value
    ?.map(group => ({
      label: group.label,
      items: group.items.filter(item => item.name.toLowerCase().includes(term))
    }))
    .filter(group => group.items.length)
})
function toggle(open: boolean) {
  if (expanded.value === open) return
  expanded.value = open
  window.parent.postMessage(
    { type: 'cad.panel', name: 'files', ok: open },
    location.origin
  )
  if (open) {
    query.value = ''
    groups.value = undefined
    nextTick(() => search.value?.focus())
  }
}
function receive(event: MessageEvent) {
  if (
    expanded.value &&
    event.source === window.parent &&
    event.origin === location.origin &&
    event.data?.type === 'cad.files' &&
    Array.isArray(event.data.groups)
  )
    groups.value = event.data.groups
}
function close() {
  popover.value?.hide()
  trigger.value?.focus()
}
function select(id: string) {
  window.parent.postMessage(
    { type: 'cad.file-select', attachmentId: id },
    location.origin
  )
  close()
}
watch(
  () => props.title,
  () => popover.value?.hide()
)
onMounted(() => window.addEventListener('message', receive))
onBeforeUnmount(() => {
  window.removeEventListener('message', receive)
  toggle(false)
})
</script>

<template>
  <el-popover
    ref="popover"
    trigger="click"
    placement="bottom-start"
    :offset="10"
    :show-arrow="false"
    width="min(380px, calc(100vw - 24px))"
    popper-class="et-file-menu"
    :persistent="false"
    @before-enter="toggle(true)"
    @before-leave="toggle(false)"
  >
    <template #reference>
      <button
        ref="trigger"
        class="et-file-switch"
        type="button"
        :title="title"
        :aria-expanded="expanded"
      >
        <strong>{{ title }}</strong>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="currentColor" />
        </svg>
      </button>
    </template>
    <div @keydown.esc.stop.prevent="close" @keydown.stop>
      <input
        ref="search"
        v-model="query"
        type="search"
        :placeholder="t('searchDrawings')"
        :aria-label="t('searchDrawings')"
      />
      <div class="et-file-results">
        <section
          v-for="group in filtered"
          :key="group.label"
          :aria-label="group.label"
        >
          <h4>{{ group.label }}</h4>
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            :aria-current="item.current"
            :title="item.name"
            @click="select(item.id)"
          >
            <span>{{ item.name }}</span>
            <small v-if="item.version">V{{ item.version }}</small>
            <small v-else-if="item.detail">{{ item.detail }}</small>
            <b v-if="item.current" :aria-label="t('current')">✓</b>
          </button>
        </section>
        <p v-if="filtered && !filtered.length" role="status">
          {{ t('noDrawings') }}
        </p>
      </div>
    </div>
  </el-popover>
</template>

<style>
.et-file-switch[aria-expanded='true'] {
  color: var(--el-color-primary);
}
.et-file-switch[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.et-file-menu.el-popover.el-popper {
  padding: 10px;
  border-radius: 10px;
  box-sizing: border-box;
}
.et-file-menu input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  padding: 7px 10px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  outline-color: var(--el-color-primary);
}
.et-file-results {
  max-height: min(320px, 55vh);
  overflow: auto;
  overscroll-behavior: contain;
}
.et-file-menu h4,
.et-file-menu p {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin: 10px 8px 4px;
}
.et-file-menu section + section {
  border-top: 1px solid var(--el-border-color-lighter);
  margin-top: 6px;
}
.et-file-menu button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  background: none;
  border: none;
  color: inherit;
  font-size: 13px;
  padding: 8px;
  border-radius: 6px;
  text-align: start;
  cursor: pointer;
}
.et-file-menu button:hover,
.et-file-menu button:focus-visible {
  background: var(--el-fill-color-light);
}
.et-file-menu button[aria-current='true'] {
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.et-file-menu button span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.et-file-menu small {
  font-size: 12px;
}
</style>
