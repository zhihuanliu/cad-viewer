import type { AcUiLabel } from '../messages.js'

type Row = Record<string, unknown>
const record = (value: unknown): value is Row =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const scalar = (value: unknown) => value == null || typeof value !== 'object'
const text = (value: unknown) => String(value ?? '—')
const comparable = (row: Row) =>
  ('expected' in row && 'actual' in row) ||
  ('expected_value' in row && 'actual_value' in row)

/**
 * Append structured, untrusted evidence to a DOM container. Only known layouts
 * are honored. Field names and values never become markup, attributes or code.
 * The returned reader is used when the reviewer explicitly confirms the result.
 */
export function acuiRenderEvidence(
  container: HTMLElement,
  data: unknown,
  labels: Record<AcUiLabel, string>,
  hint?: unknown,
  answers?: Record<string, string>,
  draft?: Record<string, string>
) {
  const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>()
  const doc = container.ownerDocument
  function add<K extends keyof HTMLElementTagNameMap>(
    parent: HTMLElement,
    tag: K,
    value?: string
  ) {
    const node = doc.createElement(tag)
    if (value !== undefined) node.textContent = value
    parent.append(node)
    return node
  }
  function label(key: string) {
    switch (key) {
      case 'expected':
      case 'expected_value':
        return labels.expected
      case 'actual':
      case 'actual_value':
        return labels.actual
      case 'deviation':
        return labels.deviation
      case 'axis':
        return labels.axis
      case 'reason':
        return labels.reason
      default:
        return key
    }
  }
  function form(parent: HTMLElement, fields: unknown[]) {
    if (
      !fields.length ||
      fields.length > 32 ||
      !fields.every(record) ||
      !fields.every(
        ({ key, label, options }) =>
          typeof key === 'string' &&
          key.length > 0 &&
          key.length <= 80 &&
          key !== '__proto__' &&
          !['constructor', 'prototype'].includes(key) &&
          typeof label === 'string' &&
          (options === undefined ||
            (Array.isArray(options) &&
              options.length > 0 &&
              options.every(o => typeof o === 'string')))
      ) ||
      new Set(fields.map(f => f.key)).size !== fields.length
    )
      return false
    parent.dataset.kind = 'form'
    for (const field of fields) {
      const key = String(field.key)
      const row = add(parent, 'label', String(field.label))
      const options = field.options
      const input = Array.isArray(options)
        ? add(row, 'select')
        : add(row, 'input')
      if (Array.isArray(options)) {
        for (const option of options) add(input, 'option', option)
      } else (input as HTMLInputElement).maxLength = 2000
      if (draft) input.value = draft[key] ?? ''
      if (answers) {
        input.value = answers[key] ?? ''
        input.disabled = true
      }
      inputs.set(key, input)
    }
    return true
  }
  // Bound recursive presentation even for valid but unusually nested reports.
  let budget = 600
  function render(
    parent: HTMLElement,
    value: unknown,
    depth: number,
    kind?: unknown
  ) {
    if (depth > 6 || --budget < 0) {
      add(parent, 'span', '…')
      return
    }
    if (Array.isArray(value) && value.length) {
      const records = value.every(record)
      const flat =
        records && value.every(row => Object.values(row).every(scalar))
      if (kind === 'checklist' || value.every(scalar)) {
        const list = add(parent, 'ul')
        list.dataset.kind = 'checklist'
        for (const item of value) {
          render(add(list, 'li'), item, depth + 1)
          if (budget < 0) break
        }
      } else if (
        flat &&
        kind !== 'cards' &&
        kind !== 'comparison' &&
        (kind === 'table' || !value.every(comparable))
      ) {
        const table = add(parent, 'table')
        table.dataset.kind = 'table'
        const keys = [...new Set(value.flatMap(row => Object.keys(row)))].slice(
          0,
          32
        )
        const header = add(add(table, 'thead'), 'tr')
        for (const key of keys) add(header, 'th', label(key))
        const body = add(table, 'tbody')
        for (const row of value) {
          const tr = add(body, 'tr')
          if ((budget -= keys.length + 1) < 0) {
            add(tr, 'td', '…')
            break
          }
          for (const key of keys)
            add(tr, 'td', Object.hasOwn(row, key) ? text(row[key]) : '—')
        }
      } else {
        const cards = add(parent, 'div')
        cards.dataset.kind = 'cards'
        for (const item of value) {
          render(add(cards, 'article'), item, depth + 1)
          if (budget < 0) break
        }
      }
    } else if (record(value) && Object.keys(value).length) {
      if (!depth && Array.isArray(value.fields) && form(parent, value.fields))
        return
      const dl = add(parent, 'dl')
      dl.dataset.kind =
        kind === 'comparison' || comparable(value) ? 'comparison' : 'cards'
      for (const [key, item] of Object.entries(value)) {
        add(dl, 'dt', label(key))
        render(add(dl, 'dd'), item, depth + 1)
        if (budget < 0) break
      }
    } else add(parent, 'span', scalar(value) ? text(value) : '—')
  }
  const root = add(container, 'div')
  root.className = 'evidence'
  render(root, data, 0, record(hint) ? hint.type : undefined)
  return () =>
    inputs.size
      ? Object.fromEntries(
          [...inputs].map(([key, input]) => [key, input.value])
        )
      : undefined
}
