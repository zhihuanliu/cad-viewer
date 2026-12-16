import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

import { callRoute, services } from './host-fixture.mjs'

test('a quoted DWG path in a user message becomes a previewable drawing', async () => {
  const home = await mkdtemp(join(tmpdir(), 'et-dsh-test-'))
  process.env.DSH_HOME = home
  const drawing = join(home, 'drawing.dwg')
  await writeFile(drawing, Buffer.from('DWG fixture'))
  const { apply } = await import('../dist/package/index.js?local-path-test')
  const routes = new Map()
  let onEvent
  apply({
    ...services(home),
    typertGateway: {
      invoke: async () => ({
        data: await readFile(drawing),
        offset: 0,
        eof: true
      })
    },
    on: (_name, callback) => {
      onEvent = callback
    },
    effect: callback => {
      callback()
    },
    webServer: {
      register: route => {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      }
    }
  })
  const pathWrite = onEvent(
    { id: 'session-test' },
    {
      type: 'user/message',
      data: {
        source: { kind: 'user' },
        content: [{ type: 'text', text: `打开 @"${drawing}"` }]
      }
    }
  )
  const uploadWrite = onEvent(
    { id: 'session-test' },
    {
      type: 'user/message',
      data: {
        source: { kind: 'user' },
        content: [
          {
            type: 'text',
            text: `> ${JSON.stringify({ type: 'cad-context/v1', source: { path: drawing } })}`
          },
          {
            type: 'file',
            attachment: { attachmentId: 'other', name: 'other.dxf', bytes: 8 }
          }
        ]
      }
    }
  )
  const indexFile = join(home, 'et-cad', 'attachments', 'session-test.json')
  // Queue both events before awaiting the listener's writes, even on slow disks.
  await Promise.all([pathWrite, uploadWrite])
  const refs = JSON.parse(await readFile(indexFile, 'utf8'))
  assert.equal(refs?.length, 2)
  assert.equal(refs[0].path, drawing)
  const request = new Request(
    `http://localhost/et-dsh/attachment/session-test/${encodeURIComponent(refs[0].attachmentId)}`
  )
  const response = await callRoute(routes.get('/et-dsh/attachment'), request)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'DWG fixture')

  const previousIndex = await readFile(indexFile, 'utf8')
  const event = {
    type: 'user/message',
    data: {
      source: { kind: 'user' },
      content: [
        { type: 'file', attachment: { attachmentId: 'new', name: 'new.dxf' } }
      ]
    }
  }
  const list = () =>
    callRoute(
      routes.get('/et-dsh/attachments'),
      new Request('http://localhost/et-dsh/attachments/session-test')
    )
  for (const invalidIndex of ['{"incomplete":', '{}']) {
    await writeFile(indexFile, invalidIndex)
    await onEvent({ id: 'session-test' }, event)
    assert.equal(await readFile(indexFile, 'utf8'), invalidIndex)
    assert.equal((await list()).status, 500)
  }
  await writeFile(indexFile, previousIndex)
  await onEvent({ id: 'session-test' }, event)
  assert.deepEqual(
    (await (await list()).json()).map(ref => ref.attachmentId),
    [...refs.map(ref => ref.attachmentId), 'new']
  )
})
