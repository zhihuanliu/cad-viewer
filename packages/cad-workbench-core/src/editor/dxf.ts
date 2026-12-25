import {
  type AcDbDatabase,
  AcDbDwgVersion,
  AcDbResultBuffer
} from '@mlightcad/data-model'
/** Apply the same protection to source and destination layers. */
export function acapWritableLayer(db: AcDbDatabase, name: string) {
  const layer = db.tables.layerTable.getAt(name)
  return !!layer && !layer.isOff && !layer.isFrozen && !layer.isLocked
}
const binaryModelVersion = new AcDbDwgVersion('AC1027')

function exportVersion(db: AcDbDatabase) {
  // The DWG converter can populate SAB-only REGIONs even when the database
  // reports a pre-2013 format. DXF needs ACDSDATA to keep their binary bodies.
  if (db.version.value < binaryModelVersion.value) {
    for (const block of db.tables.blockTable.newIterator()) {
      for (const entity of block.newIterator()) {
        if (
          'sabBytes' in entity &&
          entity.sabBytes &&
          'acisData' in entity &&
          !entity.acisData
        )
          return binaryModelVersion
      }
    }
  }
  return db.version
}

/** Export a DXF snapshot without changing the version of the open drawing. */
export function acapExportDxfBytes(db: AcDbDatabase) {
  // LibreDWG returns one point object for an XRECORD group 10–18. The
  // writer expands XDATA points only, so provide scalar tags for this
  // synchronous export and always restore the original result buffers.
  const restore: Array<() => void> = []
  try {
    for (const [, record] of db.objects.xrecord.entries()) {
      const data = record.data
      if (!data) continue
      const values = data.toArray()
      if (
        !values.some(
          ({ code, value }) =>
            code >= 10 && code <= 18 && value && typeof value === 'object'
        )
      )
        continue
      const buffer = new AcDbResultBuffer(
        values.flatMap(item => {
          const { code, value } = item
          if (
            code < 10 ||
            code > 18 ||
            !value ||
            typeof value !== 'object' ||
            !('x' in value) ||
            !('y' in value)
          )
            return [item]
          const coordinates = [value.x, value.y]
          if ('z' in value) coordinates.push(value.z)
          if (!coordinates.every(Number.isFinite))
            throw Error('non-finite-geometry')
          return coordinates.map((v, i) => ({ code: code + 10 * i, value: v }))
        })
      )
      restore.push(() => {
        record.data = data
      })
      record.data = buffer
    }
    const raw = db.dxfOut(undefined, 6, exportVersion(db))
    if (typeof raw === 'string') return new TextEncoder().encode(raw)
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw)
  } finally {
    for (const reset of restore) reset()
  }
}
