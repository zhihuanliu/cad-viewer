import { acapConfigureEtCanvas as configure } from '@local/cad-workbench-core/editor/canvas'

/** Retain the existing settings key for installed design workbenches. */
export function acapConfigureEtCanvas(surface: 'editor' | 'review') {
  return configure(
    surface,
    surface === 'editor' ? 'mlightcad.settings.et-dsh' : undefined
  )
}
export { acapOpenEtReviewCanvas } from '@local/cad-workbench-core/editor/canvas'
