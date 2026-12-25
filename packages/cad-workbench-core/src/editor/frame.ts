import '../../../cad-simple-viewer/src/i18n/index.js'
import 'element-plus/theme-chalk/dark/css-vars.css'

import {
  AcApDocManager,
  type AcApDocument,
  AcEdOpenMode
} from '@mlightcad/cad-simple-viewer'
import ElementPlus from 'element-plus'
import { computed, createApp, h, ref } from 'vue'

import MlCadViewer from '../../../cad-editor/src/component/MlCadViewer.vue'
import { i18n } from '../../../cad-editor/src/locale/i18n.js'
import { acapConfigureEtCanvas } from './AcApEtCanvas.js'
import { acapExportDxfBytes, acapWritableLayer } from './dxf.js'
import type { acuiMountEmbeddedEditor } from './index.js'
import { acapOpenDrawing } from './open.js'

// Native file commands and nested editors would replace the host's active drawing.
const managed = new Set([
  'open',
  'qnew',
  'quit',
  'close',
  'readingmode',
  'bedit',
  '-bedit',
  'refedit',
  '-refedit'
])
const canEditDrawing = (name: string) => !managed.has(name.toLowerCase())

const acuiCreateEditor: typeof acuiMountEmbeddedEditor = async (
  container,
  options = {}
) => {
  const { baseUrl, useMainThreadDraw } = acapConfigureEtCanvas('editor')
  const editing = ref(false)
  let markReady!: () => void
  const ready = new Promise<void>(resolve => {
    markReady = resolve
  })
  const app = createApp({
    render: () =>
      h(MlCadViewer, {
        baseUrl,
        useMainThreadDraw,
        mode: AcEdOpenMode.Read,
        theme: options.theme,
        locale: options.locale,
        disableExport: true,
        embeddedEditing: editing.value,
        onCreate: markReady
      })
  })
  app
    .provide('mlcad.embeddedRibbon', { canEditDrawing })
    .provide(
      'mlcad.readOnlyLayers',
      computed(() => !editing.value)
    )
    .use(ElementPlus)
    .use(i18n)
    .mount(container)
  await ready
  const manager = AcApDocManager.instance
  let opened: AcApDocument | undefined
  let opening = false
  let disposed = false

  return {
    async open(name, bytes, mode) {
      if (opening) throw Error('cad-editor-busy')
      opening = true
      const previous = manager.curDocument
      const write = mode === 'edit'
      try {
        await manager.commandManager.cancelActive()
        const defaults = await manager.resolveOpenDocumentDefaults()
        // Never transfer the caller's ArrayBuffer to a worker. The copy also
        // belongs to the viewer realm for parser instanceof checks.
        const input = new Uint8Array(bytes).slice().buffer
        if (
          disposed ||
          !(await acapOpenDrawing(manager, name, input, {
            ...defaults,
            mode: write ? AcEdOpenMode.Write : AcEdOpenMode.Read
          })) ||
          disposed
        )
          throw Error('cad-editor-open')
        const doc = manager.curDocument
        const db = doc.database
        doc.editPolicy = {
          allowDirectEditing: write,
          allowCommand: canEditDrawing,
          filterSelection: ids =>
            write
              ? ids.filter(id => {
                  const entity = db.tables.blockTable.getEntityById(id)
                  return entity && acapWritableLayer(db, entity.layer)
                })
              : ids,
          prepareEntity(entity) {
            if (!write || !acapWritableLayer(db, db.clayer))
              throw Error('cad-editor-layer')
            entity.layer = db.clayer
          }
        }
        opened = doc
        editing.value = write
        if (previous !== doc) await manager.closeDocument(previous)
      } finally {
        opening = false
      }
    },
    exportDxf() {
      if (opening || !opened || opened !== manager.curDocument)
        throw Error('cad-editor-not-ready')
      return acapExportDxfBytes(opened.database)
    },
    async dispose() {
      disposed = true
      app.unmount()
      // MlCadViewer starts destruction in onUnmounted. Await its in-flight cleanup.
      await manager.destroy()
    }
  }
}

Object.assign(window, { acuiCreateEditor })
