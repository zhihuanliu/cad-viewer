import type {
  AcApDocManager,
  AcApOpenDatabaseOptions,
  AcDbDocumentEventArgs
} from '@mlightcad/cad-simple-viewer'

// The editor may keep the input-blocking spinner up for two idle polls
// after initialSceneReady. Switching a cached document during that hold fails.
async function waitForInput(manager: AcApDocManager) {
  const layout = manager.curView.container.closest('.ml-cad-layout')
  if (!layout) return true
  const overlays = Array.from(
    layout.querySelectorAll<HTMLElement>('.ml-ccl-overlay')
  )
  const blocked = () =>
    overlays.some(
      el =>
        el.isConnected &&
        el.style.display !== 'none' &&
        el.getClientRects().length
    )
  if (!blocked()) return true
  return new Promise<boolean>(resolve => {
    const finish = () => {
      clearTimeout(timeout)
      observer.disconnect()
      resolve(!blocked())
    }
    const observer = new MutationObserver(() => {
      if (!blocked()) finish()
    })
    const timeout = setTimeout(finish, 5000)
    for (const el of overlays)
      observer.observe(el, { attributes: true, attributeFilter: ['style'] })
  })
}

/** Resolve only after the requested document has drawn its initial layout. */
export async function acapOpenDrawing(
  manager: AcApDocManager,
  name: string,
  bytes: ArrayBuffer,
  options: AcApOpenDatabaseOptions
) {
  const events = manager.events
  const previous = manager.curDocument
  let started: AcDbDocumentEventArgs | undefined
  let settle!: (ready: boolean) => void
  const rendered = new Promise<boolean>(resolve => {
    settle = resolve
  })
  const begin = (event: AcDbDocumentEventArgs) => {
    started ??= event
  }
  const finish = (ok: boolean) => (event: AcDbDocumentEventArgs) => {
    if (started?.doc === event.doc && started.operationId === event.operationId)
      settle(ok)
  }
  const ready = finish(true)
  const failed = finish(false)
  events.documentToBeOpened.addEventListener(begin)
  events.initialSceneReady.addEventListener(ready)
  events.openFailed.addEventListener(failed)
  events.openCancelled.addEventListener(failed)
  try {
    const read = await manager.openDocument(name, bytes, options)
    const doc = started?.doc
    if (!doc || manager.curDocument !== doc) return false
    if (
      read &&
      (await rendered) &&
      manager.curDocument === doc &&
      (await waitForInput(manager)) &&
      manager.curDocument === doc
    )
      return true
    // A failed render can leave the newly created, unbound tab active.
    if (
      doc !== previous &&
      manager.curDocument === doc &&
      manager.sessionFor(previous)
    ) {
      await manager.activateDocument(previous)
      if (manager.curDocument === previous) await manager.closeDocument(doc)
    }
    return false
  } finally {
    events.documentToBeOpened.removeEventListener(begin)
    events.initialSceneReady.removeEventListener(ready)
    events.openFailed.removeEventListener(failed)
    events.openCancelled.removeEventListener(failed)
  }
}
