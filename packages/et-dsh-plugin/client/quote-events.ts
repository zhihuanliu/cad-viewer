import { type AcApQuote, acapQuotes } from '../host/quotes.js'

/** Match the summary rendered by the stock desktop client, without changing editor DOM. */
export function acuiQuoteSummary(q: AcApQuote) {
  const label = q.quoteLabel ?? q.source.name + ' · ' + q.number
  const body = [
    q.hit?.type,
    q.hit?.layer,
    (q.pointWcs ?? q.bboxWcs)?.join(', ')
  ]
    .filter(Boolean)
    .join(' · ')
  return { label, body, title: q.source.name }
}

/** Older QuotePreview renders inert spans. Native action buttons dispatch their own events. */
export function acuiBindLegacyQuotes(
  sessionId: string,
  getDraft: () => string
) {
  function handle(event: MouseEvent) {
    const target = event.target
    if (!(target instanceof Element) || target.closest('button')) return
    const card = target.closest('[data-quote-preview]')
    if (
      !card ||
      (event.relatedTarget instanceof Node &&
        card.contains(event.relatedTarget))
    )
      return
    const node = card.querySelector('span[data-quote-preview-text]')
    if (!node) return
    let quote: AcApQuote | undefined
    if (card.hasAttribute('data-removable')) {
      const label = node.querySelector('[aria-hidden="true"]')?.textContent
      const body = node.lastElementChild?.textContent
      quote = acapQuotes(getDraft(), sessionId).find(q => {
        const summary = acuiQuoteSummary(q)
        return summary.label === label && summary.body === body
      })
    } else quote = acapQuotes(node.textContent ?? '', sessionId)[0]
    if (!quote) return
    const text = JSON.stringify(quote)
    if (event.type === 'click') {
      window.dispatchEvent(
        new CustomEvent('dsh-quote-activate', {
          cancelable: true,
          detail: text
        })
      )
    } else
      window.dispatchEvent(
        new CustomEvent('dsh-quote-hover', {
          detail: { text, active: event.type === 'mouseover' }
        })
      )
  }
  const events = ['click', 'mouseover', 'mouseout'] as const
  for (const name of events) document.addEventListener(name, handle, true)
  return () => {
    for (const name of events) document.removeEventListener(name, handle, true)
  }
}
