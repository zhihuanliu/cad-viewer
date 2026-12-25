import type {
  AcUiEmbeddedEditor,
  acuiMountEmbeddedEditor as Mount
} from './index.js'

type EditorWindow = Window & {
  acuiCreateEditor?: typeof Mount
}

/** Isolate the native viewer's global styles, document singleton and keyboard shortcuts. */
export const acuiMountEmbeddedEditor: typeof Mount = async (
  container,
  options = {}
) => {
  const base = options.assetBaseUrl
    ? new URL(options.assetBaseUrl, document.baseURI)
    : new URL(/* @vite-ignore */ '.', import.meta.url)
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  if (base.origin !== location.origin) throw Error('cad-editor-origin')
  const frame = document.createElement('iframe')
  frame.src = new URL('frame.html', base).href
  frame.title = container.getAttribute('aria-label') || 'CAD'
  frame.style.cssText = 'display:block;border:0;width:100%;height:100%'
  let editor: AcUiEmbeddedEditor | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve()
      frame.onerror = () => reject(Error('cad-editor-load'))
      container.append(frame)
    })
    const target = frame.contentWindow as EditorWindow | null
    if (!target?.acuiCreateEditor) throw Error('cad-editor-load')
    editor = await target.acuiCreateEditor(target.document.body, options)
  } catch (error) {
    frame.remove()
    throw error
  }
  function active() {
    if (!editor) throw Error('cad-editor-disposed')
    return editor
  }
  return {
    async open(name, bytes, mode = 'preview') {
      if (mode !== 'preview' && mode !== 'edit') throw Error('cad-editor-mode')
      if (!/\.(?:dxf|dwg)$/i.test(name) || !bytes.byteLength)
        throw Error('cad-editor-input')
      await active().open(name, bytes, mode)
    },
    exportDxf() {
      // Copy across realms so the result stays usable after its frame is removed.
      return new Uint8Array(active().exportDxf())
    },
    async dispose() {
      const current = editor
      if (!current) return
      editor = undefined
      try {
        await current.dispose()
      } finally {
        frame.remove()
      }
    }
  }
}

