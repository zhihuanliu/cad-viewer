import { randomUUID } from 'node:crypto'

import { authorize, workspaceOf } from './access.js'
import { AcApWorker } from './compute.js'
import { acapMaxSnapshotBytes } from './limits.js'
import { acapQuotes } from './quotes.js'
import { defineTool } from './sdk.js'
import { acapSplitPlan, acapSplitSnapshot } from './split.js'
import {
  conflict,
  dataDir,
  drawingFilePath,
  forbidden,
  inWorkspace,
  readJson,
  sha256Hex,
  withMutationLock,
  writeJsonAtomically
} from './storage.js'
import type {
  DshHostContext,
  HostSession,
  HostSessionEvent,
  Peer
} from './types.js'
import {
  type AcApEditScope,
  acapHasCopyReceipt,
  acapMutateTask,
  acapReviewCandidate,
  acapTaskSnapshot,
  addCandidate,
  type ChangeGroup,
  getDrawing,
  getTask
} from './vault.js'

type Task = Awaited<ReturnType<typeof getTask>>
type Body = Record<string, unknown>
import type { AcApReviewResult } from './review.js'
interface ReviewRef {
  fingerprint: string
  resultId?: string
}
interface Turn {
  review?: ReviewRef
  quotes?: ReturnType<typeof acapQuotes>
  scope?: AcApEditScope
  binding?: string
  session: HostSession
  number: number
  token: string
  readOnly?: boolean
  taskId?: string
  workspace?: string
  drawingId?: string
  key?: string
  timeout?: ReturnType<typeof setTimeout>
  peer?: Peer
  accessTimer?: ReturnType<typeof setTimeout>
  worker?: AcApWorker
  candidate?: string
  abort: AbortController
  ready?: Promise<void>
  capture?: { id: string; resolve: (png?: string) => void }
}
const objectIds = { type: 'array', items: { type: 'string' } }
const changes = {
  type: 'array',
  required: true,
  items: { type: 'json' },
  description:
    'Independent groups {groupId,intent,ops:[{op,objectIds,...}]}. move dx/dy, rotate center/angleDeg, erase, setLayer layer, add type line/circle/rectangle/polyline/point/text with data {start,end}/{center,radius}/{corner1,corner2}/{points,closed}/{position}/{position,text,height}. Points {x,y,z?}.'
}
const units = {
  type: 'integer',
  required: true,
  description:
    'INSUNITS code returned by get_context. Coordinates in drawing units.'
}
const tools: Record<string, [string, Body]> = {
  review_publish: [
    'Append up to 50 evidence-backed findings to this cad-review/v1 snapshot. Each requires name, type, conclusion (difference, consistent or unknown), description, basis, and objectIds or bboxWcs. Optional actual and expected strings. Do not infer passes from coverage.',
    { results: { type: 'array', required: true, items: { type: 'json' } } }
  ],
  review_locate: [
    'Focus a published result on this cad-review/v1 drawing using its resultId.',
    { resultId: { type: 'string', required: true } }
  ],
  get_context: [
    'Read the current CAD task, targets, WCS drawing units, layers and protections. Use the taskId from cad-review/v1, cad-context/v1 or cad-task/v1. Pass nextOffset as offset until absent, combining refs, rectangles, locked and layers across pages before planning any edits. For explicit edits validate then propose_changes if canPropose is true.',
    { offset: { type: 'integer' } }
  ],
  query: [
    'Query model-space entities. groupBy type/layer/block/diameter returns groups of exact keys and counts, block counts top-level INSERTs only, diameter counts circles only (not necessarily holes). Use diameter with optional absolute tolerance in drawing units to filter circles. Page through geometry or groups using nextOffset as offset until absent. For detailsOmitted, query one ID or set detailOffset: 0. bboxWcs is [xmin,ymin,xmax,ymax]. When partial is true, report unlocatedCount separately and do not claim complete counts. Never infer coordinates for boundsUnavailable items.',
    {
      objectIds,
      type: { type: 'string' },
      layer: { type: 'string' },
      groupBy: { type: 'string' },
      diameter: { type: 'number' },
      tolerance: { type: 'number' },
      detailOffset: {
        type: 'integer',
        description:
          'First polyline vertex or text character for each returned object. Pages contain up to 64 vertices or 512 characters.'
      },
      offset: { type: 'integer' },
      limit: { type: 'integer' },
      bboxWcs: { type: 'array', items: { type: 'number' } }
    }
  ],
  measure: [
    'Measure a line, circle or closed polyline, bounding box overlap of two objects (also WCS centerDistance for two circles), or distance between two WCS points.',
    { objectIds, points: { type: 'array', items: { type: 'json' } } }
  ],
  capture: [
    'Only when necessary for visual analysis, request the matching live target selection. Continue with geometry if unavailable.',
    {}
  ],
  validate: [
    'Simulate all changes. changedCount counts all affected objects. If diffTruncated, inspect smaller groups for full details before proposing.',
    { changes, units }
  ],
  split: [
    'Extract DXF from the current verified CAD snapshot with the bundled dxf-subdrawing-splitter skill. For a quoted area use mode rectangle and its quoteId. For whole drawing use analyze first, then keyword only after user confirmation. Never pass file paths. Returns workspace-relative outputs.',
    {
      mode: { type: 'string', required: true },
      quoteId: { type: 'string' },
      keyword: { type: 'string' },
      maxDim: { type: 'number' }
    }
  ],
  propose_changes: [
    'Main agent only. Request approval and submit a validated proposal for designer review. Report pending confirmation, never claim applied or saved.',
    { changes, units, summary: { type: 'string', required: true } }
  ]
}
function validateRef(value: unknown) {
  if (!value || typeof value !== 'object') throw forbidden()
  const { objectIds, bboxWcs, pointWcs } = value as Body
  if ([objectIds, bboxWcs, pointWcs].filter(v => v !== undefined).length !== 1)
    throw forbidden()
  if (
    Array.isArray(objectIds) &&
    objectIds.length &&
    objectIds.length <= 200 &&
    objectIds.every(id => typeof id === 'string' && id.length > 0)
  )
    return
  if (
    Array.isArray(bboxWcs) &&
    bboxWcs.length === 4 &&
    bboxWcs.every(Number.isFinite) &&
    bboxWcs[0] < bboxWcs[2] &&
    bboxWcs[1] < bboxWcs[3]
  )
    return
  if (
    Array.isArray(pointWcs) &&
    pointWcs.length === 2 &&
    pointWcs.every(Number.isFinite)
  )
    return
  throw forbidden()
}
function keyOf(drawing: string) {
  return dataDir() + '/' + drawing
}
function headFile(drawing: string, session: string) {
  return drawingFilePath(drawing) + '.' + sha256Hex(session) + '.draft'
}
async function head(drawing: string, version: number, session: string) {
  const record = await readJson(headFile(drawing, session))
  return record?.version === version ? record : undefined
}
function references(content: unknown) {
  const reviews: (ReviewRef & { taskId: string })[] = []
  const ids = new Set<string>(),
    reads = new Set<string>()
  if (Array.isArray(content))
    for (const block of content) {
      if (block?.type !== 'text' || typeof block.text !== 'string') continue
      for (const line of block.text.split(/\r?\n/)) {
        try {
          const ref = JSON.parse(line.replace(/^> /, ''))
          if (/^t-[a-f0-9]{12}$/.test(ref?.taskId)) {
            if (ref.type === 'cad-review/v1') reviews.push(ref)
            if (ref.type === 'cad-task/v1') ids.add(ref.taskId)
            if (ref.type === 'cad-context/v1') reads.add(ref.taskId)
          }
        } catch {
          /* Plain user instructions. */
        }
      }
    }
  if (reviews.length) {
    const review = reviews[0]
    return {
      ids:
        reviews.length === 1 && !ids.size && !reads.size ? [review.taskId] : [],
      review,
      readOnly: true
    }
  }
  return {
    review: undefined,
    ids: ids.size && reads.size ? [] : [...ids, ...reads],
    readOnly: !ids.size
  }
}
function binding(task: Task) {
  return sha256Hex(
    JSON.stringify([
      task.snapshotHash,
      task.draftRevision,
      task.refs,
      task.lockedObjectIds,
      task.editScope
    ])
  )
}

/** Coordinates turn ownership and short review leases within one Host. */
export class AcApTurns {
  private splitting = false
  private turns = new Map<string, Turn>()
  private locks = new Map<string, Turn>()
  private claims = new Map<string, { expires: number; digest: string }>()
  constructor(private ctx: DshHostContext) {
    if (!ctx.tools) return
    ctx.on('session/event', (session: HostSession, event: HostSessionEvent) =>
      this.observe(session, event)
    )
    ctx.on(
      'agent/disposed',
      ({ agent }: { agent: { session: HostSession } }) => {
        const t = this.turns.get(agent.session.id)
        if (t?.session === agent.session) this.end(t, false)
      }
    )
    ctx.effect(() => () => {
      for (const t of this.turns.values()) this.end(t, false)
      this.claims.clear()
    })
    for (const [name, [description, parameters]] of Object.entries(tools)) {
      const tool = defineTool({
        name: 'et_cad_' + name,
        description,
        parameters: {
          taskId: { type: 'string', required: true },
          ...parameters
        },
        output: {
          schema: { type: 'json' },
          render: (_, value) =>
            value && typeof value === 'object' && 'attachment' in value
              ? [{ type: 'image', attachment: value.attachment }]
              : [{ type: 'text', text: JSON.stringify(value) }]
        },
        execute: async (args, exec) => {
          const agent = exec.agent
          if (
            !agent ||
            Object.keys(args).some(
              k => k !== 'taskId' && !Object.hasOwn(parameters, k)
            )
          )
            throw forbidden()
          const session = agent.session
          const child = session.header?.origin === 'subagent'
          const t = this.turns.get(
            child ? (session.header?.parentSession ?? '') : session.id
          )
          if (
            !t ||
            (!child && t.session !== session) ||
            !t.ready ||
            t.taskId !== args.taskId ||
            ((child || (t.readOnly && !t.quotes?.length)) &&
              name === 'propose_changes')
          )
            throw Error(
              'Send a fresh CAD task from the sidebar in this session.'
            )
          await t.ready
          const signal = AbortSignal.any([exec.signal, t.abort.signal])
          signal.throwIfAborted()
          const workspace = await this.verifyAccess(t)
          if (child && (await workspaceOf(ctx, session.id)) !== t.workspace)
            throw forbidden()
          if (
            t.review &&
            ['split', 'validate', 'propose_changes'].includes(name)
          )
            throw forbidden()
          if (name === 'review_publish' || name === 'review_locate') {
            const ref = t.review
            if (!ref || child || (ref.resultId && name === 'review_publish'))
              throw forbidden()
            await this.verifyAccess(t, true)
            const rows =
              name === 'review_publish'
                ? ((await t.worker!.run(name, args, signal)).results as Omit<
                    AcApReviewResult,
                    'id'
                  >[])
                : undefined
            return inWorkspace(workspace, () =>
              acapMutateTask(t.taskId!, async task => {
                await this.verifyAccess(t, true)
                signal.throwIfAborted()
                const review = task.review
                if (
                  !review ||
                  !task.readOnly ||
                  task.sessionId !== session.id ||
                  task.snapshotHash !== ref.fingerprint
                )
                  throw forbidden()
                if (!rows) {
                  const result = review.results.find(
                    r => r.id === args.resultId
                  )
                  if (!result) throw forbidden()
                  review.focus = {
                    resultId: result.id,
                    revision: (review.focus?.revision ?? 0) + 1
                  }
                  return { resultId: result.id }
                }
                // Content-addressed within this snapshot so a retried batch cannot duplicate results.
                const ids = rows.map(
                  r => 's' + sha256Hex(JSON.stringify(r)).slice(0, 24)
                )
                const seen = new Set(review.results.map(r => r.id))
                rows.forEach((row, i) => {
                  if (seen.has(ids[i])) return
                  review.results.push({ ...row, id: ids[i] })
                  seen.add(ids[i])
                })
                if (
                  review.results.length > 1000 ||
                  Buffer.byteLength(JSON.stringify(review)) > 2 * 1024 * 1024
                )
                  throw conflict('review-limit')
                return { ids }
              })
            )
          }
          if (name === 'split') {
            if (child) throw forbidden()
            const plan = acapSplitPlan(args, t.quotes ?? [])
            const writing = plan.mode !== 'analyze'
            const check = async () => {
              const scope = await authorize(ctx, t.peer, session.id, writing)
              if (scope.workspaceId !== workspace || !scope.workspaceRoot)
                throw forbidden()
              await this.check(t.taskId!, session.id)
              return scope.workspaceRoot
            }
            return inWorkspace(workspace, async () => {
              const task = await this.check(t.taskId!, session.id)
              const root = await check()
              if (
                writing &&
                (await ctx.get?.('approval')?.request({
                  agent,
                  toolName: 'et_cad_split',
                  callId: exec.callId,
                  signal,
                  reason: JSON.stringify({
                    drawing: task.name,
                    version: task.baselineVersion,
                    mode: plan.mode,
                    bbox: plan.box,
                    keyword: args.keyword,
                    output: 'cad-split-*/'
                  })
                })) !== 'allowed-once'
              )
                throw forbidden()
              if ((await check()) !== root) throw forbidden()
              signal.throwIfAborted()
              if (this.splitting) throw Error('A CAD split is already running')
              this.splitting = true
              try {
                return await acapSplitSnapshot(
                  plan,
                  {
                    taskId: task.taskId,
                    drawingId: task.drawingId,
                    baselineVersion: task.baselineVersion,
                    fingerprint: task.snapshotHash!
                  },
                  await acapTaskSnapshot(task.taskId, session.id),
                  signal,
                  check,
                  t.worker
                )
              } finally {
                this.splitting = false
              }
            })
          }
          let simulation: Body | undefined
          if (name === 'propose_changes') {
            if (!t.scope) throw forbidden()
            args = structuredClone(args)
            await this.verifyAccess(t, true)
            const checkScope = async () => {
              const current = await this.check(t.taskId!, t.session.id)
              if (current.readOnly || binding(current) !== t.binding)
                throw conflict()
            }
            await inWorkspace(workspace, checkScope)
            if (
              typeof args.summary !== 'string' ||
              !args.summary.trim() ||
              args.summary.length > 500
            )
              throw Error('invalid-summary')
            // Validate the exact payload before asking for approval, without a quote lock.
            simulation = await t.worker!.run(name, args, signal)
            signal.throwIfAborted()
            await inWorkspace(workspace, checkScope)
            if (
              (await ctx.get?.('approval')?.request({
                agent,
                toolName: 'et_cad_' + name,
                callId: exec.callId,
                reason: args.summary,
                signal
              })) !== 'allowed-once'
            )
              throw forbidden()
          }
          return inWorkspace(workspace, async () => {
            await this.verifyAccess(t)
            signal.throwIfAborted()
            // A quote holds no drawing lock during queries or approval.
            if (name === 'propose_changes' && t.readOnly) {
              await withMutationLock('native:' + t.drawingId, async () => {
                await this.verifyAccess(t, true)
                const current = await this.check(t.taskId!, t.session.id)
                if (current.readOnly || binding(current) !== t.binding)
                  throw conflict()
                signal.throwIfAborted()
                this.free(current.drawingId)
                this.locks.set(t.key!, t)
                t.readOnly = false
              })
            }
            const task = await this.check(t.taskId!, t.session.id)
            if (!t.readOnly && this.locks.get(t.key!) !== t) throw conflict()
            if (
              name === 'validate' &&
              (!t.scope || binding(task) !== t.binding)
            )
              throw conflict()
            if (name === 'capture')
              return t.readOnly ? { available: false } : this.capture(t, signal)
            if (name === 'get_context') {
              // Include the submitted rectangles in the same page budget as geometry.
              args = {
                ...args,
                rectangles: t.quotes
                  ?.filter(q => q.bboxWcs)
                  .map(q => ({
                    quoteId: q.quoteId,
                    number: q.number,
                    bboxWcs: q.bboxWcs
                  }))
              }
            }
            const result =
              simulation ?? (await t.worker!.run(name, args, signal))
            await this.verifyAccess(t)
            signal.throwIfAborted()
            if (name === 'propose_changes') {
              if (!t.scope || binding(task) !== t.binding) throw conflict()
              const candidate = await addCandidate({
                taskId: task.taskId,
                sessionId: task.sessionId,
                source: 'structured',
                changes: args.changes as ChangeGroup[],
                summary: String(args.summary),
                native: { turn: t.number, validation: result, scope: t.scope }
              })
              signal.throwIfAborted()
              t.candidate = candidate.candidateId
              return {
                candidateId: t.candidate,
                summary: candidate.summary,
                status: 'pending-designer-confirmation'
              }
            }
            if (name === 'get_context')
              return {
                ...(result as object),
                drawingId: task.drawingId,
                baselineVersion: task.baselineVersion,
                fingerprint: task.snapshotHash,
                ...(t.review && task.review
                  ? {
                      review: {
                        checked: task.review.checked,
                        total: task.review.total,
                        omitted: task.review.omitted,
                        count: task.review.results.length,
                        ...(t.review.resultId
                          ? {
                              selected: task.review.results.find(
                                r => r.id === t.review!.resultId
                              )
                            }
                          : {})
                      }
                    }
                  : {}),
                canPropose:
                  !child &&
                  !task.readOnly &&
                  !!t.scope &&
                  binding(task) === t.binding &&
                  (await authorize(ctx, t.peer, t.session.id, true).then(
                    s => s.workspaceId === workspace,
                    () => false
                  ))
              }
            return result
          })
        }
      })
      ctx.effect(() => ctx.tools!.register(tool))
    }
  }
  private observe(session: HostSession, event: HostSessionEvent) {
    const previous = this.turns.get(session.id)
    const n = event.data?.turn
    if (event.type === 'turn/start' && typeof n === 'number') {
      if (previous && previous.number >= n) return
      if (previous) this.end(previous, false)
      this.turns.set(session.id, {
        session,
        number: n,
        token: randomUUID(),
        abort: new AbortController()
      })
    } else if (previous && previous.session === session) {
      if (event.type === 'turn/end' && n === previous.number)
        this.end(previous, event.data?.reason?.kind === 'completed')
      if (
        event.type === 'user/message' &&
        event.data?.source?.kind === 'user' &&
        !previous.ready
      ) {
        const { ids, readOnly, review } = references(event.data.content)
        if (ids.length !== 1) return
        previous.taskId = ids[0]
        previous.review = review
        if (readOnly && Array.isArray(event.data.content)) {
          previous.quotes = event.data.content.flatMap(block =>
            block?.type === 'text' && typeof block.text === 'string'
              ? acapQuotes(block.text, previous.session.id)
              : []
          )
        }
        // DSH user-rpc omits the principal only for the owner.
        previous.peer = {
          principal: event.data.source.principal ?? { kind: 'owner' }
        }
        previous.readOnly = readOnly
        previous.ready = this.bind(previous)
        void previous.ready.catch(() => previous.abort.abort())
      }
    }
  }
  private async verifyAccess(t: Turn, write = !t.readOnly) {
    try {
      const { workspaceId } = await authorize(
        this.ctx,
        t.peer,
        t.session.id,
        write
      )
      if (t.workspace && t.workspace !== workspaceId) throw forbidden()
      return workspaceId
    } catch {
      if (t.workspace) this.cancel(t, 'access-revoked')
      throw forbidden()
    }
  }
  // Approval may keep a turn alive without any tools running.
  private monitor(t: Turn) {
    if (t.abort.signal.aborted) return
    t.accessTimer = setTimeout(() => {
      void this.verifyAccess(t).then(
        () => this.monitor(t),
        () => undefined
      )
    }, 2000)
    t.accessTimer.unref()
  }
  private async bind(t: Turn) {
    const workspace = await this.verifyAccess(t)
    t.workspace = workspace
    await inWorkspace(workspace, async () => {
      const task = await getTask(t.taskId!)
      await withMutationLock('native:' + task.drawingId, async () => {
        if (task.readOnly && !t.readOnly) throw forbidden()
        if (!t.readOnly) this.free(task.drawingId)
        const current = await this.check(task.taskId, t.session.id)
        if (
          t.review &&
          (!current.readOnly ||
            !current.review ||
            t.review.fingerprint !== current.snapshotHash ||
            (t.review.resultId !== undefined &&
              !current.review.results.some(r => r.id === t.review!.resultId)))
        )
          throw forbidden()
        const targets = (current.refs ?? [])
          .filter(r => r.purpose === 'target')
          .map(r => r.selection)
        const quotes = (t.quotes ?? []).map(q => {
          if (
            q.taskId !== current.taskId ||
            q.fingerprint !== current.snapshotHash ||
            q.source.drawingId !== current.drawingId ||
            q.source.version !== current.baselineVersion
          )
            throw forbidden()
          return q.pointWcs
            ? {
                pointWcs: q.pointWcs,
                hit: q.hit ? { objectId: q.hit.objectId } : undefined
              }
            : { bboxWcs: q.bboxWcs }
        })
        const wholeDrawing = !t.readOnly && current.editScope === 'whole'
        if (
          !t.readOnly &&
          (current.editScope === 'quote' || (!targets.length && !wholeDrawing))
        )
          throw forbidden()
        if (!current.readOnly && (!t.readOnly || quotes.length)) {
          t.scope = { quotes, targets, wholeDrawing }
          t.binding = binding(current)
        }
        const bytes = await acapTaskSnapshot(task.taskId, t.session.id)
        if (bytes.byteLength > acapMaxSnapshotBytes)
          throw Error('snapshot-limit')
        t.abort.signal.throwIfAborted()
        t.drawingId = task.drawingId
        t.key = keyOf(task.drawingId)
        if (!t.readOnly) this.locks.set(t.key, t)
        t.timeout = setTimeout(
          () => this.cancel(t, 'turn-timeout'),
          30 * 60 * 1000
        )
        t.timeout.unref()
        this.monitor(t)
        t.worker = new AcApWorker(
          bytes,
          current.readOnly && quotes.length
            ? quotes.map(selection => ({ purpose: 'reference', selection }))
            : (current.refs ?? []),
          current.lockedObjectIds ?? [],
          t.scope
        )
      })
    })
  }
  private cancel(t: Turn, reason: string) {
    if (this.turns.get(t.session.id) !== t) return
    const agent = this.ctx.agents?.get(t.session.id)
    this.end(t, false)
    if (agent?.session === t.session)
      agent.cancel({ kind: 'hook', reason }, { keepInbox: true })
  }
  private end(t: Turn, completed: boolean) {
    clearTimeout(t.timeout)
    clearTimeout(t.accessTimer)
    if (this.turns.get(t.session.id) === t) this.turns.delete(t.session.id)
    t.abort.abort()
    t.worker?.close()
    if (!t.workspace || !t.key || this.locks.get(t.key)?.token !== t.token)
      return
    const key = t.key
    void inWorkspace(t.workspace, () =>
      withMutationLock('native:' + t.drawingId, () =>
        acapMutateTask(t.taskId!, task => {
          for (const c of task.rounds.flatMap(r => r.candidates)) {
            if (c.status === 'computing')
              c.status =
                completed && c.candidateId === t.candidate
                  ? 'pending'
                  : 'discarded'
            else if (c.status === 'pending' && completed && t.candidate)
              c.status = 'superseded'
          }
        }).finally(() => {
          if (this.locks.get(key)?.token === t.token) this.locks.delete(key)
        })
      )
    ).catch(() => undefined)
  }
  private async capture(t: Turn, signal: AbortSignal) {
    if (t.capture) return { available: false }
    const png = await new Promise<string | undefined>(resolve => {
      const finish = (value?: string) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        t.capture = undefined
        resolve(value)
      }
      const cancel = () => finish()
      const timer = setTimeout(cancel, 5000)
      signal.addEventListener('abort', cancel, { once: true })
      t.capture = { id: randomUUID(), resolve: finish }
    })
    signal.throwIfAborted()
    if (!png) return { available: false }
    const [attachment] = await this.ctx.attachments.saveImages([
      { data: Buffer.from(png.slice(22), 'base64'), mediaType: 'image/png' }
    ])
    signal.throwIfAborted()
    return { attachment }
  }
  private async check(id: string, session: string) {
    const task = await getTask(id)
    if (task.sessionId !== session || !task.draftRevision || !task.snapshotHash)
      throw forbidden()
    if (task.readOnly) return task
    const drawing = await getDrawing(task.drawingId)
    const current = await head(
      task.drawingId,
      task.baselineVersion,
      task.sessionId
    )
    if (
      drawing?.currentVersion !== task.baselineVersion ||
      current?.revision !== task.draftRevision ||
      current.hash !== task.snapshotHash
    )
      throw conflict()
    return task
  }
  private free(id: string) {
    const key = keyOf(id)
    if (
      this.locks.has(key) ||
      (this.claims.get(key)?.expires ?? 0) > Date.now()
    )
      throw conflict()
    this.claims.delete(key)
  }
  async inspect(task: Task) {
    if (!task.draftRevision) return task
    const current = await head(
      task.drawingId,
      task.baselineVersion,
      task.sessionId
    )
    const stale =
      (await getDrawing(task.drawingId))?.currentVersion !==
        task.baselineVersion ||
      current?.revision !== task.draftRevision ||
      current.hash !== task.snapshotHash
    for (const c of task.rounds?.flatMap(r => r.candidates) ?? []) {
      if (c.status === 'pending' && (stale || !c.scope)) c.status = 'expired'
      if (c.status === 'computing' && !this.locks.has(keyOf(task.drawingId)))
        c.status = 'discarded'
      if (
        c.status === 'confirming' &&
        (!c.claim ||
          c.claim.expires < Date.now() ||
          this.claims.get(keyOf(task.drawingId))?.digest !== c.claim.digest)
      )
        c.status = 'uncertain'
      delete c.claim
    }
    return task
  }
  lockState(id: string, session: string) {
    const t = this.locks.get(keyOf(id))
    const own = t?.session.id === session ? t : undefined
    return {
      locked: !!t || (this.claims.get(keyOf(id))?.expires ?? 0) > Date.now(),
      taskId: own?.taskId,
      capture: own?.capture?.id
    }
  }
  async status(id: string, session: string) {
    const drawing = await getDrawing(id)
    if (!drawing) throw forbidden()
    const record = await head(id, drawing.currentVersion, session)
    return {
      ...this.lockState(id, session),
      version: drawing.currentVersion,
      revision: record?.revision
    }
  }
  async guard(
    id: string,
    session: string,
    op: string,
    body: Body,
    fn: () => Promise<Response>,
    task?: Task
  ) {
    return withMutationLock('native:' + id, async () => {
      const key = keyOf(id)
      if (op === 'capture') {
        const t = this.locks.get(key)
        if (
          !t?.capture ||
          t.session.id !== session ||
          t.capture.id !== body.capture ||
          typeof body.png !== 'string' ||
          body.png.length > 2000000 ||
          !body.png.startsWith('data:image/png;base64,iVBOR')
        )
          throw forbidden()
        t.capture.resolve(body.png)
        return Response.json({ ok: true })
      }
      if (op === 'tasks' && body.readOnly === true) {
        if (!body.draftRevision) throw forbidden()
        return fn()
      }
      const drawing = task ? undefined : await getDrawing(id)
      if (op === 'manual-save' && !task && typeof body.requestId === 'string') {
        const saved = drawing?.versions.some(
          v =>
            v.manualRequestId === body.requestId &&
            v.adoptedBy.sessionId === session
        )
        const copy = await acapHasCopyReceipt(session, body.requestId)
        if (saved || copy) {
          if (copy !== (body.copyName !== undefined) || (saved && copy))
            throw conflict()
          // The vault verifies baseline, source and bytes even for retries.
          return fn()
        }
      }
      if (op !== 'receipt') this.free(id)
      if (task && task.sessionId !== session) throw forbidden()
      if (task?.readOnly) throw forbidden()
      if (task?.draftRevision) {
        if (op === 'receipt' || op === 'reject')
          return this.finish(task, body, op)
        if (op !== 'review' && op !== 'refs') throw forbidden()
        const current = await this.check(task.taskId, session)
        if (op === 'review') return this.review(current, body)
        validateRef(body.selection)
      }
      if (!drawing) return fn()
      const saving = op === 'manual-save'
      const updating = op === 'revision'
      const starting = op === 'tasks' && !!body.draftRevision
      if (!saving && !updating && !starting) return fn()

      const version = drawing.currentVersion
      const base = starting ? body.baselineVersion : body.baseVersion
      // A copy of an older version never changes the current version's draft.
      if (saving && body.copyName && base !== version) return fn()
      if (!saving && base !== version) throw conflict()

      const current = await head(id, version, session)
      const previous = updating
        ? body.previousRevision
        : (body.draftRevision ?? null)
      if ((current?.revision ?? null) !== previous) throw conflict()
      if (saving) {
        const response = await fn()
        if (response.ok && body.copyName && current?.revision)
          await writeJsonAtomically(headFile(id, session), {
            version,
            revision: null
          })
        return response
      }

      const revision = body.draftRevision
      if (
        revision !== null &&
        (typeof revision !== 'string' ||
          !/^([a-f0-9]{32}|[a-f0-9-]{36})$/.test(revision))
      )
        throw forbidden()
      const hash =
        starting && Buffer.isBuffer(body.snapshotBytes)
          ? sha256Hex(body.snapshotBytes)
          : undefined
      if (starting) {
        if (current?.hash && current.hash !== hash) throw conflict()
        if (
          !revision ||
          body.snapshotId !== revision ||
          !Array.isArray(body.refs)
        )
          throw forbidden()
        for (const ref of body.refs) validateRef(ref?.selection)
      }
      const response = starting ? await fn() : Response.json({ ok: true })
      if (response.ok)
        await writeJsonAtomically(headFile(id, session), {
          version,
          session,
          revision,
          hash
        })
      return response
    })
  }
  private async review(task: Task, b: Body) {
    const candidateId = String(b.candidateId)
    const ids = b.acceptedChangeIds as string[]
    const result = await acapReviewCandidate(
      task.taskId,
      task.sessionId,
      candidateId,
      ids
    )
    const candidate = task.rounds
      ?.flatMap(r => r.candidates)
      .find(c => c.candidateId === candidateId)
    // Previous releases didn't persist the submitted selection. Never guess a wider scope.
    if (
      !candidate?.scope ||
      (candidate.scope.wholeDrawing && task.editScope !== 'whole') ||
      (task.editScope === 'quote' && !candidate.scope.quotes.length)
    )
      throw forbidden()
    const worker = new AcApWorker(
      await acapTaskSnapshot(task.taskId, task.sessionId),
      task.refs ?? [],
      task.lockedObjectIds ?? [],
      candidate.scope
    )
    try {
      const validation = await worker
        .run(
          'review',
          {
            changes: result.groups,
            units: candidate.validation?.units
          },
          new AbortController().signal
        )
        .catch((error: unknown) => {
          if (
            error instanceof Error &&
            /^(outside-target|protected-region|scope-required)/.test(
              error.message
            )
          )
            throw forbidden()
          throw error
        })
      // The viewer can cancel an unexecuted claim even if the review response is lost.
      const token =
        typeof b.reviewToken === 'string' &&
        /^[a-f0-9]{64}$/.test(b.reviewToken)
          ? b.reviewToken
          : randomUUID()
      const claim = {
        digest: sha256Hex(token),
        expires: Date.now() + 30000,
        groups: result.groups?.map(group => group.groupId) ?? ids
      }
      await acapMutateTask(task.taskId, current => {
        const candidate = current.rounds
          .flatMap(r => r.candidates)
          .find(c => c.candidateId === candidateId)
        if (!candidate || candidate.status !== 'pending') throw conflict()
        candidate.status = 'confirming'
        candidate.claim = claim
      })
      this.claims.set(keyOf(task.drawingId), claim)
      return Response.json({
        ...result,
        token,
        expires: claim.expires,
        hash: task.snapshotHash,
        diff: validation.diff
      })
    } finally {
      worker.close()
    }
  }
  private async finish(task: Task, b: Body, op: string) {
    const key = keyOf(task.drawingId)
    return acapMutateTask(task.taskId, async current => {
      const c = current.rounds
        .flatMap(r => r.candidates)
        .find(item => item.candidateId === b.candidateId)
      if (!c) throw forbidden()
      if (op === 'reject') {
        if (c.status !== 'pending') throw conflict()
        c.status = 'rejected'
      } else {
        const digest = sha256Hex(String(b.token))
        if (c.receipt?.id === digest) {
          if (
            b.failed ||
            b.revision !== c.receipt.revision ||
            (c.receipt.hash && b.hash !== c.receipt.hash)
          )
            throw conflict()
          return Response.json({ status: c.status })
        }
        if (
          !c.claim ||
          c.status !== 'confirming' ||
          c.claim.digest !== digest ||
          this.locks.has(key) ||
          (this.claims.has(key) && this.claims.get(key)?.digest !== digest)
        )
          throw conflict()
        // Expiry releases the lock, but the persisted claim can still acknowledge
        // an already executed edit. Never authorize another geometry operation.
        const currentHead = await head(
          task.drawingId,
          task.baselineVersion,
          task.sessionId
        )
        const resumed =
          currentHead?.receipt === digest &&
          currentHead?.revision === b.revision &&
          !b.failed
        if (
          (await getDrawing(task.drawingId))?.currentVersion !==
            task.baselineVersion ||
          (!resumed &&
            (currentHead?.revision !== task.draftRevision ||
              currentHead?.hash !== task.snapshotHash))
        )
          throw conflict()
        if (
          (b.previous !== undefined && b.previous !== task.draftRevision) ||
          (b.beforeHash !== undefined && b.beforeHash !== task.snapshotHash) ||
          (b.groups !== undefined &&
            JSON.stringify(b.groups) !== JSON.stringify(c.claim.groups))
        )
          throw conflict()
        if (b.failed === true) c.status = 'pending'
        else {
          if (
            (b.hash !== undefined &&
              (typeof b.hash !== 'string' || !/^[a-f0-9]{64}$/.test(b.hash))) ||
            typeof b.revision !== 'string' ||
            !/^([a-f0-9]{32}|[a-f0-9-]{36})$/.test(b.revision)
          )
            throw forbidden()
          await writeJsonAtomically(headFile(task.drawingId, task.sessionId), {
            version: task.baselineVersion,
            session: task.sessionId,
            receipt: digest,
            hash: b.hash,
            revision: b.revision
          })
          c.receipt = {
            id: digest,
            hash: typeof b.hash === 'string' ? b.hash : undefined,
            revision: b.revision,
            groups: c.claim.groups
          }
          c.status = 'applied'
        }
        delete c.claim
        this.claims.delete(key)
      }
      return Response.json({ status: c.status })
    })
  }
}
