import { FontManager, UnifiedRenderer } from '@mlightcad/mtext-renderer'

export * from '@mlightcad/mtext-renderer'

/** Share preset font downloads without changing the size of the text pool. */
class AcTrPreviewTextRenderer extends UnifiedRenderer {
  private warming?: Promise<void>

  override async loadFonts(
    fonts: readonly string[],
    options?: { scope?: 'one' | 'all' }
  ) {
    if (
      options?.scope !== 'all' ||
      !fonts.length ||
      this.getDefaultMode() !== 'worker' ||
      !FontManager.instance.enableFontCache ||
      navigator.hardwareConcurrency === 1
    )
      return super.loadFonts(fonts, options)

    // Flash forwards no-store. Let one worker populate the renderer's own
    // IndexedDB cache before asking the rest of the pool to parse these faces.
    const ready = this.loadPool(fonts)
    const warming = new Promise<void>(resolve => {
      // Match the viewer's preset timeout. A stalled worker must not block
      // drawing text indefinitely, even when the host cancels an open.
      const timer = setTimeout(resolve, 30000)
      const finish = () => {
        clearTimeout(timer)
        resolve()
      }
      ready.then(finish, finish)
    })
    this.warming = warming
    void warming.then(() => {
      if (this.warming === warming) this.warming = undefined
    })
    return ready
  }

  private async loadPool(fonts: readonly string[]) {
    await super.loadFonts(fonts, { scope: 'one' }).catch(() => undefined)
    return super.loadFonts(fonts, { scope: 'all' })
  }

  // Lazy glyph jobs also request fallback fonts and can otherwise race the
  // preset load. Linework, parsing and camera navigation stay independent.
  override asyncRenderMText(
    ...args: Parameters<UnifiedRenderer['asyncRenderMText']>
  ) {
    if (this.warming)
      return this.warming.then(() => super.asyncRenderMText(...args))
    return super.asyncRenderMText(...args)
  }
}

export { AcTrPreviewTextRenderer as UnifiedRenderer }
