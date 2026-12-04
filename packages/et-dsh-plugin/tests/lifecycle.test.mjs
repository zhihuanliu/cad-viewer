import assert from 'node:assert/strict'
import { test } from 'node:test'

import { apply } from '../index.js'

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

  const unmount = mount()
  assert.equal(routes.size, 4)
  unmount()
  assert.equal(routes.size, 0)
  const unmountAgain = mount()
  assert.equal(routes.size, 4)
  unmountAgain()
})
