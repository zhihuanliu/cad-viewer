import {
  AcApDocManager,
  AcApSettingManager,
  AcEdOpenMode
} from '@mlightcad/cad-simple-viewer'
import {
  AcDbDatabaseConverterManager,
  AcDbFileType
} from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'

import { acapOpenDrawing } from './open.js'

/** Shared same-origin CAD resources and initial review mode for embedded canvases. */
export function acapConfigureEtCanvas(
  surface: 'editor' | 'review',
  storageKey?: string
) {
  const review = surface === 'review'
  AcApSettingManager.configure({
    storageKey:
      storageKey ?? (review ? 'cad.review.settings' : 'cad.editor.settings'),
    defaults: {
      isShowViewCubeCompass: false,
      ...(review && {
        isShowToolbar: false,
        isShowCommandLine: false,
        isShowShortCutToolbar: false
      })
    }
  })
  const dwgParser = new URL('./assets/libredwg-parser-worker.js', location.href)
    .href
  AcDbDatabaseConverterManager.instance.register(
    AcDbFileType.DWG,
    new AcDbLibreDwgConverter({
      convertByEntityType: false,
      useWorker: true,
      parserWorkerUrl: dwgParser
    })
  )
  return {
    baseUrl: new URL('./cad-data/', location.href).href,
    useMainThreadDraw: false,
    mode: AcEdOpenMode.Review,
    webworkerFileUrls: {
      dwgParser,
      mtextRender: new URL('./assets/mtext-renderer-worker.js', location.href)
        .href
    }
  }
}

/** Mount the ET canvas without the editor ribbon, modification commands or write bridge. */
export async function acapOpenEtReviewCanvas(
  container: HTMLElement,
  name: string,
  bytes: ArrayBuffer
) {
  const { mode, ...options } = acapConfigureEtCanvas('review')
  AcApDocManager.createInstance({
    container,
    simpleUi: false,
    autoResize: true,
    ...options
  })
  const manager = AcApDocManager.instance
  const opened = await acapOpenDrawing(manager, name, bytes, {
    ...(await manager.resolveOpenDocumentDefaults()),
    mode
  })
  if (!opened) throw Error('open')
  return manager
}
