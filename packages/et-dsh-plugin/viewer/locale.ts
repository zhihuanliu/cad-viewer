import { i18n } from '@mlightcad/cad-editor/locale'
import { AcApI18n, type AcApLocale } from '@mlightcad/cad-simple-viewer'
import { computed } from 'vue'

import { acuiViewerMessages } from './messages.ts'

for (const [locale, etDsh] of Object.entries(acuiViewerMessages)) {
  AcApI18n.registerMessage(locale as AcApLocale, { etDsh })
}
type Messages = typeof acuiViewerMessages.en

/** Flash starts in Simplified Chinese. Standalone DSH follows the host language. */
export function acuiFollowHostLocale() {
  if (window.location.pathname.startsWith('/dsh/et-dsh/')) {
    AcApI18n.setCurrentLocale('zh')
    document.documentElement.lang = 'zh'
    return
  }
  if (window.parent === window) return
  let host: HTMLElement
  try {
    host = window.parent.document.documentElement
  } catch {
    // Cross-origin embeds retain the viewer's own language preference.
    return
  }
  const sync = () => {
    const language = host.lang.split('-')[0].toLowerCase()
    if (!language) return
    const locale = Object.hasOwn(acuiViewerMessages, language)
      ? (language as AcApLocale)
      : 'en'
    AcApI18n.setCurrentLocale(locale)
    document.documentElement.lang = locale
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(host, { attributeFilter: ['lang'] })
  window.addEventListener('pagehide', event => {
    if (!event.persisted) observer.disconnect()
  })
}

// Element Plus renders button slots separately, so each lookup must track the locale.
const messages = computed(
  () => acuiViewerMessages[i18n.global.locale.value as AcApLocale]
)
/** Current workbench strings follow the viewer language. */
export const acuiReviewText = (key: keyof Messages['review']) =>
  messages.value.review[key]
export const acuiManualText = (key: keyof Messages['manual']) =>
  messages.value.manual[key]
export const acuiWorkspaceText = (key: keyof Messages['workspace']) =>
  messages.value.workspace[key]
