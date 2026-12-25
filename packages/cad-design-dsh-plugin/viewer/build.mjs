/** 构建插件内的独立 CAD 页面，并将解析器资源部署到同一来源。 */
import {
  copyFile,
  cp,
  glob,
  mkdir,
  readFile,
  stat,
  writeFile
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

import { build } from 'vite'

import {
  LIBREDWG_PARSER_WASM_FILE,
  LIBREDWG_PARSER_WORKER_FILE,
  MTEXT_RENDERER_WORKER_FILE
} from '../../../tools/worker-assets.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const pluginRoot = fileURLToPath(new URL('../', import.meta.url))
// Browser fixtures must never be picked up by pack:universal.
const testBuild = process.argv.includes('--test')
const fixture = testBuild ? process.env.ET_DSH_TEST_FONT : undefined
const installRoot = join(
  pluginRoot,
  testBuild ? 'dist/browser-test' : 'dist/package'
)
if (testBuild) {
  for (const file of [
    'index.js',
    'host',
    'skills',
    'runtime',
    'client.js',
    'viewer/draft-file.js'
  ]) {
    const destination = join(installRoot, file)
    await mkdir(dirname(destination), { recursive: true })
    await cp(join(pluginRoot, 'dist/package', file), destination, {
      recursive: true
    })
  }
}
const viewerOutput = join(installRoot, 'viewer/dist')
const resources = join(pluginRoot,'../cad-workbench-core')
const fontsRoot = join(
  fixture ? installRoot : resources,
  'static/cad-data/fonts'
)
if (fixture) {
  const file = basename(fixture)
  await mkdir(fontsRoot, { recursive: true })
  await copyFile(fixture, join(fontsRoot, file))
  await writeFile(
    join(fontsRoot, 'fonts.json'),
    JSON.stringify([{ name: 'Fixture', family: 'Fixture', file, type: 'ttf' }])
  )
}
const fontCatalog = JSON.parse(
  await readFile(join(fontsRoot, 'fonts.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    throw new Error(
      'Missing static/cad-data/fonts/fonts.json. See static/cad-data/README.md.'
    )
  })
)
if (!Array.isArray(fontCatalog) || fontCatalog.length === 0) {
  throw new Error('The offline CAD font catalog must be a non-empty array.')
}
// CJK 字体会按需加载分片，只有整字体文件可用还不足以支持离线预览。
const fontFiles = fontCatalog.flatMap(({ file, sliced }) =>
  sliced
    ? [
        file,
        sliced.manifest,
        ...Array.from({ length: sliced.count }, (_, index) =>
          sliced.slices.replace('{nn}', String(index).padStart(2, '0'))
        )
      ]
    : [file]
)
await Promise.all(
  fontFiles.map(async file => {
    if (
      typeof file !== 'string' ||
      !file ||
      file.includes('..') ||
      /[\\:%?#]/.test(file) ||
      file.startsWith('/')
    ) {
      throw new Error(`Invalid filename in CAD font catalog: ${file}`)
    }
    const info = await stat(join(fontsRoot, file)).catch(error => {
      if (error.code !== 'ENOENT') throw error
      throw new Error(`Missing offline CAD font: ${file}`)
    })
    if (!info.isFile() || info.size === 0) {
      throw new Error(`Invalid offline CAD font: ${file}`)
    }
  })
)
const packages = fileURLToPath(new URL('../../', import.meta.url))
const resolvePlugin = createRequire(import.meta.url)
const { default: vue } = await import(
  pathToFileURL(resolvePlugin.resolve('@vitejs/plugin-vue'))
)
const { default: svgLoader } = await import(
  pathToFileURL(resolvePlugin.resolve('vite-svg-loader'))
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
  ...[
    'cad-script-core',
    'cad-pdf-core',
    'pdf-renderer',
    'cad-simple-viewer',
    'cad-svg-converter',
    'three-renderer'
  ].map(pkg => ({
    find: new RegExp(`^@mlightcad/${pkg}$`),
    replacement: source(pkg)
  }))
]

await build({
  configFile: false,
  define: { __ET_BROWSER_TEST__: testBuild },
  root,
  base: './',
  plugins: [
    vue(),
    svgLoader(),
    {
      name: 'et-dsh-text-pool',
      enforce: 'pre',
      buildEnd(error) {
        if (
          !error &&
          ![...this.getModuleIds()].some(id =>
            id
              .replaceAll('\\', '/')
              .endsWith('/viewer/AcTrPreviewTextRenderer.ts')
          )
        )
          this.error('Preview text pool adapter was not resolved')
      },
      resolveId(id, importer) {
        if (
          id === '@mlightcad/mtext-renderer' &&
          importer
            ?.replaceAll('\\', '/')
            .endsWith('/three-renderer/src/renderer/AcTrMTextRenderer.ts')
        )
          return join(root, 'AcTrPreviewTextRenderer.ts')
      }
    },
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
    outDir: viewerOutput,
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        // Keep the geometry barrel and its cyclic math re-exports in one chunk
        // when the editor loads the STRETCH preview lazily.
        manualChunks(id) {
          if (id.includes('/@mlightcad/geometry-engine/')) return 'geometry'
        }
      },
      // 上游会捕获可选插件的动态导入失败。预览包只带内建的 CAD 工具，
      // 因而无需另行构建云盘、导出、OCR 或 Agent 等插件。
      external:
        /^@mlightcad\/cad-(?:agent|google-drive|html|llm|onedrive|paddleocr|pdf|script|svg)-plugin\//
    }
  }
})

const assets = join(viewerOutput, 'assets')
await mkdir(assets, { recursive: true })
const dwgDist = join(
  dirname(resolvePlugin.resolve('@mlightcad/libredwg-converter')),
  '../dist'
)
const mtextDist = dirname(resolvePlugin.resolve('@mlightcad/mtext-renderer'))
await Promise.all([
  copyFile(
    join(root, 'vendor/fast-sha256/sha256.js'),
    join(viewerOutput, 'fast-sha256.js')
  ),
  copyFile(
    join(root, 'vendor/fast-sha256/LICENSE'),
    join(viewerOutput, 'fast-sha256-LICENSE.txt')
  ),
  ...[LIBREDWG_PARSER_WORKER_FILE, LIBREDWG_PARSER_WASM_FILE].map(file =>
    copyFile(join(dwgDist, file), join(assets, file))
  ),
  copyFile(
    join(mtextDist, MTEXT_RENDERER_WORKER_FILE),
    join(assets, MTEXT_RENDERER_WORKER_FILE)
  )
])

// The native DSH HTTP server has compression disabled by default.
const compress = promisify(gzip)
for await (const asset of glob('*.{wasm,js,css}', { cwd: assets })) {
  const file = join(assets, asset)
  if ((await stat(file)).size < 128 * 1024) continue
  await writeFile(
    file + '.gz',
    await compress(await readFile(file), { level: 9 })
  )
}

const manifest = JSON.parse(
  await readFile(join(pluginRoot, 'package.json'), 'utf8')
)
// Keep the workspace on its shared version. Flash upgrades the prebuilt plugin independently.
if (!/^\d+\.\d+\.\d+$/.test(manifest.pluginVersion))
  throw Error('Invalid plugin release version')
manifest.version = manifest.pluginVersion
delete manifest.pluginVersion
const fonts = new Set(
  ['fonts.json', ...fontFiles].map(file => 'static/cad-data/fonts/' + file)
)
manifest.files = manifest.files.flatMap(pattern => {
  const file = pattern.replace(/^dist\/package\//, '')
  return file === 'static/cad-data/fonts/**' ? [...fonts] : [file]
})
for (const [name, file] of Object.entries(manifest.exports)) {
  manifest.exports[name] = file.replace(/^\.\/dist\/package\//, './')
}

// 安装目录与归档共享同一布局。Flash 看到 build 脚本会尝试重编译预构建包。
delete manifest.scripts
delete manifest.devDependencies
for await (const file of glob(
  [
    'cordis.patch.yml',
    'wanwu.client.json',

    'locale/*.json',
    ...manifest.files.filter(file => file.startsWith('docs/')),
    'icon.svg'
  ],
  { cwd: pluginRoot }
)) {
  if (
    fixture &&
    file.replaceAll('\\', '/').startsWith('static/cad-data/fonts/')
  )
    continue
  const sourceFile = join(pluginRoot, file)
  if (!(await stat(sourceFile)).isFile()) continue
  const destination = join(installRoot, file)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(sourceFile, destination)
}
for await (const file of glob(['static/cad-data/templates/**', ...fonts], {cwd: resources})) {
  if (fixture && file.replaceAll('\\','/').startsWith('static/cad-data/fonts/')) continue
  const source = join(resources,file)
  if (!(await stat(source)).isFile()) continue
  const target = join(installRoot,file)
  await mkdir(dirname(target),{recursive:true})
  await copyFile(source,target)
}
// 保留编译产物供重复构建及 Worker 回归测试使用，发布清单只包含 viewer/dist。
await copyFile(
  join(installRoot, 'viewer/draft-file.js'),
  join(viewerOutput, 'draft-file.js')
)

// Workbench ownership must enumerate the actual files shipped in this build.
const shipped = new Set()
for await (const file of glob(manifest.files, { cwd: installRoot })) {
  if ((await stat(join(installRoot, file))).isFile())
    shipped.add(file.replaceAll('\\', '/'))
}
for (const file of manifest.files)
  if (!file.includes('*') && !shipped.has(file))
    throw Error('Missing package file: ' + file)
manifest.files = [...shipped].sort()
manifest.wanwu.capabilities.member[0].entries.files = manifest.files.filter(
  file => file !== 'cordis.patch.yml'
)
// Both layouts need a package.json: the host bundle reads the version at import
// time, and pack:universal only archives dist/package, never browser-test.
await writeFile(
  join(installRoot, 'package.json'),
  JSON.stringify(manifest, null, 2) + '\n'
)
