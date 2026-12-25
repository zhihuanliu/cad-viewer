import { invalid } from '@local/cad-workbench-core/dsh/host/storage'

import { type AcApResult, acapReviewViews } from './model.js'

type Body = Record<string, unknown>
interface Field {
  key: string
  label: string
  options?: string[]
}

function check(value: unknown): asserts value {
  if (!value) throw invalid('invalid-review-data')
}
function record(value: unknown): value is Body {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= max
}
function safeKey(key: string) {
  return !['__proto__', 'constructor', 'prototype'].includes(key)
}
// Keep the entire value inert and bounded, even for fallback tree renderers.
function validate(value: unknown, depth = 0) {
  check(depth <= 10)
  if (Array.isArray(value)) {
    for (const item of value) validate(item, depth + 1)
  } else if (record(value)) {
    for (const [key, item] of Object.entries(value)) {
      check(safeKey(key))
      validate(item, depth + 1)
    }
  } else
    check(
      value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        Number.isFinite(value)
    )
}
function fields(data: unknown): Field[] {
  check(
    record(data) &&
      Array.isArray(data.fields) &&
      data.fields.length > 0 &&
      data.fields.length <= 32
  )
  const used = new Set<string>()
  for (const f of data.fields) {
    check(
      record(f) &&
        text(f.key, 80) &&
        safeKey(f.key) &&
        !used.has(f.key) &&
        text(f.label, 512)
    )
    used.add(f.key)
    if (f.options !== undefined)
      check(
        Array.isArray(f.options) &&
          f.options.length > 0 &&
          f.options.length <= 128 &&
          f.options.every(o => text(o, 512))
      )
  }
  return data.fields
}

/** Accept bounded JSON data and a choice from the built-in renderers only. */
export function acapReviewFields({
  data,
  ui
}: Body): Pick<AcApResult, 'ui' | 'data'> {
  if (data !== undefined) {
    validate(data)
    check(Buffer.byteLength(JSON.stringify(data)) <= 32768)
  }
  if (ui === undefined) return { data }
  check(record(ui) && Object.keys(ui).length === 1 && data !== undefined)
  const type = acapReviewViews.find(t => t === ui.type)
  check(type)
  if (type === 'form') fields(data)
  return { ui: { type }, data }
}

/** Bind confirmation answers to exactly the original fields and option sets. */
export function acapReviewAnswers(item: AcApResult, answers: unknown) {
  if (item.ui?.type !== 'form') {
    check(
      answers === undefined || (record(answers) && !Object.keys(answers).length)
    )
    return undefined
  }
  const expected = fields(item.data)
  check(record(answers) && Object.keys(answers).length === expected.length)
  return Object.fromEntries(
    expected.map(({ key, options }) => {
      const answer = answers[key]
      check(
        Object.hasOwn(answers, key) &&
          text(answer, 2000) &&
          (!options || options.includes(answer))
      )
      return [key, answer]
    })
  )
}
