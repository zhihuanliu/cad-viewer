import { Worker } from 'node:worker_threads'

import type { TaskRefSelection } from './vault.js'

/** One serial worker owns a turn's immutable snapshot. An aborted call invalidates its worker only. */
export class AcApWorker {
  private worker?: Worker
  private closed = false
  private queue = Promise.resolve()
  constructor(
    private bytes: Uint8Array,
    private refs: { purpose: string; selection: TaskRefSelection }[],
    private locked: string[]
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
    if (this.closed || this.bytes.length > 64 * 1024 * 1024)
      throw Error('snapshot-unavailable')
    const worker = (this.worker ??= new Worker(
      new URL('./geometry.js', import.meta.url),
      {
        workerData: { bytes: this.bytes, refs: this.refs, locked: this.locked },
        execArgv: [],
        resourceLimits: {
          maxOldGenerationSizeMb: 512,
          maxYoungGenerationSizeMb: 32
        }
      }
    ))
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
