import { build } from 'esbuild'

// The DSH module loader expects a single classic script with a host-provided React.
await build({
  entryPoints: ['client.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  loader: { '.css': 'text' },
  charset: 'utf8',
  outfile: 'dist/package/client.js'
})

// Ship a single copy of each shared Host module. Separate bundles would
// duplicate AsyncLocalStorage and break workspace isolation across requests.
const shared = ['access','storage','limits','drawing-name','http','skills','versions','attachments']
await build({
  entryPoints: Object.fromEntries(shared.map(name=>[
    name==='attachments'?'attachment-reader':name,
    '../cad-workbench-core/src/dsh/host/'+name+'.ts'
  ])),
  platform:'node',format:'esm',target:'node24',outdir:'dist/package/host'
})
