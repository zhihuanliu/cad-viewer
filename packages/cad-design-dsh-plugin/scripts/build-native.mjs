import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, glob, lstat, mkdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import process from 'node:process'

import { build } from 'esbuild'

import { readBundledSkills } from '../dist/package/host/skills.js'

// Host tools and the test suite run without the viewer build.
await rm('dist/package/skills', { recursive: true, force: true })
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
for await (const file of glob(
  manifest.files
    .filter(file => file.startsWith('dist/package/skills/'))
    .map(file => file.slice('dist/package/'.length))
)) {
  for (const path of [dirname(file), file]) {
    if ((await lstat(path)).isSymbolicLink())
      throw Error('Unsupported skill link: ' + path)
  }
  const dest = resolve('dist/package', file)
  await mkdir(dirname(dest), { recursive: true })
  await copyFile(file, dest)
}

readBundledSkills(resolve('dist/package/skills'))

const interpreter =
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
const python =
  process.env.ET_CAD_BUILD_PYTHON ||
  process.env.ET_CAD_PYTHON ||
  (existsSync(resolve('python/.venv', interpreter)) &&
    resolve('python/.venv', interpreter)) ||
  (process.platform === 'win32' ? 'python.exe' : 'python3')
execFileSync(python, ['-I', '-B', 'python/build-runtime.py'], {
  stdio: 'inherit'
})

// The plugin profile has no access to the monorepo's workspace dependencies.
const moduleName = 'node:module'
const options = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: {
    js: `import { createRequire as nodeRequire } from '${moduleName}'; const require=nodeRequire(import.meta.url)`
  }
}
await build({
  ...options,
  entryPoints: ['worker/geometry.ts'],
  outfile: 'dist/package/host/geometry.js'
})
const sdk = resolve(
  process.env.DSH_SOURCE || '../../../deepseek-harness',
  'packages/core/tools/src/schema.ts'
)
const toolPackage = JSON.parse(
  readFileSync(resolve(sdk, '../../package.json'), 'utf8')
)
const supportedVersions = ['0.2.3-alpha.3', '0.3.0-rc.2']
if (!supportedVersions.includes(toolPackage.version))
  throw Error(
    `Found DSH tools ${toolPackage.version} at ${sdk}. Set DSH_SOURCE to a deepseek-harness checkout with tools ${supportedVersions.join(' or ')}.`
  )
await build({
  ...options,
  stdin: {
    contents: 'export {defineTool} from ' + JSON.stringify(sdk),
    resolveDir: process.cwd()
  },
  outfile: 'dist/package/host/sdk.js'
})
