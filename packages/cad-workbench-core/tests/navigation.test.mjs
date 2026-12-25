import assert from 'node:assert/strict'
import test from 'node:test'
import { acuiInitialDrawing, acuiRegisterWorkbench, acuiDestination, acuiNavigate, acuiAvailable } from '../src/dsh/client/index.ts'

test('choose one attachment, never guess among multiple or open an unrelated workspace drawing',()=>{
const a={attachmentId:'a'},b={attachmentId:'b'}
assert.equal(acuiInitialDrawing([a],[],undefined),'a')
assert.equal(acuiInitialDrawing([a,b],[],undefined),undefined)
assert.equal(acuiInitialDrawing([a,b],[],'b'),'b')
assert.equal(acuiInitialDrawing([],['version:d-abc:1'],undefined),undefined)
assert.equal(acuiInitialDrawing([],['version:d-abc:1'],'version:d-abc:1'),'version:d-abc:1')
assert.equal(acuiInitialDrawing([],[], 'private'),undefined)
})

test('two independently registered plugins route a pinned version only within the selected conversation',()=>{
globalThis.window={}
let active='a'
const panels=[]
const register=kind=>acuiRegisterWorkbench(kind,kind,()=>active,p=>panels.push(p))
const dispose=register('design')
const ref={drawingId:'d-0123456789abcdef0123',version:3}
assert.equal(acuiNavigate('a','review',ref),false)
const remove=register('review')
assert.equal(acuiAvailable('design'),true)
assert.equal(acuiNavigate('b','review',ref),false)
assert.equal(acuiNavigate('a','review',ref),true)
assert.equal(acuiDestination('b','review'),undefined)
assert.deepEqual(acuiDestination('a','review'),ref)
active='b'
assert.equal(acuiNavigate('a','chat'),false)
assert.deepEqual(panels,['cad-review'])
remove()
assert.equal(acuiAvailable('review'),false)
dispose()
})
