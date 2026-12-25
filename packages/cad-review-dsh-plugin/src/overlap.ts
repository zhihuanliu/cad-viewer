import { type AcApEvidence, acapBox } from './model.js'

function point({ x, y, z }: NonNullable<AcApEvidence['start']>) {
  return [x, y, z].join(',')
}

/** Same exact-match rule as the original worker, over the frozen WCS evidence. */
export function acapCheckOverlap(entities: AcApEvidence[]) {
  const groups = new Map<string, AcApEvidence[]>()
  let checked = 0,
    omitted = 0
  for (const e of entities) {
    let signature
    const type = e.type.toUpperCase()
    if (type === 'LINE' && e.start && e.end) {
      const ends = [point(e.start), point(e.end)].sort()
      if (ends[0] === ends[1]) continue
      signature = ['LINE', e.layer, ...ends]
    } else if (type === 'CIRCLE' && e.radius && e.center && e.normal) {
      signature = [
        'CIRCLE',
        e.layer,
        point(e.center),
        point(e.normal),
        e.radius
      ]
    } else continue
    checked++
    const key = JSON.stringify(signature)
    const group = groups.get(key)
    if (group) group.push(e)
    else groups.set(key, [e])
  }
  const items = []
  for (const [basis, group] of groups) {
    if (group.length < 2) continue
    if (
      items.length >= 500 ||
      group.length > 256 ||
      group.some(e => !acapBox(e.bounds))
    ) {
      omitted++
      continue
    }
    const e = group[0]
    items.push({
      type: 'overlap',
      status: 'difference' as const,
      title: e.type,
      reason: e.layer.trim() || basis,
      objectIds: group.map(e => e.id),
      actual: String(group.length),
      expected: '1',
      data: { basis }
    })
  }
  return { checked, total: entities.length, omitted, items }
}
