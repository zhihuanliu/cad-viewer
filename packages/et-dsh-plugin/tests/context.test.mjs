import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  selectedBounds,
  selectedObjectIds,
  selectedPoint
} from '../viewer/context.ts'

test('point markups preserve finite WCS coordinates from the active layout', () => {
  for (const type of ['text', 'symbol', 'stamp']) {
    const record = {
      layoutId: 'model',
      geometry: { type, position: { x: 0, y: -1.5 } }
    }
    assert.deepEqual(selectedPoint(record, 'model'), [0, -1.5])
    assert.equal(selectedPoint(record, 'paper'), undefined)
  }
})

test('rectangle keeps WCS precision and normalizes reverse corner order', () => {
  const record = {
    layoutId: 'model',
    geometry: {
      type: 'rect',
      corner1: { x: 30.125, y: -50.5 },
      corner2: { x: -21.125, y: 10.25 }
    }
  }
  assert.deepEqual(
    selectedBounds(record, 'model'),
    [-21.125, -50.5, 30.125, 10.25]
  )
  assert.equal(selectedBounds(record, 'paper'), undefined)
  assert.equal(selectedBounds(undefined, 'model'), undefined)
  record.geometry.corner2 = { x: Infinity, y: 0 }
  assert.equal(selectedBounds(record, 'model'), undefined)
  record.geometry.corner2 = { ...record.geometry.corner1 }
  assert.equal(selectedBounds(record, 'model'), undefined)
})

test('only resolved model-space objects are shared from a mixed selection', () => {
  const entities = new Map([
    ['A1', { ownerId: 'model' }],
    ['B1', { ownerId: 'paper' }],
    ['TEMP_1', { ownerId: 'model' }],
    ['A2', { ownerId: 'model' }]
  ])
  const blockTable = { getEntityById: id => entities.get(id) }
  assert.deepEqual(
    selectedObjectIds(
      ['TEMP_1', 'A1', 'B1', 'missing', 'A2'],
      blockTable,
      'model'
    ),
    ['A1', 'A2']
  )
})
