import assert from 'node:assert/strict'
import { test } from 'node:test'

import { apply } from '../dist/package/index.js'

test('routes leave with the Cordis plugin scope and can be registered again', () => {
  const routes = new Set()
  const mount = () => {
    const cleanups = []
    apply({
      on: () => () => {},
      effect: callback => {
        cleanups.push(callback())
      },
      webServer: {
        register: route => {
          const key = `${route.kind}:${route.path}`
          assert.equal(routes.has(key), false, `duplicate route ${key}`)
          routes.add(key)
          return () => routes.delete(key)
        }
      }
    })
    return () => cleanups.forEach(cleanup => cleanup())
  }

  const expected = new Set([
    'prefix:/et-dsh/viewer',
    'prefix:/et-dsh/attachment',
    'prefix:/et-dsh/attachments',
    'prefix:/et-dsh/drawings',
    'prefix:/et-dsh/tasks'
  ])
  const unmount = mount()
  assert.deepEqual(routes, expected)
  unmount()
  assert.equal(routes.size, 0)
  const unmountAgain = mount()
  assert.deepEqual(routes, expected)
  unmountAgain()
})
