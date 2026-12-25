import assert from 'node:assert/strict'
import { test } from 'node:test'

import { JSDOM } from 'jsdom'

import { acuiReviewMessages } from '../src/messages.ts'
import { acuiRenderEvidence } from '../src/review-ui/AcUiReviewEvidence.ts'

function render(data, ui, answers) {
  const root = new JSDOM().window.document.body
  const read = acuiRenderEvidence(
    root,
    data,
    acuiReviewMessages.zh,
    ui,
    answers
  )
  return { root, read }
}

test('chooses comparison, table, cards and checklist by data shape', () => {
  const comparison = render({
    expected_value: 0,
    actual_value: null,
    deviation: 0
  }).root
  assert.ok(comparison.querySelector('[data-kind="comparison"]'))
  assert.match(comparison.textContent, /期望值0/)
  assert.match(comparison.textContent, /实际值—/)
  const rows = render([
    { name: 'A', length: 0 },
    { name: 'B', radius: 2 }
  ]).root
  assert.equal(rows.querySelectorAll('table tbody tr').length, 2)
  assert.match(rows.textContent, /radius/)
  const cards = render([
    { name: 'A', points: [1, 2] },
    { name: 'B', points: [2, 3] }
  ]).root
  assert.ok(cards.querySelector('[data-kind="cards"]'))
  const list = render(['A', 'B']).root
  assert.equal(list.querySelectorAll('li').length, 2)
})

test('renders expressions as text, safely falls back for unknown and malformed hints', () => {
  const value = '<img src=x onerror="alert(1)">'
  for (const type of ['html', 'table', 'form', '__proto__']) {
    const { root } = render({ note: value }, { type, template: value })
    assert.equal(root.querySelector('img,script,iframe,input'), null)
    assert.ok(root.textContent.includes(value))
  }
  assert.equal(render(null).root.textContent, '—')
})

test('field-shaped evidence cannot create answers the Host will reject without an explicit form', () => {
  const data = { fields: [{ key: 'note', label: 'Note' }] }
  for (const ui of [undefined, { type: 'cards' }, { type: 'custom' }]) {
    const { root, read } = render(data, ui)
    assert.equal(root.querySelector('input'), null)
    assert.equal(read(), undefined)
    assert.match(root.textContent, /Note/)
  }
})

test('form answers come only from declared fields and can be reopened read-only', () => {
  const data = {
    fields: [
      { key: 'note', label: 'Note' },
      { key: 'result', label: 'Result', options: ['A', 'B'] }
    ]
  }
  const { root, read } = render(data, { type: 'form' })
  root.querySelector('input').value = 'ok'
  root.querySelector('select').value = 'B'
  const answers = read()
  assert.deepEqual({ ...answers }, { note: 'ok', result: 'B' })
  const saved = render(data, undefined, answers).root
  assert.equal(saved.querySelector('input').value, 'ok')
  assert.equal(saved.querySelector('input').disabled, true)
  assert.equal(saved.querySelector('select').value, 'B')
})

test('all locales include translated review controls', () => {
  const keys = Object.keys(acuiReviewMessages.en).sort()
  for (const labels of Object.values(acuiReviewMessages)) {
    assert.deepEqual(Object.keys(labels).sort(), keys)
    assert.ok(Object.values(labels).every(label => label.trim()))
  }
})
