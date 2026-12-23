/** A receipt can be resent without re-executing any geometry. */
export interface AcApPendingReceipt {
  taskId: string
  candidateId: string
  token: string
  previous: string
  beforeHash: string
  groups: string[]
  revision: string
  hash?: string
}

/** Local recovery points are scoped to one conversation and one saved baseline. */
interface RecoveryPoint {
  snapshotId?: string
  hash?: string
  aiCandidate?: string
  receipt?: AcApPendingReceipt
  updated?: number
  dirty?: boolean
  previous?: string | null
  tracked?: boolean
  key: string
  source: string
  drawingId: string
  version: number
  bytes: Uint8Array
}

const storeName = 'drafts'

function openRecoveryStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('et-dsh-cad-recovery', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(storeName, {
        keyPath: 'key'
      })
      store.createIndex('source', 'source')
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Recovery storage is blocked'))
    request.onsuccess = () => resolve(request.result)
  })
}

/** Serialize backups and deletion so a late write cannot resurrect a saved draft. */
export class AcApDraftRecovery {
  private owner = Array.from(crypto.getRandomValues(new Uint32Array(4))).join(
    '-'
  )
  private restored?: RecoveryPoint
  private connection?: Promise<IDBDatabase>
  private pending = Promise.resolve()
  private timer?: number

  constructor(
    private sessionId: string,
    private failed: () => void
  ) {}

  private key(id: string) {
    return JSON.stringify([this.sessionId, id])
  }

  private async transaction<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>
  ) {
    const db = await (this.connection ??= openRecoveryStore().catch(error => {
      this.connection = undefined
      throw error
    }))
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode)
      const request = run(tx.objectStore(storeName))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  }

  /** A chat attachment can have a saved local draft on an older workspace version. */
  async find(
    id: string,
    drawingId?: string,
    latest?: number
  ): Promise<RecoveryPoint | undefined> {
    await this.pending
    const key = this.key(id)
    const specific = id.startsWith('version:')
    const prefix = 'version:' + drawingId + ':'
    let best: RecoveryPoint | undefined
    // Scan a single drawing without materializing every large DXF at once.
    await this.transaction('readonly', store => {
      const request = specific
        ? store.openCursor(IDBKeyRange.bound(key, key + '\uffff'))
        : drawingId
          ? store.openCursor(
              IDBKeyRange.bound(
                this.key(prefix + '0'),
                this.key(prefix + '\uffff')
              )
            )
          : store.index('source').openCursor(key)
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const point = cursor.value as RecoveryPoint
        const changed = point.dirty !== false || !!point.receipt
        const bestChanged = best && (best.dirty !== false || !!best.receipt)
        if (
          (!drawingId || point.drawingId === drawingId) &&
          (changed || !latest || point.version === latest) &&
          (!best ||
            (changed && !bestChanged) ||
            (changed === bestChanged &&
              (point.updated ?? 0) > (best.updated ?? 0)))
        )
          best = point
        cursor.continue()
      }
      return request
    })
    return best
  }

  /** Only remove an adopted recovery point if another tab has not advanced it. */
  adopt(point: RecoveryPoint) {
    this.restored = point
  }

  private scheduledAt?: number
  schedule(write: () => void) {
    window.clearTimeout(this.timer)
    this.scheduledAt ??= Date.now()
    const delay = Math.min(
      800,
      Math.max(0, this.scheduledAt + 5000 - Date.now())
    )
    this.timer = window.setTimeout(() => {
      this.scheduledAt = undefined
      write()
    }, delay)
  }

  write(
    id: string,
    base: { drawingId: string; version: number },
    bytes: Uint8Array,
    meta: Pick<
      RecoveryPoint,
      | 'snapshotId'
      | 'hash'
      | 'tracked'
      | 'aiCandidate'
      | 'receipt'
      | 'dirty'
      | 'previous'
    > = {}
  ) {
    const { drawingId, version } = base
    const point: RecoveryPoint = {
      ...meta,
      updated: Date.now(),
      key: this.key('version:' + drawingId + ':' + version) + this.owner,
      source: this.key(id),
      drawingId,
      version,
      bytes
    }
    return this.enqueue(store => store.put(point))
  }

  clear(base: { drawingId: string; version: number }) {
    const key = this.key('version:' + base.drawingId + ':' + base.version)
    const restored = this.restored
    if (
      restored &&
      restored.drawingId === base.drawingId &&
      restored.version === base.version
    )
      this.restored = undefined
    return this.enqueue(store => {
      if (
        restored &&
        restored.drawingId === base.drawingId &&
        restored.version === base.version &&
        restored.key !== key + this.owner
      ) {
        const read = store.get(restored.key)
        read.onsuccess = () => {
          if (
            read.result &&
            read.result.snapshotId === restored.snapshotId &&
            read.result.updated === restored.updated
          )
            store.delete(restored.key)
        }
      }
      return store.delete(key + this.owner)
    }).catch(() => {})
  }

  private enqueue<T>(action: (store: IDBObjectStore) => IDBRequest<T>) {
    window.clearTimeout(this.timer)
    this.scheduledAt = undefined
    const operation = this.pending.then(async () => {
      await this.transaction('readwrite', action)
    })
    this.pending = operation.catch(() => this.failed())
    return operation
  }
}
