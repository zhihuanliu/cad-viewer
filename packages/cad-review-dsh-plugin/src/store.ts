import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  conflict,
  forbidden,
  homeDir,
  invalid,
  notFound,
  readJson,
  sha256Hex,
  withMutationLock,
  writeBytesAtomically
} from '@local/cad-workbench-core/dsh/host/storage'
import type { FileAttachmentRef } from '@local/cad-workbench-core/dsh/host/types'
import { acapReviewFields, acapReviewAnswers } from './fields.js'
import {
  type AcApBox,
  acapBox,
  type AcApResult,
  type AcApScope,
  type AcApState
} from './model.js'
import { acapCheckOverlap } from './overlap.js'

interface Ledger extends AcApState {
  receipts?: Record<string, { digest: string; ids: string[] }>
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
const vectors = new Set([
  'start',
  'end',
  'position',
  'center',
  'scale',
  'normal'
])
const fields = new Set(['id', 'type', 'layer', 'bounds'])
function vector(value: unknown, vertex = false) {
  check(value && typeof value === 'object' && !Array.isArray(value))
  const point = value as Body
  const allowed = vertex
    ? ['x', 'y', 'z', 'bulge', 'startWidth', 'endWidth']
    : ['x', 'y', 'z']
  check(['x', 'y', 'z'].every(k => Number.isFinite(point[k])))
  check(
    Object.keys(point).every(
      k => allowed.includes(k) && Number.isFinite(point[k])
    )
  )
}
// The evidence contract mirrors acapGeometryInfo. Never forward arbitrary
// nested browser data to a tool or pretty-print it into an unbounded file.
function geometry(e: Body) {
  for (const [k, v] of Object.entries(e)) {
    if (fields.has(k)) continue
    if (vectors.has(k)) vector(v)
    else if (k === 'points') {
      check(Array.isArray(v) && v.length <= 64)
      for (const p of v) vector(p, true)
    } else if (k === 'text' || k === 'blockName')
      check(typeof v === 'string' && v.length <= 512)
    else if (k === 'vertices' || k === 'textLength')
      check(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0)
    else if (k === 'closed') check(typeof v === 'boolean')
    else if (k === 'pointCoordinates') check(v === 'WCS')
    else if (k === 'rotation' || k === 'elevation') check(Number.isFinite(v))
    else if (k === 'height' || k === 'radius')
      check(typeof v === 'number' && Number.isFinite(v) && v >= 0)
    else throw invalid('geometry')
  }
}
function validate(scope: AcApScope) {
  check(
    ['whole', 'objects', 'region'].includes(scope.kind) &&
      Number.isSafeInteger(scope.units) &&
      scope.units >= 0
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
        e.id.trim() &&
        e.id.length <= 128 &&
        !seen.has(e.id) &&
        typeof e.type === 'string' &&
        e.type.trim() &&
        e.type.length <= 128 &&
        typeof e.layer === 'string' &&
        e.layer.length <= 512
    )
    seen.add(e.id)
    geometry(e as unknown as Body)
    if (e.textLength !== undefined)
      check(e.text !== undefined && e.textLength >= e.text.length)
    if (e.vertices !== undefined)
      check(e.points !== undefined && e.vertices >= e.points.length)
    if (e.bounds !== undefined) check(acapBox(e.bounds))
    if (scope.bounds) check(acapBox(e.bounds) && inside(e.bounds, scope.bounds))
  }
}
function envelope(scope: AcApScope) {
  if (scope.kind !== 'whole') return scope.bounds
  let result: AcApBox | undefined
  for (const { bounds: b } of scope.entities) {
    if (!acapBox(b)) continue
    if (!result) result = [...b]
    else {
      result[0] = Math.min(result[0], b[0])
      result[1] = Math.min(result[1], b[1])
      result[2] = Math.max(result[2], b[2])
      result[3] = Math.max(result[3], b[3])
    }
  }
  return result
}
function locator(scope: AcApScope, allowed: AcApBox | undefined) {
  const objects = new Map(scope.entities.map(e => [e.id, e.bounds]))
  return (body: Body, maxObjects = 64) => {
    const { objectId, objectIds, bounds } = body
    if (objectIds !== undefined) {
      check(
        objectId === undefined &&
          bounds === undefined &&
          Array.isArray(objectIds) &&
          objectIds.length > 0 &&
          objectIds.length <= maxObjects &&
          new Set(objectIds).size === objectIds.length
      )
      const boxes = objectIds.map(id => {
        const box = objects.get(id)
        check(acapBox(box))
        return box
      })
      const extent: AcApBox = [
        Math.min(...boxes.map(b => b[0])),
        Math.min(...boxes.map(b => b[1])),
        Math.max(...boxes.map(b => b[2])),
        Math.max(...boxes.map(b => b[3]))
      ]
      return { objectIds, bounds: extent }
    }
    if (objectId !== undefined) {
      check(typeof objectId === 'string')
      const target = objects.get(objectId)
      check(acapBox(target) && bounds === undefined)
      return { objectId, bounds: target }
    }
    check(
      scope.kind !== 'objects' &&
        acapBox(bounds) &&
        allowed &&
        inside(bounds, allowed)
    )
    return { bounds }
  }
}
function prepare(scope: AcApScope) {
  const bounds = envelope(scope)
  let missing = 0,
    truncated = 0
  for (const e of scope.entities) {
    if (!e.bounds) missing++
    if (
      (e.textLength ?? 0) > (e.text?.length ?? 0) ||
      (e.vertices ?? 0) > (e.points?.length ?? 0)
    )
      truncated++
  }
  return {
    scope,
    bounds,
    truncated,
    unbounded: scope.kind === 'region' ? (scope.unbounded ?? 0) : missing,
    location: locator(scope, bounds)
  }
}
/** Share parsed evidence only for repeated calls in the same authorized turn. */
export interface AcApReviewCache {
  snapshot?: WeakRef<ReturnType<typeof prepare>>
}
function pageOf(scope: AcApScope, offset: number) {
  let end = offset,
    bytes = 2
  while (end < scope.entities.length && end - offset < 24) {
    const size =
      Buffer.byteLength(JSON.stringify(scope.entities[end])) +
      (end === offset ? 0 : 1)
    if (bytes + size > 32768) break
    bytes += size
    end++
  }
  check(end > offset || offset === scope.entities.length)
  return {
    entities: scope.entities.slice(offset, end),
    nextOffset: end < scope.entities.length ? end : undefined
  }
}
/** One Host ledger per authorized workspace and session. Quotes are immutable, stored separately from the poll response. */
export class AcApReviewStore {
  private root: string
  constructor(
    workspace: string,
    session: string,
    private owner: boolean,
    private verify: () => Promise<void>
  ) {
    this.root = join(
      homeDir(),
      'cad-review',
      sha256Hex(JSON.stringify([workspace, session]))
    )
  }
  private async read(): Promise<Ledger> {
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
  private drawing(s: Ledger, id: unknown) {
    const d = s.drawings.find(d => d.id === id)
    if (!d) throw notFound()
    if (d.path && !this.owner) throw forbidden()
    return d
  }
  async file(id: string) {
    return this.drawing(await this.read(), id)
  }
  async state(since: string | null): Promise<AcApState | undefined> {
    const s = await this.read()
    await this.verify()
    if (since === String(s.revision)) return
    const drawings = s.drawings
      .filter(d => this.owner || !d.path)
      .map(
        ({
          id,
          name,
          version,
          workspaceDrawingId,
          attachmentId,
          path,
          local
        }) => ({
          id,
          name,
          version,
          workspaceDrawingId,
          attachmentId:
            workspaceDrawingId || path || local ? undefined : attachmentId
        })
      )
    const visible = new Set(drawings.map(d => d.id))
    return {
      revision: s.revision,
      drawings,
      results: s.results.filter(r => visible.has(r.drawingId)),
      focus: s.focus && visible.has(s.focus.drawingId) ? s.focus : undefined
    }
  }
  private async update<T>(
    change: (s: Ledger) => { value: T; unchanged?: boolean }
  ) {
    return withMutationLock(this.root, async () => {
      const s = await this.read()
      const { value, unchanged } = change(s)
      await this.verify()
      if (unchanged) return value
      s.revision++
      await writeBytesAtomically(
        join(this.root, 'state.json'),
        Buffer.from(JSON.stringify(s))
      )
      return value
    })
  }
  async importFile(name: string, data: Buffer) {
    const attachmentId =
      'upload:' +
      createHash('sha256').update(name).update('\0').update(data).digest('hex')
    await this.verify()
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
  /** Review references an adopted version in place. Never copy or advance its history. */
  link(workspaceDrawingId: string, version: number, name: string) {
    return this.update(s => {
      const existing = s.drawings.find(
        d =>
          d.workspaceDrawingId === workspaceDrawingId && d.version === version
      )
      if (existing) return { value: { id: existing.id }, unchanged: true }
      const id = randomUUID()
      s.drawings.push({
        id,
        workspaceDrawingId,
        version,
        name,
        attachmentId: 'workspace:' + workspaceDrawingId + ':' + version
      })
      return { value: { id } }
    })
  }
  async localBytes(id: string, load?: () => Promise<Buffer>) {
    const file = join(this.root, sha256Hex(id) + '.cad')
    return withMutationLock(file, async () => {
      try {
        return await readFile(file)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || !load) throw e
        const data = await load()
        await this.verify()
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
      const seen = new Set(s.drawings.map(d => d.attachmentId))
      const versions = new Map<string, number>()
      for (const d of s.drawings)
        if (!d.workspaceDrawingId) versions.set(d.name.toLowerCase(), d.version)
      const initial = s.drawings.length
      for (const file of files) {
        if (seen.has(file.attachmentId)) continue
        seen.add(file.attachmentId)
        const key = file.name.toLowerCase()
        const version = (versions.get(key) ?? 0) + 1
        versions.set(key, version)
        s.drawings.push({ ...file, id: randomUUID(), version })
      }
      return { value: undefined, unchanged: initial === s.drawings.length }
    })
  }
  async quote(body: Body) {
    const { drawingId, kind, bounds, units, entities, unbounded } = body
    const scope = {
      drawingId,
      kind,
      bounds,
      units,
      entities,
      unbounded
    } as AcApScope
    validate(scope)
    await this.file(scope.drawingId)
    const ref = randomUUID()
    const bytes = Buffer.from(JSON.stringify(scope))
    await this.verify()
    await writeBytesAtomically(join(this.root, ref + '.json'), bytes)
    return { ref }
  }
  private async load(ref: string) {
    check(typeof ref === 'string' && /^[a-f0-9-]{36}$/.test(ref))
    const scope = await readJson(join(this.root, ref + '.json'))
    if (!scope) throw notFound()
    return scope as unknown as AcApScope
  }
  confirm(id: unknown, answers: unknown) {
    return this.update(s => {
      const item = s.results.find(r => r.id === id)
      if (!item) throw notFound()
      this.drawing(s, item.drawingId)
      const validated = acapReviewAnswers(item, answers)
      if (item.confirmedAt !== undefined) {
        if (JSON.stringify(item.answers) !== JSON.stringify(validated))
          throw conflict()
        return { value: item, unchanged: true }
      }
      item.answers = validated
      item.confirmedAt ??= Date.now()
      return { value: item }
    })
  }
  /** Manual imports and geometry checks have the same scope and location constraints as skills. */
  async review(ref: string, mode: 'overlap' | 'results', input: unknown) {
    const snapshot = prepare(await this.load(ref))
    await this.file(snapshot.scope.drawingId)
    if (mode === 'results')
      return this.publish(snapshot, ref, undefined, input, 'import')
    const { items, ...coverage } = acapCheckOverlap(snapshot.scope.entities)
    if (!items.length) {
      await this.verify()
      return { ...coverage, ids: [] }
    }
    const result = await this.publish(
      snapshot,
      ref,
      undefined,
      items,
      'geometry'
    )
    return { ...coverage, ...result }
  }
  async tool(
    name: string,
    ref: string,
    parentId: string | undefined,
    args: Body,
    callKey: string,
    cache: AcApReviewCache
  ) {
    const snapshot = cache.snapshot?.deref() ?? prepare(await this.load(ref))
    const { scope, bounds, truncated, unbounded, location } = snapshot
    const { drawingId } = scope
    const s = await this.read()
    const drawing = this.drawing(s, drawingId)
    cache.snapshot = new WeakRef(snapshot)
    const previous = s.results.find(r => r.id === parentId && r.ref === ref)
    check(parentId === undefined || previous)
    if (name === 'context') {
      const offset = args.offset ?? 0
      check(
        typeof offset === 'number' &&
          Number.isSafeInteger(offset) &&
          offset >= 0 &&
          offset <= scope.entities.length
      )
      const page = pageOf(scope, offset)
      await this.verify()
      return {
        drawing: drawing.name,
        workspaceDrawingId: drawing.workspaceDrawingId,
        version: drawing.version,
        ref,
        kind: scope.kind,
        unbounded,
        truncated,
        units: scope.units,
        bounds,
        previous,
        total: scope.entities.length,
        ...page
      }
    }
    if (name === 'locate') {
      const focus = { id: randomUUID(), drawingId, ...location(args) }
      return this.update(data => {
        data.focus = focus
        return { value: focus }
      })
    }
    check(name === 'publish')
    return this.publish(snapshot, ref, parentId, args.items, 'skill', callKey)
  }
  private publish(
    snapshot: ReturnType<typeof prepare>,
    ref: string,
    parentId: string | undefined,
    input: unknown,
    source: NonNullable<AcApResult['source']>,
    receipt?: string
  ) {
    const {
      scope: { drawingId },
      location
    } = snapshot
    check(
      Array.isArray(input) &&
        input.length > 0 &&
        input.length <= (source === 'geometry' ? 500 : 200)
    )
    const items: AcApResult[] = input.map((item: Body) => {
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
        ...location(item, source === 'geometry' ? 256 : 64),
        ...acapReviewFields(item),
        source,
        type: item.type === undefined ? undefined : label(item.type, 80),
        title: label(item.title, 160),
        reason: label(item.reason, 2000),
        status,
        actual: item.actual === undefined ? undefined : label(item.actual),
        expected:
          item.expected === undefined ? undefined : label(item.expected),
        createdAt: Date.now()
      }
    })
    const digest = sha256Hex(
      JSON.stringify(items.map(({ id: _id, createdAt: _at, ...item }) => item))
    )
    const callKey = receipt ?? source + ':' + digest
    return this.update(data => {
      const prior = data.receipts?.[callKey]
      if (prior) {
        if (prior.digest !== digest) throw conflict()
        return { value: { ids: prior.ids }, unchanged: true }
      }
      check(data.results.length + items.length <= 5000)
      data.results.push(...items)
      check(Buffer.byteLength(JSON.stringify(data.results)) <= 32 * 1024 * 1024)
      const ids = items.map(i => i.id)
      data.receipts ??= {}
      data.receipts[callKey] = { digest, ids }
      return { value: { ids } }
    })
  }
}
