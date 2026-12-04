/** 初始化开源 CAD 界面，将 DSH 附件引用交给 CAD 文档管理器。 */
import { i18n } from '@mlightcad/cad-editor/locale'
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
import ElementPlus from 'element-plus'
import { createApp, h } from 'vue'

import MlCadViewer from '../../cad-editor/src/component/MlCadViewer.vue'
import './viewer.css'

const origin = window.location.origin
const sessionId = new URLSearchParams(window.location.search).get('session')
const mode = AcEdOpenMode.Review
const reply = message => window.parent.postMessage(message, origin)

AcApSettingManager.configure({ storageKey: 'mlightcad.settings.et-dsh' })
AcDbDatabaseConverterManager.instance.register(
  AcDbFileType.DWG,
  new AcDbLibreDwgConverter({
    convertByEntityType: false,
    useWorker: true,
    parserWorkerUrl: new URL(
      './assets/libredwg-parser-worker.js',
      location.href
    ).href
  })
)

let pending
let opening = false
let download
const documents = new Map()

/**
 * 顺序打开图纸。切换附件时取消旧下载，已经开始的 CAD 解析则等它结束，
 * 因为同一个文档管理器在解析期间会切换当前视图。
 */
async function openPending() {
  if (opening) return
  opening = true
  const manager = AcApDocManager.instance
  try {
    while (pending) {
      const { attachmentId, name, requestId } = pending
      pending = undefined
      const doc = documents.get(attachmentId)
      try {
        if (!doc || !(await manager.activateDocument(doc))) {
          download = new AbortController()
          const response = await fetch(
            `/et-dsh/attachment/${encodeURIComponent(sessionId)}/${encodeURIComponent(attachmentId)}`,
            { signal: download.signal }
          )
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const bytes = await response.arrayBuffer()
          download = undefined
          if (pending) continue
          // 附件 URL 末段是 ID，格式识别需要原始文件名。
          const options = await manager.resolveOpenDocumentDefaults()
          if (!(await manager.openDocument(name, bytes, options))) {
            throw new Error('CAD document could not be opened')
          }
          documents.set(attachmentId, manager.curDocument)
        }
        reply({ type: 'cad.opened', requestId })
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.error('[et-dsh]', error)
          reply({ type: 'cad.open-failed', requestId })
        }
      } finally {
        download = undefined
      }
    }
  } finally {
    opening = false
  }
}

function onCreate() {
  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== window.parent) return
    const message = event.data
    if (
      !sessionId ||
      message?.type !== 'cad.open' ||
      typeof message.attachmentId !== 'string' ||
      typeof message.name !== 'string' ||
      !/\.(dwg|dxf)$/i.test(message.name)
    )
      return
    pending = message
    download?.abort()
    void openPending()
  })
  reply({ type: 'cad.ready' })
}

createApp({
  render: () =>
    h(MlCadViewer, {
      baseUrl: 'https://cdn.jsdelivr.net/gh/mlightcad/cad-data@main/',
      mode,
      useMainThreadDraw: false,
      onCreate
    })
})
  .use(ElementPlus)
  .use(i18n)
  .mount('#app')
