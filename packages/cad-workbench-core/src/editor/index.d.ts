/** Options for an isolated same-origin CAD canvas. */
export interface AcUiEmbeddedEditorOptions {
  /** Directory containing frame.html, assets/ and cad-data/. Defaults to the module directory. */
  assetBaseUrl?: string | URL
  /** Defaults to the viewer's saved locale or the browser language. */
  locale?: 'en' | 'zh' | 'ja' | 'ko' | 'tr' | 'cs' | 'ar'
  /** Initial viewer color theme. */
  theme?: 'dark' | 'light'
}

/** A single host-owned drawing. The host owns persistence and unsaved-change prompts. */
export interface AcUiEmbeddedEditor {
  /** Open DWG or DXF and wait for the first rendered scene. Replaces the previous drawing. */
  open(
    name: string,
    bytes: ArrayBuffer,
    mode?: 'preview' | 'edit'
  ): Promise<void>
  /** Snapshot the displayed drawing, including completed native edits. */
  exportDxf(): Uint8Array
  /** Release the viewer and remove its frame. Safe to call more than once. */
  dispose(): Promise<void>
}

/** Mount into a sized element. Serve the complete editor directory from the page's origin. */
export declare function acuiMountEmbeddedEditor(
  container: HTMLElement,
  options?: AcUiEmbeddedEditorOptions
): Promise<AcUiEmbeddedEditor>
