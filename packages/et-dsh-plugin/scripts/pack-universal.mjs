import { execFileSync } from 'node:child_process'
import {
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
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const archiveName = `local-et-dsh-plugin-${manifest.version}-universal.tgz`
const staging = mkdtempSync(join(tmpdir(), 'et-dsh-pack-'))

try {
  const packageDir = join(staging, 'package')
  mkdirSync(packageDir)
  for (const file of globSync(manifest.files, { cwd: root })) {
    const source = join(root, file)
    if (!statSync(source).isFile()) continue
    const output = join(packageDir, file)
    mkdirSync(dirname(output), { recursive: true })
    copyFileSync(source, output)
  }

  // Flash 根据 build 脚本决定是否重编译。交付包只提供已构建的 Viewer。
  delete manifest.scripts
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  )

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
