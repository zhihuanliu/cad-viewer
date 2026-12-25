import fs from 'node:fs'
import {buildSync} from 'esbuild'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const fd=fs.openSync('D:/Program Files (x86)/DeepSeekHarness/resources/app.asar','r'),head=Buffer.alloc(16);fs.readSync(fd,head,0,16,0);const size=head.readUInt32LE(12),buf=Buffer.alloc(size);fs.readSync(fd,buf,0,size,16);const files={};function walk(n,p){for(const [k,v] of Object.entries(n.files)){if(v.files)walk(v,p+k+'/');else files[p+k]=v}}walk(JSON.parse(buf),'');function readfile(p){const f=files[p],b=Buffer.alloc(f.size);fs.readSync(fd,b,0,b.length,8+head.readUInt32LE(4)+Number(f.offset));return b.toString()};
const runtime=buildSync({stdin:{resolveDir:process.cwd()+'/../../../deepseek-harness/packages/client/ui-conversation',contents:`window.deps={react:require('react'),'react/jsx-runtime':require('react/jsx-runtime'),'react-dom':require('react-dom'),client:require('react-dom/client'),'@deepseek-ai/dsh-client-store':require('@deepseek-ai/dsh-client-store'),'@deepseek-ai/cordis':{Service:class{}},zod:require('zod')}`},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text
/** 在浏览器内验证 DSH 静态路由、DWG/DXF 打开协议和工具栏。 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import {
  AcDbDatabase,
  AcDbLayerTableRecord,
  AcDbLine
} from '@mlightcad/data-model'
import { chromium } from 'playwright'

import { exportDxfBytes } from '../viewer/changes.ts'
import { callRoute, services } from './host-fixture.mjs'

const home = await mkdtemp(join(tmpdir(), 'et-dsh-preview-'))
process.env.DSH_HOME = home
const { apply } = await import('../dist/browser-test/index.js')
const sessionId = 'preview'
const drawings = [
  {
    attachmentId: 'dxf',
    name: 'minimal-line.dxf',
    path: new URL(
      '../../cad-editor-demo/e2e/fixtures/minimal-line.dxf',
      import.meta.url
    )
  },
  {
    attachmentId: 'dwg',
    name: 'patient-chairs.dwg',
    path: new URL('../../cad-workbench-core/static/cad-data/data/patient-chairs.dwg', import.meta.url)
  }
]
const root = join(home, 'et-cad', 'attachments')
await mkdir(root, { recursive: true })
await writeFile(
  join(root, `${sessionId}.json`),
  JSON.stringify(
    drawings.map(({ attachmentId, name }) => ({ attachmentId, name }))
  )
)

const routes = []
apply({
  ...services(home),
  on() {},
  effect: callback => callback(),
  webServer: { register: route => routes.push(route) },
  attachments: {
    async *readFileStream({ attachmentId }) {
      yield await readFile(
        drawings.find(item => item.attachmentId === attachmentId).path
      )
    }
  }
})

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname === '/favicon.ico') {
    response.writeHead(204).end()
    return
  }
  if (url.pathname === '/') {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<html lang="zh-CN"><script>
      window.messages = []
      addEventListener('message', event => window.messages.push(event.data))
    </script><iframe allowfullscreen width="420" height="650" src="/et-dsh/viewer/?session=${sessionId}"></iframe>`)
    return
  }
  try {
    const route = routes.find(
      route =>
        url.pathname === route.path || url.pathname.startsWith(route.path + '/')
    )
    if (!route) {
      response.writeHead(404).end()
      return
    }
    const method = request.method ?? 'GET'
    let body
    if (method === 'POST' || method === 'PUT') {
      body = await new Promise(resolve => {
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => resolve(Buffer.concat(chunks)))
      })
    }
    const result = await callRoute(
      route,
      new Request(url, { method, headers: request.headers, body })
    )
    response.writeHead(result.status, Object.fromEntries(result.headers))
    response.end(Buffer.from(await result.arrayBuffer()))
  } catch (error) {
    response.writeHead(500).end(String(error))
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.ET_DSH_TEST_BROWSER,
    args: [
      '--enable-webgl',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader'
    ]
  })
  const page = await browser.newPage({ locale: 'en-US' })
  const origin = `http://127.0.0.1:${server.address().port}`
  const fontsUrl = `${origin}/et-dsh/viewer/cad-data/fonts/`
  const externalRequests = []
  page.on('console',m=>console.log(m.text().slice(0,190)))
  await page.route(/^https?:\/\//, route => {
    const url = route.request().url()
    if (new URL(url).origin === origin) return route.continue()
    externalRequests.push(url)
    return route.abort()
  })
  const catalogResponse = await page.request.get(`${fontsUrl}fonts.json`)
  assert.ok(catalogResponse.ok())
  const [font] = await catalogResponse.json()
  const fontResponse = await page.request.get(
    new URL(encodeURIComponent(font.file), fontsUrl).href
  )
  assert.ok(fontResponse.ok())
  assert.ok((await fontResponse.body()).length > 0)
  page.on('pageerror', error => console.error(error))
  page.on('console', message => {
    if (message.type() === 'error') console.error(message.text())
  })
await page.goto(origin)
await page.evaluate(()=>{document.body.innerHTML='<div id="app"></div>';window.__ModuleLoader__={load({factory,id,chunk}){window.deps[chunk?'./'+chunk:id+'/client']=factory(key=>window.deps[key])}}})
await page.addScriptTag({content:runtime})
for(const n of ['client-ui-primitives','client-ui-slots','client-ui-conversation','message-quotes']){
let code=readfile('dsh/node_modules/@deepseek-ai/dsh-'+n+'/lib/client.js')
if(n==='client-ui-conversation')code=code.replace('return module.exports}', 'return {SessionInputShell,QuoteNodeView}}')
if(n==='message-quotes')code=code.replace('return module.exports}', 'return {QuotedUserText}}')
await page.addScriptTag({content:code})
}
await page.addScriptTag({path:'dist/package/client.js'})
await page.evaluate(()=>{
 const {SessionInputShell,QuoteNodeView}=deps['@deepseek-ai/dsh-client-ui-conversation/client']
 const {QuotedUserText}=deps['@deepseek-ai/dsh-message-quotes/client']
 const R=deps.react,h=R.createElement
 const slots=new Map()
 const plugin=deps['@local/cad-design-dsh-plugin/client']
 window.shell=new SessionInputShell({actx:{},defaultSink:async(text)=>{window.sent=text;return {kind:'success'}},commandAttachments:{serialize:async()=>[],release(){},unsupportedNotice:()=>''},quoteRemoveLabel:()=> 'Remove'})
 shell.actions.insertQuote('{"sample":1}')
 shell.actions.insertQuote('{"sample":2}')
 console.log('draft projection',shell.snapshot.draft)
 shell.setDraft('')
 plugin.apply({effect:f=>f(),locale:{register(){},bind:()=>key=>key},sidebarRightTabs:{register(){}},sidebarRight:{openTab:(_,nav)=>window.opened=nav},slots:{inject:(_,f)=>f(),register:({name},component)=>slots.set(name,component)}})
 const Panel=slots.get('sidebar.right.pane.tab'),Bridge=slots.get('conversation.input.left')
 const props={sessionId:'preview',useTabInfo:()=>({tab:{navigation:{params:{name:'minimal-line.dxf'}}}}),inputActions:shell.actions,useInput:sel=>sel(R.useSyncExternalStore(shell.state.subscribe,shell.state.getSnapshot))}
 function App(){
 const snap=R.useSyncExternalStore(shell.state.subscribe,shell.state.getSnapshot)
 const items=shell.draftSnapshot.quotes??[]
 return h('div',{},h('div',{style:{height:'600px',width:'960px'}},h(Panel,props)),h(Bridge,props),items.map((q,i)=>h(QuoteNodeView,{key:i,editor:shell.editor,nodeKey:'q'+i,text:q.text,summary:q.summary,labels:{remove:'Remove'}})),window.sent&&h(QuotedUserText,{node:{data:{text:window.sent.split('\n')[0].slice(2)}}}))
 }
 deps.client.createRoot(document.getElementById('app')).render(h(App))
})
const viewer=page.frameLocator('iframe')
await viewer.locator('[data-action=quote]').click({timeout:12000})
const canvas=viewer.locator('.ml-cad-container canvas').first(),box=await canvas.boundingBox()
console.log('box',box)
const drag=async x=>{await page.mouse.move(box.x+x,box.y+64);await page.mouse.down();await page.mouse.move(box.x+x+90,box.y+134,{steps:3});await page.mouse.up()}
await drag(100)
await page.waitForFunction(()=>shell.draftSnapshot.quotes?.length===1,undefined,{timeout:7000})
await drag(240)
await page.waitForFunction(()=>shell.draftSnapshot.quotes?.length===2,undefined,{timeout:7000})
await page.evaluate(()=>shell.paste(' compare both'))
const alpha=()=>viewer.locator('[data-quote-overlay]').evaluate(async el=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return [135,275].map(x=>el.getContext('2d').getImageData(x,100,1,1).data[3])})
const values=await alpha()
console.log('after typing',values,await page.evaluate(()=>shell.snapshot.draft.slice(-42)))
assert.ok(values.every(a=>a>0))
const card=page.locator('[data-quote-preview-text]').first()
await card.hover()
const hover=await alpha()
console.log('hover',hover)
assert.ok(hover[0]>hover[1])
await card.click()
await page.waitForFunction(()=>messages.some(m=>m.type==='cad.ref-located'&&m.ok),undefined,{timeout:5000})
await page.evaluate(()=>shell.submit('queue'))
await page.waitForFunction(()=>window.sent&&shell.snapshot.draft==='')
await page.locator('[data-quote-preview-text]').first().click()
await page.waitForFunction(()=>messages.filter(m=>m.type==='cad.ref-located'&&m.ok).length===2,undefined,{timeout:5000})
console.log('draft and history passed')
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(home, { recursive: true, force: true })
}
