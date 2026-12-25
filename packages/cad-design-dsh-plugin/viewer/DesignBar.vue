<script setup lang="ts">
import { computed, ref } from 'vue'

import { acuiReviewText as t } from './locale.ts'
import type { ManualEditor } from './manual.ts'

const props = defineProps<{ editor:ManualEditor; source?:string; partial:boolean }>()
const hasReview = new URLSearchParams(location.search).get('review')==='1'
const leaving=ref(false)
const notice=ref('')
const pending=computed(()=>leaving.value || !!props.editor.state.command || props.editor.state.busy || props.editor.state.reviewing)
const blocked=computed(()=>pending.value || props.partial || !props.source || props.editor.state.dirty || props.editor.blocked)
async function navigate(target:'chat'|'review') {
  if(pending.value || (target==='review' && blocked.value))return
  leaving.value=true
  notice.value=''
  try{
    const version=await props.editor.prepareDeparture(target)
    window.parent.postMessage({type:'cad.navigate',target,...version},location.origin)
  }catch(error){
    notice.value=error instanceof Error ? error.message : t('blocked')
  }finally{
    leaving.value=false
  }
}
</script>

<template>
  <header class="cad-design-bar">
    <button type="button" :disabled="pending" @click="navigate('chat')">← {{ t('chat') }}</button>
    <span role="status">{{ notice }}</span>
    <button v-if="hasReview" type="button" class="submit" :disabled="blocked" :title="blocked?t('blocked'):t('send')" @click="navigate('review')">{{t('send')}}</button>
  </header>
</template>
<style scoped>
:global(#app:has(.cad-design-bar) .ml-cad-viewer-container) {top:40px}
.cad-design-bar {position:fixed;inset:0 0 auto;z-index:50;height:40px;display:flex;align-items:center;gap:12px;padding:0 10px;background:var(--ml-ui-bg,#18212f);color:var(--ml-ui-text,#dfeaf5);font:13px system-ui}
span {flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
button{background:transparent;border:1px solid #8793a450;color:inherit;padding:5px 12px;border-radius:5px;cursor:pointer}
.submit{background:#195fc0;color:white}
button:disabled{opacity:.5;cursor:default}
</style>
