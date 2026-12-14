import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const installRoot = join(root, 'dist/package')
const manifestPath = join(installRoot, 'package.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const archiveName = `local-et-dsh-plugin-${manifest.version}-universal.tgz`
const staging = mkdtempSync(join(tmpdir(), 'et-dsh-pack-'))

try {
  const packageDir = join(staging, 'package')
  mkdirSync(packageDir)
  for (const file of globSync(manifest.files, { cwd: installRoot })) {
    const source = join(installRoot, file)
    if (!statSync(source).isFile()) continue
    const output = join(packageDir, file)
    mkdirSync(dirname(output), { recursive: true })
    copyFileSync(source, output)
  }

  copyFileSync(manifestPath, join(packageDir, 'package.json'))

  const archive = join(staging, archiveName)
  execFileSync('tar', ['-czf', archive, '-C', staging, 'package'], {
    stdio: 'inherit'
  })
  const destination = join(root, archiveName)
  copyFileSync(archive, destination)
  console.log(destination)
} finally {
  rmSync(staging, { recursive: true, force: true })
}
