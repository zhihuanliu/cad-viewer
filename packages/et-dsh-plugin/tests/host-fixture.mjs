/** 在路由边界模拟宿主已认证的调用者与独立工作区。 */
import {Readable} from 'node:stream'
export const owner = { principal: {kind:'owner'} }
export function services(root) {
  return {
    remoteAccess:{decide:({principal})=>({kind:principal.kind==='owner'?'allow':'deny'})},
    workspaceFiles:{scopeOf:async sessionId=>({sessionId, workspaceRoot:root})},
    workspaceRegistry:{list:()=>[],resolveByPath:async path=>({id:path})}
  }
}
export async function callRoute(route,request,peer=owner) {
  if(route.resource) return route.resource(request,peer)
  const req=Readable.from(request.body??[])
  Object.assign(req,{url:request.url,method:request.method,headers:Object.fromEntries(request.headers)})
  let status,headers,bytes
  await route.handler(req,{writeHead(code,fields){status=code;headers=fields},end(value){bytes=value}},peer)
  return new Response(bytes,{status,headers})
}
