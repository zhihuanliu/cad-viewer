export interface ReactLike {
  createElement: (
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => void
  useRef: <T>(initial: T) => { current: T }
  useState: <T>(initial: T) => [T, (next: T | ((prev: T) => T)) => void]
}

export interface InputActions {
  insertQuote: (text: string, summary?: unknown) => boolean
  submit?: () => void
}


export type AcUiWorkbench = 'design' | 'review'
export interface AcUiDestination {
  drawingId?: string
  version?: number
  attachmentId?: string
}
interface Entry {
  label: string
  current(): string | undefined
  select(panel: string | null): void
}
interface Registry {
  entries: Map<AcUiWorkbench, Entry>
  listeners: Set<() => void>
  last: Map<string,AcUiWorkbench>
  targets: Map<string,AcUiDestination>
  unread: Set<string>
}
// Each independently installed bundle has its own module scope. Only share
// navigation metadata inside this tab. No file, token or chat text goes here.
const registryKey=Symbol.for('mlightcad.dsh.navigation.v1')
function registry(): Registry {
  const host = window as unknown as { [registryKey]?: Registry }
  return host[registryKey] ??= {
    entries:new Map(),listeners:new Set(),last:new Map(),targets:new Map(), unread:new Set()
  }
}
function notify(){
  for(const listener of registry().listeners)listener()
}
/** Bind a panel to the current DSH layout for its plugin lifetime. */
export function acuiRegisterWorkbench(kind:AcUiWorkbench,label:string,current:Entry['current'],select:Entry['select']){
  const value={label,current,select}
  const state=registry()
  state.entries.set(kind,value)
  notify()
  return ()=>{
    if(state.entries.get(kind)!==value)return
    state.entries.delete(kind)
    if(!state.entries.size) {
      state.last.clear()
      state.targets.clear()
      state.unread.clear()
    }
    notify()
  }
}
/** Returns whether this tab actually has the destination plugin installed. */
export function acuiAvailable(kind:AcUiWorkbench){
  return registry().entries.has(kind)
}
/** Look up a navigation hint. The destination must authorize the file again. */
export function acuiDestination(session:string, kind:AcUiWorkbench){
  return registry().targets.get(kind+'/'+session)
}
/** Remember one drawing for the return journey without copying its contents. */
export function acuiRemember(session:string,kind:AcUiWorkbench,target?:AcUiDestination){
  const state=registry()
  state.last.set(session,kind)
  if(target)state.targets.set(kind+'/'+session,target)
  if(kind==='review')state.unread.delete(session)
}
/** Dispatch only to the currently interactive conversation. */
export function acuiNavigate(session:string, target:AcUiWorkbench|'chat',hint?:AcUiDestination){
  const state=registry()
  const kind=target==='chat'?state.last.get(session)??'design':target
  const entry=state.entries.get(kind)
  if(!entry || entry.current()!==session)return false
  if(target!=='chat')acuiRemember(session,target,hint)
  entry.select(target==='chat'?null:target==='design'?'et-workbench':'cad-review')
  return true
}
/** Never infer an association from the size of the workspace catalogue. */
export function acuiInitialDrawing(attachments:readonly {attachmentId:string}[],versions:readonly string[],last?:string){
  if(last && (attachments.some(a=>a.attachmentId===last)||versions.includes(last)))return last
  return attachments.length===1?attachments[0].attachmentId:undefined
}

/** Register a single draggable shortcut even when both bundles have a dock slot. */
export function acuiWorkbenchDock(react:ReactLike,owner:AcUiWorkbench){
  const {createElement:h,useEffect,useRef,useState}=react
  return function Dock({session}:{session?:{id:string}}){
    const state=registry()
    const [menu,setMenu]=useState(false)
    const [,refresh]=useState(0)
    const ref=useRef<HTMLDivElement|null>(null)
    const drag=useRef<{x:number;y:number;left:number;top:number;moved:boolean}|null>(null)
    const id=session?.id
    const primary=state.entries.has('design')?'design':'review'
    useEffect(()=>{
      const update=()=>refresh(n=>n+1)
      state.listeners.add(update)
      return ()=>{state.listeners.delete(update)}
    },[])
    useEffect(()=>{
      if (!ref.current)return
      const move=()=>{
        try {
          const pref=JSON.parse(sessionStorage.getItem('cad.dock.position')??'null')
          if(pref && ref.current && Number.isFinite(pref.top)){
            ref.current.style.top=Math.min(Math.max(8,pref.top),Math.max(8,window.innerHeight-68))+'px'
            ref.current.style.bottom='auto'
            ref.current.style.left=pref.left?'12px':'auto'
            ref.current.style.right=pref.left?'auto':'20px'
          }
        }catch{ /* Storage is optional in restricted webviews. */ }
      }
      move()
      window.addEventListener('resize',move)
      return ()=>window.removeEventListener('resize',move)
    },[id,primary])
    if(!id || primary!==owner || state.entries.get(owner)?.current()!==id)return null
    const last=state.last.get(id)
    const active=last && state.entries.has(last)?last:owner
    const go=(kind:AcUiWorkbench)=>{setMenu(false);acuiNavigate(id,kind)}
    const button={background:'transparent',border:0,color:'inherit',padding:'9px 12px',cursor:'pointer',fontWeight:600}
    return h('div',{ref,'data-cad-dock':'',style:{position:'fixed',right:20,bottom:174,zIndex:1200,display:'flex',background:'#195fc0',color:'white',borderRadius:18,boxShadow:'0 3px 12px #14224438'},
      onKeyDown:(e:KeyboardEvent)=>{if(e.key==='Escape')setMenu(false)}},
      h('button',{type:'button',style:{...button,touchAction:'none'},title:state.entries.get(active)?.label,
        onPointerDown:(e:PointerEvent)=>{
          if(e.button!==0||!ref.current)return
          const {left,top}=ref.current.getBoundingClientRect()
          drag.current={left,top,x:e.clientX,y:e.clientY,moved:false}
          ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        },
        onPointerMove:(e:PointerEvent)=>{
          const p=drag.current, el=ref.current
          if(!p||!el||!(e.buttons&1))return
          const dx=e.clientX-p.x,dy=e.clientY-p.y
          if(!p.moved && Math.hypot(dx,dy)<6)return
          p.moved=true
          Object.assign(el.style,{left:Math.max(8,Math.min(innerWidth-el.offsetWidth-8,p.left+dx))+'px',top:Math.max(8,Math.min(innerHeight-el.offsetHeight-8,p.top+dy))+'px',right:'auto',bottom:'auto'})
        },
        onPointerUp:()=>{
          const el=ref.current
          if(!el||!drag.current?.moved)return
          const left=el.offsetLeft<innerWidth/2
          Object.assign(el.style,{left:left?'12px':'auto',right:left?'auto':'20px'})
          try {sessionStorage.setItem('cad.dock.position',JSON.stringify({left,top:el.offsetTop}))}catch{ /* no persistent preferences */ }
        },
        onPointerCancel:()=>{drag.current=null},
        onClick:(e:MouseEvent)=>{if(!e.detail||!drag.current?.moved)go(active);drag.current=null}
      },state.unread.has(id)?'CAD •':'CAD'),
      state.entries.size>1?h('button',{type:'button',style:button,'aria-expanded':menu,'aria-label':Array.from(state.entries.values(),v=>v.label).join(' / '),onClick:()=>setMenu(v=>!v)},'⌄'):null,
      menu?h('div',{style:{position:'absolute',...(ref.current && ref.current.offsetTop<105?{top:'115%'}:{bottom:'115%'}),...(ref.current && ref.current.offsetLeft<innerWidth/2?{left:0}:{right:0}),background:'#17365d',borderRadius:8,whiteSpace:'nowrap',display:'grid'}},
        ...Array.from(state.entries,([kind,entry])=>h('button',{key:kind,type:'button',style:button,onClick:()=>go(kind)},entry.label))):null)
  }
}
