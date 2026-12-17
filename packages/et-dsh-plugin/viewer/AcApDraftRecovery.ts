/** Local recovery points are scoped to one conversation and one saved baseline. */
interface RecoveryPoint {
  snapshotId?: string
  hash?: string
  aiCandidate?: string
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
    const db = await (this.connection ??= openRecoveryStore())
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode)
      const request = run(tx.objectStore(storeName))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  }

  async find(id: string): Promise<RecoveryPoint | undefined> {
    await this.pending
    const key = this.key(id)
    return this.transaction<RecoveryPoint | undefined>('readonly', store =>
      id.startsWith('version:')
        ? store.get(key)
        : store.index('source').get(key)
    )
  }

  schedule(write: () => void) {
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(write, 800)
  }

  write(
    id: string,
    base: { drawingId: string; version: number },
    bytes: Uint8Array,
    meta: Pick<
      RecoveryPoint,
      'snapshotId' | 'hash' | 'tracked' | 'aiCandidate'
    > = {}
  ) {
    const { drawingId, version } = base
    const point: RecoveryPoint = {
      ...meta,
      key: this.key('version:' + drawingId + ':' + version),
      source: this.key(id),
      drawingId,
      version,
      bytes
    }
    return this.enqueue(store => store.put(point))
  }

  clear(base: { drawingId: string; version: number }) {
    const key = this.key('version:' + base.drawingId + ':' + base.version)
    return this.enqueue(store => store.delete(key))
  }

  private enqueue<T>(action: (store: IDBObjectStore) => IDBRequest<T>) {
    window.clearTimeout(this.timer)
    this.pending = this.pending
      .then(async () => {
        await this.transaction('readwrite', action)
      })
      .catch(() => this.failed())
    return this.pending
  }
}
