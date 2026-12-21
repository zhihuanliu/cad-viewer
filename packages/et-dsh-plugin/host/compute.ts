import { Worker } from 'node:worker_threads'

import { acapMaxSnapshotBytes } from './limits.js'
import type { AcApEditScope, TaskRefSelection } from './vault.js'

const maxActiveWorkers = 4
let activeWorkers = 0

/** One serial worker owns a turn's immutable snapshot. An aborted call invalidates its worker only. */
export class AcApWorker {
  private worker?: Worker
  private closed = false
  private queue = Promise.resolve()
  constructor(
    private bytes: Uint8Array,
    private refs: { purpose: string; selection: TaskRefSelection }[],
    private locked: string[],
    private scope?: AcApEditScope
  ) {}
  close() {
    this.closed = true
    void this.worker?.terminate()
  }
  run(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    const task = this.queue.then(() => this.execute(name, args, signal))
    this.queue = task.then(
      () => {},
      () => {}
    )
    return task
  }
  private async execute(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ) {
    signal.throwIfAborted()
    if (this.closed || this.bytes.length > acapMaxSnapshotBytes)
      throw Error('snapshot-unavailable')
    if (!this.worker && activeWorkers >= maxActiveWorkers)
      throw Error('worker-capacity')
    const existing = this.worker
    const worker = (this.worker ??= new Worker(
      new URL('./geometry.js', import.meta.url),
      {
        workerData: {
          bytes: this.bytes,
          refs: this.refs,
          locked: this.locked,
          scope: this.scope
        },
        execArgv: [],
        resourceLimits: {
          maxOldGenerationSizeMb: 512,
          maxYoungGenerationSizeMb: 32
        }
      }
    ))
    if (!existing) {
      activeWorkers++
      worker.once('exit', () => {
        activeWorkers--
        if (this.worker === worker) this.worker = undefined
      })
    }
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        worker.off('error', stop).off('exit', stop).off('message', done)
      }
      const stop = () => {
        cleanup()
        this.worker = undefined
        void worker
          .terminate()
          .then(() => reject(Error('calculation-cancelled')), reject)
      }
      const done = ({
        error,
        value
      }: {
        error?: string
        value: Record<string, unknown>
      }) => {
        cleanup()
        if (error) reject(Error(error))
        else resolve(value)
      }
      const timer = setTimeout(stop, 30000)
      signal.addEventListener('abort', stop, { once: true })
      worker.once('message', done).once('error', stop).once('exit', stop)
      worker.postMessage({ name, args })
    })
  }
}
