import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  homeDir,
  invalid,
  notFound,
  readJson,
  sha256Hex,
  withMutationLock,
  writeBytesAtomically,
  writeJsonAtomically
} from '../../et-dsh-plugin/host/storage.js'
import type { FileAttachmentRef } from '../../et-dsh-plugin/host/types.js'
import {
  type AcApBox,
  acapBox,
  type AcApResult,
  type AcApScope,
  type AcApState
} from './model.js'

interface Ledger extends AcApState {
  drawings: (AcApState['drawings'][number] & {
    attachmentId: string
    path?: string
    local?: boolean
    bytes?: number
  })[]
}
type Body = Record<string, unknown>
function check(value: unknown): asserts value {
  if (!value) throw invalid('invalid-review')
}
function label(value: unknown, max = 512) {
  check(typeof value === 'string' && value.trim() && value.length <= max)
  return value.trim()
}
function inside(b: AcApBox, a: AcApBox) {
  return b[0] >= a[0] && b[1] >= a[1] && b[2] <= a[2] && b[3] <= a[3]
}
function validate(scope: AcApScope) {
  check(
    ['whole', 'objects', 'region'].includes(scope.kind) &&
      Number.isInteger(scope.units)
  )
  check(
    scope.unbounded === undefined ||
      (Number.isSafeInteger(scope.unbounded) && scope.unbounded >= 0)
  )
  check(Array.isArray(scope.entities) && scope.entities.length <= 100000)
  check(scope.kind !== 'objects' || scope.entities.length)
  check(
    scope.kind === 'region'
      ? acapBox(scope.bounds) &&
          scope.bounds[0] < scope.bounds[2] &&
          scope.bounds[1] < scope.bounds[3]
      : scope.bounds === undefined
  )
  const seen = new Set<string>()
  for (const e of scope.entities) {
    check(
      e &&
        typeof e.id === 'string' &&
        e.id.length &&
        e.id.length <= 128 &&
        !seen.has(e.id) &&
        typeof e.type === 'string' &&
        typeof e.layer === 'string'
    )
    seen.add(e.id)
    if (e.bounds !== undefined) check(acapBox(e.bounds))
    if (scope.bounds) check(acapBox(e.bounds) && inside(e.bounds, scope.bounds))
  }
}
function location(scope: AcApScope, body: Body) {
  const { objectId, bounds } = body
  if (objectId !== undefined) {
    const target = scope.entities.find(e => e.id === objectId)
    check(target && acapBox(target.bounds) && bounds === undefined)
    return { objectId: target.id, bounds: target.bounds }
  }
  check(
    scope.kind !== 'objects' &&
      acapBox(bounds) &&
      (!scope.bounds || inside(bounds, scope.bounds))
  )
  return { bounds }
}
/** One Host ledger per authorized workspace and session. Quotes are immutable, stored separately from the poll response. */
export class AcApReviewStore {
  private root: string
  constructor(workspace: string, session: string) {
    this.root = join(
      homeDir(),
      'cad-review',
      sha256Hex(JSON.stringify([workspace, session]))
    )
  }
  async read(): Promise<Ledger> {
    return (
      ((await readJson(
        join(this.root, 'state.json')
      )) as unknown as Ledger | null) ?? {
        revision: 0,
        drawings: [],
        results: []
      }
    )
  }
  async update<T>(change: (s: Ledger) => T, verify?: () => Promise<void>) {
    return withMutationLock(this.root, async () => {
      const s = await this.read()
      await verify?.()
      const result = change(s)
      s.revision++
      await writeJsonAtomically(join(this.root, 'state.json'), s)
      return result
    })
  }
  async importFile(name: string, data: Buffer) {
    const attachmentId =
      'upload:' +
      createHash('sha256').update(name).update('\0').update(data).digest('hex')
    await writeBytesAtomically(
      join(this.root, sha256Hex(attachmentId) + '.cad'),
      data
    )
    await this.add([{ name, attachmentId, bytes: data.length, local: true }])
    const drawing = (await this.read()).drawings.find(
      d => d.attachmentId === attachmentId
    )!
    return { id: drawing.id }
  }
  async localBytes(id: string, load?: () => Promise<Buffer>) {
    const file = join(this.root, sha256Hex(id) + '.cad')
    return withMutationLock(file, async () => {
      try {
        return await readFile(file)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || !load) throw e
        const data = await load()
        await writeBytesAtomically(file, data)
        return data
      }
    })
  }
  async add(files: (FileAttachmentRef & { local?: boolean })[]) {
    const existing = new Set(
      (await this.read()).drawings.map(d => d.attachmentId)
    )
    if (files.every(f => existing.has(f.attachmentId))) return
    return this.update(s => {
      for (const file of files) {
        if (s.drawings.some(d => d.attachmentId === file.attachmentId)) continue
        const version =
          s.drawings.filter(
            d => d.name.toLowerCase() === file.name.toLowerCase()
          ).length + 1
        s.drawings.push({ ...file, id: randomUUID(), version })
      }
    })
  }
  async quote(body: Body) {
    const scope = body as unknown as AcApScope
    validate(scope)
    check((await this.read()).drawings.some(d => d.id === scope.drawingId))
    const ref = randomUUID()
    await writeJsonAtomically(join(this.root, ref + '.json'), scope)
    return { ref }
  }
  async load(ref: string) {
    check(/^[a-f0-9-]{36}$/.test(ref))
    const scope = await readJson(join(this.root, ref + '.json'))
    if (!scope) throw notFound()
    return scope as unknown as AcApScope
  }
  confirm(id: unknown) {
    return this.update(s => {
      const item = s.results.find(r => r.id === id)
      if (!item) throw notFound()
      item.confirmedAt ??= Date.now()
      return item
    })
  }
  async tool(
    name: string,
    ref: string,
    parentId: string | undefined,
    args: Body,
    verify: () => Promise<void>
  ) {
    const scope = await this.load(ref)
    const { drawingId } = scope
    const s = await this.read()
    const drawing = s.drawings.find(d => d.id === drawingId)
    const previous = s.results.find(r => r.id === parentId && r.ref === ref)
    check(drawing && (!parentId || previous))
    if (name === 'context') {
      const offset = args.offset ?? 0
      check(
        typeof offset === 'number' &&
          Number.isSafeInteger(offset) &&
          offset >= 0 &&
          offset <= scope.entities.length
      )
      const end = offset + 24
      await verify()
      return {
        drawing: drawing.name,
        version: drawing.version,
        ref,
        kind: scope.kind,
        unbounded: scope.unbounded ?? 0,
        units: scope.units,
        bounds: scope.bounds,
        previous,
        total: scope.entities.length,
        entities: scope.entities.slice(offset, end),
        nextOffset: end < scope.entities.length ? end : undefined
      }
    }
    if (name === 'locate') {
      const focus = { id: randomUUID(), drawingId, ...location(scope, args) }
      return this.update(data => (data.focus = focus), verify)
    }
    check(
      name === 'publish' &&
        Array.isArray(args.items) &&
        args.items.length > 0 &&
        args.items.length <= 200
    )
    const items: AcApResult[] = args.items.map((item: Body) => {
      check(item && typeof item === 'object')
      const { status } = item
      check(
        status === 'consistent' ||
          status === 'difference' ||
          status === 'unknown'
      )
      return {
        id: randomUUID(),
        ref,
        drawingId,
        parentId,
        ...location(scope, item),
        title: label(item.title, 160),
        reason: label(item.reason, 2000),
        status,
        actual: item.actual === undefined ? undefined : label(item.actual),
        expected:
          item.expected === undefined ? undefined : label(item.expected),
        createdAt: Date.now()
      }
    })
    return this.update(data => {
      check(data.results.length + items.length <= 5000)
      data.results.push(...items)
      return { ids: items.map(i => i.id) }
    }, verify)
  }
}
