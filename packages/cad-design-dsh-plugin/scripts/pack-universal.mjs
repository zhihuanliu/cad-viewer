import { execFileSync } from 'node:child_process'
import {
  constants,
  copyFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const installRoot = join(root, 'dist/package')
const manifestPath = join(installRoot, 'package.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const candidate = process.env.ET_CAD_CANDIDATE_VERSION
if (candidate) {
  if (!/^\d+\.\d+\.\d+-preview\.\d+$/.test(candidate))
    throw Error('Expected a preview version')
  manifest.version = candidate
}
const archiveName = `local-cad-design-dsh-plugin-${manifest.version}-universal.tgz`
const staging = mkdtempSync(join(tmpdir(), 'et-dsh-pack-'))

try {
  const packageDir = join(staging, 'package')
  mkdirSync(packageDir)
  const included = new Set(
    globSync(manifest.files, { cwd: installRoot }).map(file =>
      file.replaceAll('\\', '/')
    )
  )
  for (const file of manifest.files)
    if (!file.includes('*') && !included.has(file))
      throw Error('Missing package file: ' + file)
  for (const file of included) {
    const source = join(installRoot, file)
    if (!statSync(source).isFile()) continue
    if (
      [
        'gost.shx',
        'gost_common.ttf',
        'cs_gost2304.shx',
        'romrust.shx'
      ].includes(basename(file).toLowerCase())
    )
      throw Error('Site font cannot be bundled: ' + file)
    const output = join(packageDir, file)
    mkdirSync(dirname(output), { recursive: true })
    copyFileSync(source, output)
  }

  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  )

  const archive = join(staging, archiveName)
  execFileSync('tar', ['-czf', archive, '-C', staging, 'package'], {
    stdio: 'inherit'
  })
  const destination = join(root, archiveName)
  copyFileSync(archive, destination, constants.COPYFILE_EXCL)
  console.log(destination)
} finally {
  rmSync(staging, { recursive: true, force: true })
}
