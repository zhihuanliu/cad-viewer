import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

// Never package private fonts. Only register file identities tested with the
// DWG's STYLE table and its independent MTEXT overrides.
const faces = [
  [
    'cs_gost2304.shx',
    'cs_gost2304',
    30801,
    '29abb0cd5f7fec6cb1af27c713473aa25cefe80733031bbdd671561e47d3c6f5'
  ],
  [
    'gost.shx',
    'gost',
    27844,
    'd19dd9c25925111041ca4f86b1a5f168ec0ff89c8e41263398452bca46a80d27'
  ],
  [
    'romrust.shx',
    'romrust',
    4680,
    '7d9d132667f8ded1f45129b366f27c00498f4260cb07b4cda01ab2c327d369c0'
  ],
  [
    'gost_common.ttf',
    'GOST Common',
    135364,
    'be6947b5069faea669a3616320ba939292aa61be1188c3e19709c7929c617cd6'
  ]
] as const
const prefix = 'cad-data/fonts/'
const manifest = prefix + 'fonts.json'
type Entry = { file: string; name: string[]; type: string }

/** Load site-provided, licensed faces once per Host, leaving the packaged catalog untouched. */
export function acapSiteFonts(
  base: string,
  directory = process.env.ET_CAD_FONT_DIR ??
    (process.platform === 'linux' ? '/opt/et-cad-fonts' : undefined)
) {
  const files = new Map<string, Buffer>()
  const routes = new Set<string>([
    manifest,
    ...faces.map(([file]) => prefix + file)
  ])
  async function load(root: string) {
    const verified = await Promise.all(
      faces.map(async ([file, name, size, sha]) => {
        try {
          const path = join(root, file)
          const info = await lstat(path)
          if (info.isFile() && info.size === size) {
            const body = await readFile(path)
            if (createHash('sha256').update(body).digest('hex') === sha)
              return { file, name, body }
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        }
        console.warn('[et-dsh] Unverified font ignored', file)
      })
    )
    if (!verified.some(Boolean)) return
    const catalog: Entry[] = JSON.parse(
      await readFile(join(base, 'fonts/fonts.json'), 'utf8')
    )
    for (const face of verified) {
      if (!face) continue
      const { file, name, body } = face
      if (
        catalog.some(
          row =>
            row.file.toLowerCase() === file ||
            row.name.some(n => n.toLowerCase() === name.toLowerCase())
        )
      )
        continue
      catalog.push({
        file,
        name: [name],
        type: file.endsWith('.ttf') ? 'mesh' : 'shx'
      })
      files.set(prefix + file, body)
    }
    if (files.size) files.set(manifest, Buffer.from(JSON.stringify(catalog)))
  }
  let ready: Promise<void> | undefined
  return async (path: string) => {
    if (!directory || !isAbsolute(directory) || !routes.has(path)) return
    ready ??= load(directory).catch(() => {
      files.clear()
      console.warn('[et-dsh] Font catalog unavailable')
    })
    await ready
    return files.get(path)
  }
}
