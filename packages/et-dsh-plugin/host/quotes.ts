/** Coordinates and identity carried by a conversation quote. */
export interface AcApQuote {
  type: 'cad-context/v1'
  quoteId: string
  quoteLabel?: string
  number?: number
  taskId: string
  source: {
    sessionId: string
    attachmentId?: string
    drawingId?: string
    version?: number
    name: string
  }
  sourceHash?: string
  fingerprint: string
  pointWcs?: number[]
  bboxWcs?: number[]
  hit?: { objectId: string; layer: string; type: string }
}
/** Normalize all projected corners, including reversed drags. */
export function acapBox(points: { x: number; y: number }[]) {
  const xs = points.map(p => p.x),
    ys = points.map(p => p.y)
  const box = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys)
  ]
  return box.every(Number.isFinite) && box[0] < box[2] && box[1] < box[3]
    ? box
    : undefined
}
/** Decode atomic quote lines, ignoring ordinary text and foreign sessions. */
export function acapQuotes(text: string, session: string) {
  const quotes: AcApQuote[] = []
  for (const line of text.split('\n')) {
    if (!line.includes('cad-context/v1')) continue
    try {
      const q = JSON.parse(line.replace(/^> /, '')) as AcApQuote
      if (
        q?.type !== 'cad-context/v1' ||
        q.source?.sessionId !== session ||
        typeof q.quoteId !== 'string' ||
        !q.quoteId ||
        !/^t-[a-f0-9]{12}$/.test(q.taskId) ||
        'objectIds' in q
      )
        continue
      const p = q.pointWcs,
        b = q.bboxWcs
      if (
        Array.isArray(p) &&
        p.length === 2 &&
        p.every(Number.isFinite) &&
        b === undefined &&
        (!q.hit ||
          (typeof q.hit.objectId === 'string' && q.hit.objectId.length > 0))
      )
        quotes.push(q)
      else if (
        Array.isArray(b) &&
        b.length === 4 &&
        b.every(Number.isFinite) &&
        b[0] < b[2] &&
        b[1] < b[3] &&
        p === undefined &&
        !q.hit
      )
        quotes.push(q)
    } catch {
      continue
    }
  }
  return quotes
}

/** Legacy Harness projects adjacent inline chips into the same clipboard line.
 * Extract only complete JSON objects without treating braces in layer names as delimiters.
 * The sent-message parser stays line-oriented.
 */
export function acapDraftText(input?: {
  draft?: string
  quotes?: readonly { text: string }[]
}) {
  if (input?.quotes) return input.quotes.map(q => q.text).join('\n')
  const raw = input?.draft ?? ''
  if (!raw.includes('cad-context/v1')) return ''
  const objects: string[] = []
  let at = 0
  while ((at = raw.indexOf('> {', at)) !== -1) {
    const start = at + 2
    let depth = 0,
      quoted = false
    for (at = start; at < raw.length; at++) {
      const c = raw[at]
      if (c === '\n') break
      if (quoted && c === '\\') {
        at++
        continue
      }
      if (c === '"') quoted = !quoted
      if (quoted) continue
      if (c === '{') depth++
      if (c === '}' && --depth === 0) {
        objects.push(raw.slice(start, ++at))
        break
      }
    }
  }
  return objects.join('\n')
}
