/** 构建插件内的独立 CAD 页面，并将解析器资源部署到同一来源。 */
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

import {
  LIBREDWG_PARSER_WASM_FILE,
  LIBREDWG_PARSER_WORKER_FILE,
  MTEXT_RENDERER_WORKER_FILE
} from '../../../tools/worker-assets.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const packages = fileURLToPath(new URL('../../', import.meta.url))
const fromDemo = createRequire(join(packages, 'cad-editor-demo/package.json'))
const { default: vue } = await import(
  pathToFileURL(fromDemo.resolve('@vitejs/plugin-vue'))
)
const { default: svgLoader } = await import(
  pathToFileURL(fromDemo.resolve('vite-svg-loader'))
)

const source = (pkg, entry = 'index.ts') => join(packages, pkg, 'src', entry)
const coreLocale = '/cad-simple-viewer/src/i18n/index.ts'
const aliases = [
  {
    find: '@mlightcad/cad-simple-viewer/file-open-panel',
    replacement: source('cad-simple-viewer', 'file-open-panel.ts')
  },
  {
    find: '@mlightcad/cad-editor/locale',
    replacement: source('cad-editor', 'locale/i18n.ts')
  },
  ...['cad-simple-viewer', 'cad-svg-converter', 'three-renderer'].map(pkg => ({
    find: new RegExp(`^@mlightcad/${pkg}$`),
    replacement: source(pkg)
  }))
]

await build({
  configFile: false,
  root,
  base: './',
  plugins: [
    vue(),
    svgLoader(),
    {
      name: 'et-dsh-core-locale',
      transform(code, id) {
        // 直接构建工作区源码时，需要保留核心命令和交互提示的词库注册。
        if (id.replaceAll('\\', '/').endsWith(coreLocale)) {
          return { code, moduleSideEffects: true }
        }
      }
    }
  ],
  resolve: {
    alias: aliases,
    dedupe: [
      'vue',
      'vue-i18n',
      'three',
      '@mlightcad/data-model',
      '@mlightcad/mtext-renderer'
    ]
  },
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      // 上游会捕获可选插件的动态导入失败。预览包只带内建的 CAD 工具，
      // 因而无需另行构建云盘、导出、OCR 或 Agent 等插件。
      external:
        /^@mlightcad\/cad-(?:agent|google-drive|html|llm|onedrive|paddleocr|pdf|script|svg)-plugin\//
    }
  }
})

const assets = join(root, 'dist/assets')
await mkdir(assets, { recursive: true })
const dwgDist = join(
  dirname(fromDemo.resolve('@mlightcad/libredwg-converter')),
  '../dist'
)
const mtextDist = dirname(fromDemo.resolve('@mlightcad/mtext-renderer'))
await Promise.all([
  copyFile(join(root, 'draft-file.js'), join(root, 'dist/draft-file.js')),
  copyFile(
    join(root, 'vendor/fast-sha256/sha256.js'),
    join(root, 'dist/fast-sha256.js')
  ),
  copyFile(
    join(root, 'vendor/fast-sha256/LICENSE'),
    join(root, 'dist/fast-sha256-LICENSE.txt')
  ),
  ...[LIBREDWG_PARSER_WORKER_FILE, LIBREDWG_PARSER_WASM_FILE].map(file =>
    copyFile(join(dwgDist, file), join(assets, file))
  ),
  copyFile(
    join(mtextDist, MTEXT_RENDERER_WORKER_FILE),
    join(assets, MTEXT_RENDERER_WORKER_FILE)
  )
])
