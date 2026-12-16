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
