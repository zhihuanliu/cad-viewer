import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
const root = resolve(process.env.FLASH_SOURCE || '../../../wanwu-dsh-flash')
const moduleUrl = file =>
  pathToFileURL(join(root, 'packages/plugin-protocol', file)).href
const { loadOrganizationBundle } = await import(moduleUrl('bundle.mjs'))
const { validateRelease } = await import(moduleUrl('validate-release.mjs'))
const { validPackageFile, maxPackageFiles } = await import(
  pathToFileURL(join(root, 'bundles/base/resource-unit/package-files.ts')).href
)
const { pluginVersion } = JSON.parse(readFileSync('package.json'))
const archive =
  'local-cad-review-dsh-plugin-' + pluginVersion + '-universal.tgz'
const dir = mkdtempSync(join(tmpdir(), 'cad-review-validation-'))
try {
  execFileSync('tar', ['-xzf', archive, '-C', dir])
  const { inspectNative } = await import(
    pathToFileURL(
      join(root, 'bundles/platform/bundle-catalog/native-import.mjs')
    ).href
  )
  const report = inspectNative(readFileSync(archive), dir)
  assert.ok(!report.chatSidebar)
  assert.equal(report.capabilities[0].kind, 'workbench')
  assert.equal(report.capabilities[0].entries.pages[0], 'cad-review')
  assert.equal(report.includedSkills?.length, 1)
  console.log('Flash upload', report.mode, report.includedSkills)
  const target = join(dir, 'package')
  const bundle = validateRelease(loadOrganizationBundle(target))
  assert.equal(bundle.chatSidebar, false)
  assert.equal(bundle.pages[0].navigationSlot, 'workbench.sidebar.workbenches')
  assert.ok(bundle.componentPlugins.has('drawing-review'))
  assert.equal(bundle.tools.length, 3)
  assert.equal(bundle.version, pluginVersion)
  const { files } = JSON.parse(readFileSync(join(target, 'package.json')))
  assert.ok(files.length <= maxPackageFiles)
  for (const f of files) {
    assert.ok(validPackageFile(f), f)
    assert.ok(statSync(join(target, f)).isFile())
  }
  const { apply } = await import(pathToFileURL(join(target, 'index.js')).href)
  const tools = [],
    skills = []
  apply({
    effect: f => f(),
    inject: (_, f) =>
      f({ effect: f => f(), skills: { register: s => skills.push(s.name) } }),
    on: () => {},
    webServer: { register: () => {} },
    tools: { register: t => tools.push(t.name) }
  })
  assert.deepEqual(skills, ['cad-drawing-review'])
  assert.deepEqual(tools.sort(), bundle.tools.map(t => t.name).sort())
  console.log(
    bundle.name,
    bundle.version,
    bundle.entryIds,
    tools,
    skills,
    files.length
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
