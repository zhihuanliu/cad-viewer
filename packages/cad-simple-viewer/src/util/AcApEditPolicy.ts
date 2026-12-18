import type { AcDbDatabase } from '@mlightcad/data-model'

import type { AcApEditPolicy } from '../app/AcApDocument.js'

// Resolve the current policy at commit time, including for dialogs opened before a lock.
const policies = new WeakMap<AcDbDatabase, () => AcApEditPolicy | undefined>()
/** Associate a document's database with its live edit policy. */
export function acapBindEditPolicy(
  db: AcDbDatabase,
  read: () => AcApEditPolicy | undefined
) {
  policies.set(db, read)
}
/** Databases without an owning document (including worker copies) are independent. */
export function acapCanEditDatabase(db: AcDbDatabase) {
  const policy = policies.get(db)?.()
  return !policy || policy.allowDirectEditing === true
}
