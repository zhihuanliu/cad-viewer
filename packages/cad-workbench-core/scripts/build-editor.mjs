import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'

import vue from '@vitejs/plugin-vue'
import { build } from 'vite'
import svgLoader from 'vite-svg-loader'

import {
  LIBREDWG_PARSER_WASM_FILE,
  LIBREDWG_PARSER_WORKER_FILE,
  MTEXT_RENDERER_WORKER_FILE
} from '../../../tools/worker-assets.mjs'

const root = dirname(import.meta.dirname)
const src = join(root, 'src/editor')
const outDir = join(root, 'dist/editor')
const packages = dirname(root)
const source = (pkg, path = 'index.ts') => join(packages, pkg, 'src', path)
const graph = { modules: [], external: [] }

// Compile the same editor component used in the workspace. Optional peer
// registrations normally probe packages dynamically even when absent. Strip
// those probes here so a host's installed plugins cannot leak into the embed.
const isolatedEditor = {
  name: 'cad-embedded-editor',
  enforce: 'pre',
  resolveId(id, importer) {
    if (
      id === '@mlightcad/mtext-renderer' &&
      importer
        ?.replaceAll('\\', '/')
        .endsWith('/three-renderer/src/renderer/AcTrMTextRenderer.ts')
    )
      return join(src, 'AcTrPreviewTextRenderer.ts')
  },
  transform(code, id) {
    const path = id.replaceAll('\\', '/')
    if (path.endsWith('/cad-simple-viewer/src/i18n/index.ts'))
      return { code, moduleSideEffects: true }
    if (/\/cad-editor\/src\/app\/(?:app|register)\.ts$/.test(path))
      return code.replace(
        /import\(['"]@mlightcad\/cad-[\w-]+-plugin\/[^'"]+['"]\)/g,
        'Promise.reject()'
      )
  },
  buildEnd(error) {
    if (error) return
    for (const id of this.getModuleIds()) {
      if (this.getModuleInfo(id)?.isExternal) graph.external.push(id)
      else graph.modules.push(relative(packages, id).replaceAll('\\', '/'))
    }
  }
}

await build({
  root: src,
  configFile: false,
  base: './',
  plugins: [vue(), svgLoader(), isolatedEditor],
  resolve: {
    dedupe: [
      'vue',
      'vue-i18n',
      'three',
      '@mlightcad/data-model',
      '@mlightcad/mtext-renderer'
    ],
    alias: [
      {
        find: '@mlightcad/cad-simple-viewer/file-open-panel',
        replacement: source('cad-simple-viewer', 'file-open-panel.ts')
      },
      {
        find: '@mlightcad/cad-editor/locale',
        replacement: source('cad-editor', 'locale/i18n.ts')
      },
      ...[
        'cad-simple-viewer',
        'three-renderer',
        'cad-svg-converter',
        'cad-pdf-core',
        'pdf-renderer'
      ].map(pkg => ({
        find: new RegExp('^@mlightcad/' + pkg + '$'),
        replacement: source(pkg)
      }))
    ]
  },
  build: {
    outDir,
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        index: join(src, 'AcUiEmbeddedEditor.ts'),
        frame: join(src, 'frame.html')
      },
      preserveEntrySignatures: 'strict',
      output: {
        entryFileNames: chunk =>
          chunk.name === 'index' ? 'index.js' : 'assets/[name]-[hash].js',
        manualChunks(id) {
          if (id.includes('/@mlightcad/geometry-engine/')) return 'geometry'
        }
      }
    }
  }
})

const assets = join(outDir, 'assets')
const require = createRequire(import.meta.url)
const dwg = join(
  dirname(require.resolve('@mlightcad/libredwg-converter')),
  '../dist'
)
const mtext = dirname(require.resolve('@mlightcad/mtext-renderer'))
await mkdir(assets, { recursive: true })
await Promise.all([
  writeFile(join(root, 'dist/editor-graph.json'), JSON.stringify(graph)),
  ...[LIBREDWG_PARSER_WORKER_FILE, LIBREDWG_PARSER_WASM_FILE].map(file =>
    copyFile(join(dwg, file), join(assets, file))
  ),
  copyFile(
    join(mtext, MTEXT_RENDERER_WORKER_FILE),
    join(assets, MTEXT_RENDERER_WORKER_FILE)
  ),
  ...['fonts', 'templates'].map(folder =>
    cp(
      join(root, 'static/cad-data', folder),
      join(outDir, 'cad-data', folder),
      { recursive: true }
    )
  ),
  ...['demo-panel.dxf', 'patient-chairs.dwg'].map(file =>
    cp(
      join(root, 'static/cad-data/data', file),
      join(outDir, 'cad-data/data', file)
    )
  ),
  cp(join(root, 'examples'), join(outDir, 'examples'), { recursive: true })
])

