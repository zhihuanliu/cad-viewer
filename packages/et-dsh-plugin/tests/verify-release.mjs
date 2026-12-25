/** Verify both delivery layouts with the target Flash installation's own APIs. */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const flash = resolve(process.env.WANWU_SOURCE ?? '../../../wanwu-dsh-flash')
const require = createRequire(join(flash, 'package.json'))
const dsh = createRequire(require.resolve('@deepseek-ai/dsh/package.json'))
const { Context } = require('@deepseek-ai/cordis')
const { SkillRegistry } = dsh('@deepseek-ai/dsh-skill')
const catalog = file =>
  import(pathToFileURL(join(flash, 'bundles/platform/bundle-catalog', file)))
const { inspectNative, unpackNative } = await catalog('native-import.mjs')
const { stageMemberBundle } = await catalog('member-bundle-files.mjs')
assert.ok(
  process.env.ET_CAD_PYTHON,
  'Set ET_CAD_PYTHON to the locked Python 3.12 interpreter'
)
const archive = readFileSync(process.argv[2])
const root = mkdtempSync(join(tmpdir(), 'et-release-'))
async function verifyHost(bundle, memberTools) {
  const { buildHostProfile } = await import(
    pathToFileURL(join(flash, 'bundles/platform/runtime-profile/profile.mjs'))
  )
  const { startHostRuntime } = await import(
    pathToFileURL(join(flash, 'test/support.mjs'))
  )
  const profile = buildHostProfile({
    publicUrl: 'http://workbench.test/dsh/',
    bridgeUrl: 'http://127.0.0.1',
    models: [],
    bundles: [bundle]
  })
  const policy = profile.patch[0].insert[0].config
  delete policy.hostConfig
  policy.memberTools = memberTools
  const cleanup = []
  try {
    const host = await startHostRuntime(
      { after: fn => cleanup.push(fn) },
      { home: join(root, 'live-home'), profile, statusToken: randomUUID() }
    )
    const login = await fetch(
      host.base + '/?token=' + encodeURIComponent(host.launchToken),
      { redirect: 'manual' }
    )
    assert.equal(login.status, 303)
    const cookie = login.headers
      .getSetCookie()
      .find(h => h.startsWith('dsh-auth-'))
      ?.split(';', 1)[0]
    assert.ok(cookie)
    const viewer = host.base + '/et-dsh/viewer/'
    const unsigned = await fetch(viewer, { redirect: 'manual' })
    assert.notEqual(unsigned.status, 200)
    await unsigned.body?.cancel()
    const html = await fetch(viewer, { headers: { cookie } })
    assert.equal(html.status, 200)
    const js = (await html.text()).match(
      /src="\.\/(assets\/index-[\w-]+\.js)"/
    )?.[1]
    assert.ok(js)
    for (const file of [
      js,
      'assets/libredwg-web.wasm',
      'cad-data/fonts/simsun.woff',
      'cad-data/fonts/hztxt.shx'
    ]) {
      const res = await fetch(viewer + file, {
        headers: { cookie, 'accept-encoding': 'gzip' }
      })
      assert.equal(res.status, 200, file)
      const disk = readFileSync(
        join(
          bundle.directory,
          file.startsWith('assets/') ? 'viewer/dist' : 'static',
          file
        )
      )
      assert.ok(Buffer.from(await res.arrayBuffer()).equals(disk), file)
    }
    console.log(
      'Authenticated Flash Host served exact JS, WASM and font bytes and denied anonymous access.'
    )
  } finally {
    for (const stop of cleanup) await stop()
  }
}
async function verify(directory, expected, useProxy = false) {
  assert.ok(
    !readdirSync(join(directory, 'static/cad-data')).includes('data'),
    'Sample drawings in package'
  )
  const files = readdirSync(join(directory, 'static/cad-data/fonts')).map(
    file => file.toLowerCase()
  )
  for (const file of [
    'gost.shx',
    'gost_common.ttf',
    'cs_gost2304.shx',
    'romrust.shx'
  ])
    assert.ok(!files.includes(file), 'Private font in package ' + file)
  const { apply } = await import(pathToFileURL(join(directory, 'index.js')))
  const ctx = new Context()
  await ctx.plugin(SkillRegistry)
  const tools = []
  const disposers = []
  try {
    apply({
      inject: (_, register) => register(ctx),
      effect: fn => disposers.push(fn()),
      on() {},
      webServer: { register() {} },
      tools: { register: tool => tools.push(tool.name) }
    })
    assert.deepEqual(tools.sort(), expected)
    execFileSync(process.execPath, ['python/check-host.mjs', directory], {
      stdio: 'inherit'
    })
    if (process.env.ET_RELEASE_BROWSER === '1') {
      execFileSync(process.execPath, ['tests/probe-dwg.mjs'], {
        stdio: 'inherit',
        env: {
          ...process.env,
          ET_RELEASE_ROOT: directory,
          ET_RELEASE_PROXY: useProxy
            ? join(flash, 'apps/gateway/proxy.mjs')
            : ''
        }
      })
    }
    for (const name of [
      'et-cad-review',
      'et-drawing-review',
      'dxf-subdrawing-splitter'
    ]) {
      const skill = await ctx.skills.get(name)
      assert.ok(skill?.invocation.modelInvocable, name)
      assert.ok(
        skill.content.includes(
          name === 'et-drawing-review'
            ? 'et_cad_review_publish'
            : 'et_cad_split'
        )
      )
      assert.equal(skill.resourceBase.path, join(directory, 'skills', name))
    }
    execFileSync(
      process.execPath,
      [
        '--test',
        '--test-name-pattern=read-only CAD turn|quoted point supports|manufacturing queries|compressed manual saves',
        'tests/native.test.mjs'
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          ET_TEST_PLUGIN_ROOT: directory,
          DSH_HOME: join(root, 'home')
        }
      }
    )
  } finally {
    for (const dispose of disposers.reverse())
      if (typeof dispose === 'function') dispose()
    await ctx.fiber.dispose()
  }
}
try {
  const review = inspectNative(archive, join(root, 'catalog'))
  assert.equal(review.chatSidebar, false)
  const local = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.deepEqual(review.runtime, local.wanwu.runtimeRequirements)
  assert.deepEqual(review.includedSkills.map(s => s.name).sort(), [
    'dxf-subdrawing-splitter',
    'et-cad-review',
    'et-drawing-review'
  ])
  const [extension] = review.capabilities
  assert.equal(extension.kind, 'workbench')
  assert.deepEqual(extension.entries.pages, ['et-workbench'])
  const expected = extension.entries.tools.slice().sort()
  assert.equal(expected.length, 9)
  assert.deepEqual(
    extension.attachedTools
      .filter(tool => tool.sensitive)
      .map(tool => tool.name)
      .sort(),
    [
      'et_cad_propose_changes',
      'et_cad_review_locate',
      'et_cad_review_publish',
      'et_cad_split'
    ]
  )
  const native = mkdtempSync(join(root, 'native-'))
  unpackNative(archive, native)
  await verify(native, expected)
  const installed = inspectNative(
    archive,
    join(root, 'catalog'),
    undefined,
    review
  )
  const restored = inspectNative(
    archive,
    join(root, 'catalog'),
    undefined,
    review
  )
  assert.equal(restored.directory, installed.directory)
  const artifact = stageMemberBundle(
    installed,
    [{ capabilityId: extension.id }],
    join(root, 'members')
  )
  const member = JSON.parse(
    readFileSync(join(artifact.directory, 'package.json'), 'utf8')
  )
  assert.ok(member.files.includes('runtime/modules.zip'))
  // Exercise the actual member files even on runners that cannot create Host links.
  await verify(artifact.directory, expected, true)
  const entry = join(installed.directory, 'index.js')
  const original = readFileSync(entry)
  try {
    writeFileSync(entry, 'changed')
    assert.throws(() =>
      inspectNative(archive, join(root, 'catalog'), undefined, review)
    )
  } finally {
    writeFileSync(entry, original)
  }
  console.log(
    'Verified native and staged member packages, tools, skills and tamper rejection.'
  )
  const memberTools = [
    {
      packageName: review.name,
      version: review.version,
      capabilityId: extension.id,
      digest: review.projection
    }
  ]
  if (process.env.ET_VERIFY_HOST === '1')
    await verifyHost({ ...installed, ...artifact }, memberTools)
  const profile = {
    packages: [],
    bundles: [{ ...artifact, name: review.name }],
    patch: [{ insert: [{ id: 'phase-one-policy', config: { memberTools } }] }]
  }
  const home = join(root, 'profile-home')
  execFileSync(
    process.execPath,
    [join(flash, 'apps/host-runtime/prepare-profile.mjs')],
    {
      env: {
        ...process.env,
        DSH_HOME: home,
        WANWU_PROFILE_NAME: 'cad-check',
        WANWU_NATIVE_PROFILE: JSON.stringify(profile)
      }
    }
  )
  const linked = join(home, 'profiles/cad-check/node_modules', review.name)
  assert.equal(realpathSync(linked), realpathSync(artifact.directory))
  console.log(
    JSON.stringify({
      version: review.version,
      sha256: review.sha256,
      tools: expected,
      skills: 3,
      artifact: artifact.artifactDigest
    })
  )
} finally {
  rmSync(root, { force: true, recursive: true })
}
