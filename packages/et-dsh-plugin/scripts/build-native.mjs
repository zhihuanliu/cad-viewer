import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'

import { build } from 'esbuild'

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
if (toolPackage.version !== '0.3.0-rc.2')
  throw Error('Expected DSH tools 0.3.0-rc.2 at ' + sdk)
await build({
  ...options,
  stdin: {
    contents: 'export {defineTool} from ' + JSON.stringify(sdk),
    resolveDir: process.cwd()
  },
  outfile: 'dist/package/host/sdk.js'
})
