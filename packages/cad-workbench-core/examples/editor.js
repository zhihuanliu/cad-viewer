import { acuiMountEmbeddedEditor } from '@local/cad-workbench-core/editor'

// Serve dist/editor/ at any same-origin path. Append ?edit to enable drawing.
export const editor = await acuiMountEmbeddedEditor(
  document.querySelector('main')
)
const response = await fetch('../cad-data/data/demo-panel.dxf')
if (!response.ok) throw Error(String(response.status))
const mode = new URLSearchParams(location.search).has('edit')
  ? 'edit'
  : 'preview'
await editor.open('demo-panel.dxf', await response.arrayBuffer(), mode)

// A host save action can persist these bytes to a file or its own storage.
export function acuiSnapshot() {
  return new Blob([editor.exportDxf()], { type: 'image/vnd.dxf' })
}

window.addEventListener('pagehide', event => {
  if (!event.persisted) void editor.dispose()
})
