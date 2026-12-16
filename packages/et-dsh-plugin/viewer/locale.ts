import { AcApI18n, type AcApLocale } from '@mlightcad/cad-simple-viewer'

import { acuiViewerMessages } from './messages.ts'

for (const [locale, etDsh] of Object.entries(acuiViewerMessages)) {
  AcApI18n.registerMessage(locale as AcApLocale, { etDsh })
}
type Messages = typeof acuiViewerMessages.en
export const acuiManualText = (key: keyof Messages['manual']) =>
  AcApI18n.t('etDsh.manual.' + key)
export const acuiWorkspaceText = (key: keyof Messages['workspace']) =>
  AcApI18n.t('etDsh.workspace.' + key)
