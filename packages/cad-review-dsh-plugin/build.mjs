import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

import { build } from 'esbuild'
const require = createRequire(import.meta.url)
const out = resolve('dist/package')
if (!process.argv.includes('--host'))
  rmSync(out, { recursive: true, force: true })
const sdk = resolve(
  process.env.DSH_SOURCE || '../../../deepseek-harness',
  'packages/core/tools/src/schema.ts'
)
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  outfile: join(out, 'host/index.js'),
  plugins: [
    {
      name: 'dsh-schema',
      setup(b) {
        b.onResolve({ filter: /\/host\/sdk(?:\.js)?$/ }, () => ({ path: sdk }))
      }
    }
  ]
})
const hostEntry = './host/index.js'
writeFileSync(join(out, 'index.js'), `export * from '${hostEntry}'\n`)
await build({
  entryPoints: ['src/register.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  charset: 'utf8',
  outfile: join(out, 'client.js')
})
if (!process.argv.includes('--host')) await buildViewer()
else if (!readdirSync(out).includes('package.json'))
  writeFileSync(
    join(out, 'package.json'),
    JSON.stringify({
      name: manifest.name,
      type: 'module',
      version: manifest.pluginVersion
    })
  )
async function buildViewer() {
  const { build: vite } = await import('vite')
  const packages = [
    'cad-simple-viewer',
    'three-renderer',
    'cad-pdf-core',
    'pdf-renderer',
    'cad-script-core',
    'cad-svg-converter'
  ]

  await vite({
    root: resolve('viewer'),
    configFile: false,
    base: './',
    logLevel: 'warn',
    plugins: [
      {
        name: 'review-locale',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            id === '@mlightcad/mtext-renderer' &&
            importer
              ?.replaceAll('\\', '/')
              .endsWith('/three-renderer/src/renderer/AcTrMTextRenderer.ts')
          )
            return require.resolve('@local/cad-workbench-core/editor/text-renderer')
        },
        transform(code, id) {
          if (
            id
              .replaceAll('\\', '/')
              .endsWith('/cad-simple-viewer/src/i18n/index.ts')
          )
            return { code, moduleSideEffects: true }
        }
      }
    ],
    resolve: {
      alias: packages.map(name => ({
        find: new RegExp('^@mlightcad/' + name + '$'),
        replacement: resolve('..', name, 'src/index.ts')
      })),
      dedupe: ['three', '@mlightcad/data-model', '@mlightcad/mtext-renderer']
    },
    build: {
      outDir: join(out, 'viewer'),
      emptyOutDir: true,
      chunkSizeWarningLimit: 6000,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/@mlightcad/geometry-engine/')) return 'geometry'
          }
        },
        external:
          /^@mlightcad\/cad-(?:agent|google-drive|html|llm|onedrive|paddleocr|pdf|script|svg)-plugin\//
      }
    }
  })
  const assets = join(out, 'viewer/assets')
  mkdirSync(assets, { recursive: true })
  const dwg = resolve(
    dirname(require.resolve('@mlightcad/libredwg-converter')),
    '../dist'
  )
  for (const file of ['libredwg-parser-worker.js', 'libredwg-web.wasm'])
    cpSync(join(dwg, file), join(assets, file))
  const worker = 'mtext-renderer-worker.js'
  cpSync(
    join(dirname(require.resolve('@mlightcad/mtext-renderer')), worker),
    join(assets, worker)
  )
  const root = '../cad-workbench-core/static/cad-data/fonts'
  const catalog = JSON.parse(readFileSync(root + '/fonts.json', 'utf8'))
  const files = new Set(['fonts.json'])
  for (const { file, sliced } of catalog) {
    files.add(file)
    if (sliced) {
      files.add(sliced.manifest)
      for (let i = 0; i < sliced.count; i++)
        files.add(sliced.slices.replace('{nn}', String(i).padStart(2, '0')))
    }
  }
  for (const file of files) {
    if (
      !file ||
      file.includes('..') ||
      /[\\:%?#]/.test(file) ||
      file.startsWith('/')
    )
      throw Error('invalid font name')
    cpSync(join(root, file), join(out, 'viewer/cad-data/fonts', file))
  }
  for (const file of [
    'cordis.patch.yml',
    'wanwu.client.json',
    'skills',
    'icon.svg',
    'locale'
  ])
    cpSync(file, join(out, file), { recursive: true })
  manifest.version = manifest.pluginVersion
  delete manifest.scripts
  delete manifest.pluginVersion
  delete manifest.devDependencies
  for (const key in manifest.exports)
    manifest.exports[key] = manifest.exports[key].replace(
      './dist/package/',
      './'
    )
  manifest.files = readdirSync(out, { recursive: true })
    .filter(f => f !== 'package.json' && statSync(join(out, f)).isFile())
    .map(f => f.replaceAll('\\', '/'))
    .sort()
  manifest.wanwu.capabilities.member[0].entries.files = manifest.files.filter(
    f => f !== 'cordis.patch.yml'
  )
  writeFileSync(join(out, 'package.json'), JSON.stringify(manifest, null, 2))
  if (process.argv.includes('--pack')) {
    const archive =
      'local-cad-review-dsh-plugin-' + manifest.version + '-universal.tgz'
    execFileSync('tar', ['-czf', archive, '-C', 'dist', 'package'])
    console.log(archive)
  }
}
