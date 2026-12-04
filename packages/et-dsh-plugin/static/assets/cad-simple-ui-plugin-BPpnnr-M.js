import{d as C,bm as ft,bn as xe,b as te,x as g,aV as ge,bo as vt,bp as xt,bq as Q,w as O,E as se,br as Ue,D as J,bc as gt,bs as ke,$ as oe,bt as kt,bu as yt,bv as ye,h as ee,bw as le,bx as wt,by as $,bz as Pt,bA as Lt,bB as Mt,bC as Ct,bD as Et,bE as we,bF as Tt,bG as It,bH as St,bI as Ot,bJ as At,bK as Pe,bL as Dt,bM as zt,bN as Nt,L as Bt,bO as Rt,bP as Vt,bQ as _e,bR as Ht,bS as Ut,aP as _t,bT as Le,bU as Me,bV as Ce,bW as Ft}from"./main-CePPmEap.js";import{bX as jo,bY as Wo,bZ as Qo}from"./main-CePPmEap.js";const Fe=500,$t=/[̀-ͯ]/g,ue=/\s+/g;function ae(r,e=!1){let t=r.normalize("NFKC").replace(ue," ").trim();return e||(t=t.normalize("NFD").replace($t,"").toLowerCase()),t}function Y(r){const e=/\\(U\+[0-9a-fA-F]{4}|[PX~SfFHWTQCcAaRrpLlOoKk\\{}])|[{}]/g,t=[];let a=0,o=!1,l;for(;l=e.exec(r);){t.push(r.slice(a,l.index));const i=l[1];let n="";if(i!=null&&i.startsWith("U+"))n=String.fromCharCode(parseInt(i.slice(2),16));else if(i==="P"||i==="X"||i==="~")n=" ";else if(i==="\\"||i==="{"||i==="}")n=i;else if(i&&/[SfFHWTQCcAaRrp]/.test(i)){const s=o?-1:r.indexOf(";",e.lastIndex);if(s===-1)o=!0,n=l[0];else{if(i==="S"){const c=r.slice(e.lastIndex,s),d=c.search(/[\^#/]/);if(d===-1)n=c;else{const h=c.slice(d+1);n=c.slice(0,d)+(h?`/${h}`:"")}}e.lastIndex=s+1}}t.push(n),a=e.lastIndex}return t.push(r.slice(a)),$e(t.join("")).replace(ue," ").trim()}function $e(r){return r.replace(/%%[cC]/g,"Ø").replace(/%%[dD]/g,"°").replace(/%%[pP]/g,"±")}function q(r){return typeof r=="string"?$e(r).normalize("NFKC").replace(ue," ").trim():""}function Ee(r,e,t){var i;const a=t.get(e);if(a!==void 0)return a;const o=(i=r.tables.layerTable)==null?void 0:i.getAt(e),l=!(o!=null&&o.isOff||o!=null&&o.isFrozen);return t.set(e,l),l}function X(r){const e=r.position??r.location??r.textLocation??r.textPosition??{x:0,y:0};return{x:Number(e.x)||0,y:Number(e.y)||0}}function Zt(r,e){const t=new Array(16);for(let a=0;a<4;a++)for(let o=0;o<4;o++){let l=0;for(let i=0;i<4;i++)l+=r[i*4+o]*e[a*4+i];t[a*4+o]=l}return t}function Ze(r,e){if(!r)return{x:e.x,y:e.y};const t=Number(e.z)||0;return{x:r[0]*e.x+r[4]*e.y+r[8]*t+r[12],y:r[1]*e.x+r[5]*e.y+r[9]*t+r[13]}}function Te(r){var e;try{const t=(e=r.blockTransform)==null?void 0:e.elements;return Array.isArray(t)&&t.length===16?t:void 0}catch{return}}function Kt(r,e){var o,l;let t;try{t=r.geometricExtents}catch{return}if(!t||!isFinite((o=t.min)==null?void 0:o.x)||!isFinite((l=t.max)==null?void 0:l.x))return;if(!e)return{min:{...t.min},max:{...t.max}};const a=[{x:t.min.x,y:t.min.y},{x:t.max.x,y:t.min.y},{x:t.min.x,y:t.max.y},{x:t.max.x,y:t.max.y}].map(i=>Ze(e,i));return{min:{x:Math.min(...a.map(i=>i.x)),y:Math.min(...a.map(i=>i.y))},max:{x:Math.max(...a.map(i=>i.x)),y:Math.max(...a.map(i=>i.y))}}}const Gt=8;function jt(r,e,t,a={}){var I,V,H,U;const o=a.matchCase===!0,l=a.maxResults??Fe,i=ae(t,o),n={hits:[],truncated:!1};if(!i)return n;const s=r.tables.blockTable.getIdAt(e);if(!s)return n;const c=new Map,d=u=>u!==""&&ae(u,o).includes(i);let h=!1;const b=u=>{if(n.hits.length>=l){n.truncated=!0,h=!0;return}n.hits.push(u)},m=(u,p,w,y,L,v,E={})=>{const S=Kt(w,v);b({entityId:u.entity.objectId,textEntityId:`${p}/${w.objectId}`,kind:y,text:L,layer:u.layer,position:Ze(v,X(w)),...S?{extents:S}:{},...E})},k=(u,p,w,y,L,v)=>{var E,S,T;for(const x of u){if(h)return;const M=x.dxfTypeName;if(M!=="TEXT"&&M!=="MTEXT"&&M!=="INSERT"&&M!=="ATTRIB"&&M!=="ATTDEF"||x.visibility===!1||M==="ATTDEF"&&(x.isInvisible||!(x.isConst||x.isConstMTextAttribute))||x.layer&&x.layer!=="0"&&!Ee(r,x.layer,c))continue;if(M==="INSERT"){if(L>=Gt)continue;const re=Te(x),bt=w&&re?Zt(w,re):re??w,be=`${y}/${x.objectId}`;for(const F of((E=x.attributeIterator)==null?void 0:E.call(x))??[]){if(h)return;if(F.visibility===!1||F.isInvisible)continue;const ve=q(F.textString);d(ve)&&m(p,be,F,"block",ve,w,{tag:F.tag,blockName:x.blockName})}const _=x.blockName;if(!_||v.has(_))continue;const fe=(T=(S=r.tables.blockTable).getAt)==null?void 0:T.call(S,_);if(!fe)continue;v.add(_),k(fe.newIterator(),p,bt,be,L+1,v),v.delete(_);continue}const pe=M==="MTEXT"||M==="ATTDEF"&&x.isConstMTextAttribute&&x.mtext?Y(String((M==="MTEXT"?x:x.mtext).contents??"")):q(x.textString);d(pe)&&m(p,y,x,p.kind,pe,w,M==="ATTDEF"?{tag:x.tag}:{})}},P=u=>{var p,w;try{const y=u.blockTableRecord;if(y!=null&&y.newIterator)return y;const L=u.dimBlockId,v=L?r.tables.blockTable.getIdAt(L):void 0;if(v)return v;const E=u.blockName;return E?(w=(p=r.tables.blockTable).getAt)==null?void 0:w.call(p,E):void 0}catch{return}};for(const u of s.newIterator()){if(h)break;const p=u.dxfTypeName;if(p!=="TEXT"&&p!=="MTEXT"&&p!=="INSERT"&&p!=="DIMENSION"&&p!=="MULTILEADER"&&p!=="ACAD_TABLE"||u.visibility===!1||!Ee(r,u.layer,c))continue;if(p==="INSERT"){for(const v of((I=u.attributeIterator)==null?void 0:I.call(u))??[]){if(h)break;if(v.visibility===!1||v.isInvisible)continue;const E=q(v.textString);d(E)&&b({entityId:u.objectId,textEntityId:v.objectId,kind:"attribute",text:E,tag:v.tag,blockName:u.blockName,layer:u.layer,position:X(v)})}const y=u.blockName,L=y?(H=(V=r.tables.blockTable).getAt)==null?void 0:H.call(V,y):void 0;L&&!h&&k(L.newIterator(),{entity:u,kind:"block",layer:u.layer},Te(u),String(u.objectId),1,new Set([y]));continue}if(p==="DIMENSION"||p==="ACAD_TABLE"){const y=p==="DIMENSION"?"dimension":"table",L={entity:u,kind:y,layer:u.layer},v=P(u),E=n.hits.length;if(v&&k(v.newIterator(),L,void 0,String(u.objectId),1,new Set),v&&n.hits.length>E)continue;const S=[];if(p==="DIMENSION"){const T=String(u.dimensionText??"");T&&T!=="<>"&&T!==" "&&S.push(Y(T.replace("<>","")))}else{const T=Number(u.numRows)||0,x=Number(u.numColumns)||0;for(let M=0;M<T;M++)for(let W=0;W<x;W++)try{S.push(Y(String(((U=u.textString)==null?void 0:U.call(u,M,W))??"")))}catch{}}for(const T of S){if(h)break;d(T)&&b({entityId:u.objectId,textEntityId:`${u.objectId}/${n.hits.length}`,kind:y,text:T,layer:u.layer,position:X(u)})}continue}const w=p==="MTEXT"||p==="MULTILEADER"?Y(String(u.contents??"")):q(u.textString);d(w)&&b({entityId:u.objectId,textEntityId:u.objectId,kind:p==="MTEXT"?"mtext":p==="MULTILEADER"?"leader":"text",text:w,layer:u.layer,position:X(u)})}return n}function Wt(r,e,t=!1,a=60){if(r.length<=a)return r;const o=ae(e,t),l=ae(r,t).indexOf(o),i=Math.max(0,Math.min(l-15,r.length-a)),n=r.slice(i,i+a);return`${i>0?"…":""}${n}${i+a<r.length?"…":""}`}function Qt(r){var a;const e=(a=r.objects)==null?void 0:a.layout;if(!(e!=null&&e.newIterator))return[];const t=[];for(const o of e.newIterator())o.blockTableRecordId&&t.push({name:o.layoutName??"",btrId:o.blockTableRecordId,tabOrder:Number(o.tabOrder)||0});return t.sort((o,l)=>o.tabOrder-l.tabOrder||o.name.localeCompare(l.name))}function Yt(r,e,t){const a=t.maxResults??Fe,o=Qt(r),l=s=>{var c;return((c=o.find(d=>d.btrId===s))==null?void 0:c.name)??""};let i;t.scope==="layout"||o.length===0?i=[{btrId:t.currentLayoutId,name:l(t.currentLayoutId)}]:i=o.map(s=>({btrId:s.btrId,name:s.name}));const n={hits:[],truncated:!1};for(const s of i){const c=jt(r,s.btrId,e,{matchCase:t.matchCase,maxResults:a-n.hits.length});for(const d of c.hits)n.hits.push({...d,layoutId:s.btrId,layoutName:s.name});if(c.truncated){n.truncated=!0;break}}return n}function he(...r){return`<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 1024 1024">${r.map(t=>`<path fill="currentColor" d="${t}"/>`).join("")}</svg>`}const qt='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M10.4379 15.2979h.002l4.86-4.86-9.722-4.86 4.86 9.72Zm7.562-5.298-3.434 3.434 3.2 3.2-1.132 1.132-3.2-3.2-3.434 3.434-7.6-15.6 15.6 7.6Z"/></svg>',Xt='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M15.08 12.8537l.002-.002V5.5897c0-.422-.652-.414-.652 0v3.466c0 .938-1.482.95-1.482 0v-4.83c0-.414-.6381-.414-.6381 0h-.014v4.83c.014.95-1.482.95-1.482 0V3.4437c0-.42-.638-.414-.638 0v5.612c0 .95-1.494.95-1.494 0V4.2317c0-.408-.64-.42-.64 0v6.756c0 .802-1.094 1.088-1.494.388-.26-.446-.518-.892-.776-1.338-.338-.482-1.1-.15-.794.38.326.566.652 1.132.978 1.698.006.012.014.026.02.04.552.946 1.106 1.89 1.658 2.834.19.3.422.578.666.802h-.006c.672.61 1.528.964 2.418 1.052.888.06 1.7921-.124 2.5601-.612.3-.19.572-.416.816-.68.326-.368.57-.776.734-1.204.176-.482.258-.97.258-1.494Zm-.91-8.608-.004-.002c.958-.38 2.058.244 2.058 1.346v7.266c0 .652-.108 1.29-.332 1.894-.216.564-.53 1.114-.964 1.576-.318.34-.666.632-1.046.884-.978.612-2.1461.862-3.2601.774-1.128-.102-2.228-.564-3.098-1.352-.326-.292-.612-.646-.87-1.034-.558-.96-1.114-1.92-1.672-2.88l-.012-.028c-.326-.568-.652-1.138-.978-1.706-.59-1.018.068-2.186 1.156-2.336.536-.074 1.126.116 1.562.72.026.028.04.062.054.096.04.074.082.146.122.218V4.2337c0-1.176 1.244-1.788 2.202-1.278.42-1.278 2.378-1.264 2.792-.014.9721-.51 2.2221.102 2.2221 1.284v.06c.022-.014.046-.026.068-.04Z"/></svg>',Ke='<path fill="currentColor" d="M9.3333 14.125 5.875 10.6667V14.125H9.3333Zm4.7917-3.4583-3.4583 3.4583H14.125V10.6667ZM10.6667 5.875 14.125 9.3333V5.875H10.6667ZM5.875 9.3333 9.3333 5.875H5.875V9.3333Zm9.2083 5.475c1.2333-1.3 1.9083-3.0333 1.9083-4.825-.0083-3.325-2.35-6.1833-5.6083-6.8417C8.125 2.4833 4.85 4.2 3.55 7.2583c-1.3 3.0583-.275 6.6083 2.4583 8.5 2.725 1.8917 6.4167 1.6 8.8167-.6917.0917-.0833.175-.175.2583-.2583Zm1.2583.5917 2.575 2.575c-.3167.3167-.625.625-.9417.9417-.8583-.8583-1.7167-1.7167-2.575-2.575-3.4083 2.9-8.4917 2.5917-11.525-.6917S.9417 7.275 4.1083 4.1083C7.2667.9417 12.3667.8417 15.65 3.875s3.5917 8.1167.6917 11.525Z"/>',Ie=`<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20">${Ke}</svg>`,Jt='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M15.0833 14.8083c1.2333-1.3 1.9083-3.0333 1.9083-4.825-.0083-3.325-2.35-6.1833-5.6083-6.8417C8.125 2.4833 4.85 4.2 3.55 7.2583c-1.3 3.0583-.275 6.6083 2.4583 8.5 2.725 1.8917 6.4167 1.6 8.8167-.6917.0917-.0833.175-.175.2583-.2583Zm1.2583.5917 2.575 2.575c-.3167.3167-.625.625-.9417.9417-.8583-.8583-1.7167-1.7167-2.575-2.575-3.4083 2.9-8.4917 2.5917-11.525-.6917C.8417 12.3667.9417 7.275 4.1083 4.1083 7.2667.9417 12.3667.8417 15.65 3.875s3.5917 8.1167.6917 11.525Zm-3.55-2.6083V7.2083H7.2083v5.5833h5.5833ZM5.875 5.875h8.25v8.25H5.875V5.875Z"/></svg>',Ge='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 512 512"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="32" d="m434.8 137.65l-149.36-68.1c-16.19-7.4-42.69-7.4-58.88 0L77.3 137.65c-17.6 8-17.6 21.09 0 29.09l148 67.5c16.89 7.7 44.69 7.7 61.58 0l148-67.5c17.52-8 17.52-21.1-.08-29.09M160 308.52l-82.7 37.11c-17.6 8-17.6 21.1 0 29.1l148 67.5c16.89 7.69 44.69 7.69 61.58 0l148-67.5c17.6-8 17.6-21.1 0-29.1l-79.94-38.47"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="32" d="m160 204.48l-82.8 37.16c-17.6 8-17.6 21.1 0 29.1l148 67.49c16.89 7.7 44.69 7.7 61.58 0l148-67.49c17.7-8 17.7-21.1.1-29.1L352 204.48"/></svg>',ea='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="2" y="2" width="8.2" height="5" rx="1.2" fill="currentColor"/><rect x="2" y="8.5" width="8.2" height="9.5" rx="1.2" fill="currentColor"/><rect x="11.7" y="2" width="6.3" height="10" rx="1.2" fill="currentColor"/><rect x="11.7" y="13.5" width="6.3" height="4.5" rx="1.2" fill="currentColor"/></svg>',ta='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" fill-rule="evenodd" d="M1.5 7h17v6h-17ZM4.25 7h1v2.5h-1ZM7.5 7h.75v1.5H7.5ZM10.25 7h1v2.5h-1ZM13.5 7h.75v1.5H13.5ZM16.25 7h1v2.5h-1Z"/></svg>',aa='<path fill="currentColor" fill-rule="evenodd" d="M2.25 15h15.5v3.4H2.25Zm1.5 0h.7v1.45h-.7Zm2.95 0h.7v1.45h-.7Zm2.95 0h.7v1.45h-.7Zm2.95 0h.7v1.45h-.7Zm2.95 0h.7v1.45h-.7Z"/>',f="var(--el-color-primary, var(--ml-ui-accent, #409eff))";function N(r){return`<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20">${r}${aa}</svg>`}const oa=N(`<rect fill="${f}" x="2.9" y="2.5" width="1.25" height="8.8" rx=".2"/><rect fill="${f}" x="15.85" y="2.5" width="1.25" height="8.8" rx=".2"/><path fill="${f}" d="M4.4 6.9 7.2 5.05v3.7Z"/><path fill="${f}" d="M15.6 6.9 12.8 5.05v3.7Z"/><rect fill="${f}" x="6.7" y="6.25" width="6.6" height="1.3"/>`),ra=N(`<rect fill="${f}" x="2.9" y="2.5" width="1.25" height="8.8" rx=".2"/><rect fill="${f}" x="15.85" y="2.5" width="1.25" height="8.8" rx=".2"/><path fill="${f}" d="M4.4 6.9 7.2 5.05v3.7Z"/><path fill="${f}" d="M15.6 6.9 12.8 5.05v3.7Z"/><rect fill="${f}" x="6.7" y="6.25" width="6.6" height="1.3"/><circle fill="currentColor" cx="10" cy="3.45" r="2.2"/><text x="10" y="4.42" text-anchor="middle" font-size="3.15" font-weight="700" font-family="Arial,Helvetica,sans-serif" fill="${f}">n</text>`),la=N(`<g fill="none" stroke="${f}" stroke-linejoin="miter"><path stroke-width="1.55" stroke-linecap="butt" d="M16.9 12.25H4.9L11.6 3.03"/><path stroke-width="1.7" stroke-linecap="butt" d="M11.05 12.25A6.15 6.15 0 0 0 8.51 7.27"/></g><path fill="${f}" d="M11.05 12.25 9.85 10.55h2.4Z"/><path fill="${f}" d="M8.51 7.27 10.46 7.39 9.23 9.09Z"/>`),ia=N(`<path fill="${f}" d="M5 12V4.2A7.8 7.8 0 0 1 12.8 12Z"/>`),na=N(`<g fill="none" stroke-linejoin="miter"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="butt" d="M4.9 11.6A8.3 8.3 0 0 1 13.2 3.3"/><path stroke="currentColor" stroke-width="1.35" stroke-linecap="square" d="M10.4 11.6H13.2V8.8"/><path stroke="currentColor" stroke-width="1.35" stroke-linecap="butt" d="M13.2 11.6v1.7"/><rect stroke="${f}" stroke-width="1.15" x="3.65" y="10.35" width="2.5" height="2.5"/><rect stroke="${f}" stroke-width="1.15" x="11.95" y="2.05" width="2.5" height="2.5"/></g>`),sa=N(`<g fill="none" stroke="${f}" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="1.4" d="M4 4.8v7.4h7.6"/><path stroke-width="1.2" stroke-dasharray="1.7 1.2" d="M4 6.9h7M11 12.2V6.9"/></g><path fill="${f}" d="M4 2.5 2.45 4.8h3.1ZM13.8 12.2 11.5 10.7v3Z"/><circle fill="${f}" cx="11" cy="6.9" r="1.3"/>`),je='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 512 512" fill="currentColor" aria-hidden="true"><path d="M 459.5 0 L 475.5 0 L 476.5 1 L 479.5 1 L 485.5 3 Q 487.8 6.2 492.5 7 L 501 14.5 L 505 19.5 L 511 32.5 Q 510.2 35.8 512 36.5 L 512 52.5 L 511 53.5 L 511 56.5 L 509 62.5 L 506 68.5 L 493 89.5 L 483 108.5 L 478 115.5 L 472 127.5 L 467 134.5 L 457 153.5 L 452 160.5 L 442 179.5 L 437 186.5 L 431 198.5 L 440 213.5 L 440 215.5 L 443 220.5 L 447 232.5 L 448 240.5 L 449 241.5 L 449 245.5 L 450 246.5 L 450 254.5 L 451 255.5 L 451 274.5 L 450 275.5 L 450 283.5 L 449 284.5 L 449 289.5 L 448 290.5 L 448 294.5 L 447 295.5 L 446 302.5 L 442 314.5 L 438 322.5 L 438 324.5 L 428 345.5 L 428 347.5 L 425 352.5 L 422 361.5 L 418 368.5 L 418 370.5 L 415 375.5 L 412 384.5 L 408 391.5 L 408 393.5 L 405 398.5 L 402 407.5 L 398 414.5 L 395 423.5 L 391 430.5 L 391 432.5 L 381 453.5 L 381 455.5 L 378 460.5 L 375 469.5 L 371 476.5 L 368 485.5 L 361.5 497 L 353.5 501 L 348.5 501 L 347.5 500 L 344.5 500 L 329.5 495 L 326.5 493 L 321.5 492 L 318.5 490 L 303.5 485 L 289.5 478 L 287.5 478 L 282 473.5 L 279 467.5 L 279 459.5 L 280 458.5 L 280 455.5 L 281 454.5 L 281 451.5 L 282 450.5 L 283 442.5 L 284 441.5 L 286 431.5 L 285.5 431 L 281.5 435 L 259.5 455 L 255.5 457 L 246.5 457 L 223.5 444 L 189.5 421 L 155.5 394 L 133 373.5 L 130 367.5 L 130 359.5 L 134 352.5 L 223 233.5 L 242 206.5 L 254.5 192 L 271.5 177 L 285.5 168 L 299.5 161 L 314.5 156 L 317.5 156 L 318.5 155 L 330.5 154 L 331.5 153 L 352.5 153 L 354 151.5 L 356 146.5 L 372 120.5 L 374 115.5 L 387 94.5 L 397 75.5 L 402 68.5 L 408 56.5 L 413 49.5 L 423 30.5 L 431 17.5 L 439.5 9 L 449.5 3 L 455.5 1 L 458.5 1 L 459.5 0 Z M 466 30 L 459 33 L 454 39 L 448 51 L 443 58 L 433 77 L 428 84 L 414 110 L 409 117 L 407 122 L 405 124 L 403 129 L 401 131 L 399 136 L 384 161 L 386 162 L 388 162 L 396 166 L 409 175 L 422 153 L 424 148 L 429 141 L 431 136 L 433 134 L 435 129 L 437 127 L 439 122 L 444 115 L 454 96 L 459 89 L 469 70 L 474 63 L 482 47 L 482 43 L 480 38 L 475 32 L 469 30 L 466 30 Z M 333 183 L 332 184 L 328 184 L 327 185 L 324 185 L 323 186 L 320 186 L 314 188 L 300 195 L 286 205 L 271 220 L 267 225 L 266 228 L 410 310 L 412 307 L 412 305 L 416 296 L 418 285 L 419 284 L 419 279 L 420 278 L 420 252 L 419 251 L 419 246 L 417 241 L 417 238 L 411 224 L 402 211 L 389 198 L 371 188 L 362 185 L 352 184 L 351 183 L 333 183 Z M 248 252 L 195 322 L 193 326 L 172 353 L 167 361 L 194 384 L 228 409 L 249 422 L 256 417 L 303 372 L 310 368 L 318 368 L 322 370 L 328 378 Q 327 381 329 382 L 329 386 L 326 395 L 326 399 L 323 408 L 323 411 L 322 412 L 322 416 L 319 425 L 319 428 L 318 429 L 318 432 L 317 433 L 317 437 L 314 446 L 314 449 L 313 450 L 313 453 L 312 454 L 316 456 L 318 456 L 331 462 L 343 466 L 351 448 L 351 446 L 354 441 L 354 439 L 357 434 L 357 432 L 364 418 L 364 416 L 367 411 L 367 409 L 370 404 L 370 402 L 377 388 L 377 386 L 380 381 L 380 379 L 383 374 L 383 372 L 387 365 L 390 356 L 393 351 L 393 349 L 396 344 L 397 339 L 375 326 L 373 324 L 368 322 L 366 320 L 361 318 L 354 313 L 349 311 L 347 309 L 342 307 L 340 305 L 335 303 L 321 294 L 316 292 L 314 290 L 309 288 L 307 286 L 302 284 L 295 279 L 276 269 L 248 252 Z "/><path d="M 170.5 100 L 179.5 100 Q 185 102 188 106.5 L 190 110.5 L 190 134.5 L 184.5 142 L 177.5 145 L 171.5 145 L 166.5 143 L 162 138.5 L 159 129.5 L 159 115.5 L 160 114.5 Q 159.2 109.7 161 107.5 L 166.5 102 L 170.5 100 Z "/><path d="M 131.5 140 L 151.5 140 L 156.5 142 L 162 147.5 L 164 151.5 L 164 159.5 L 163 162.5 L 158.5 168 L 152.5 171 L 130.5 171 L 124.5 168 L 122 165.5 L 119 159.5 L 119 151.5 Q 121.3 145.3 126.5 142 L 131.5 140 Z "/><path d="M 197.5 140 L 218.5 140 L 223.5 142 L 228 146.5 L 231 152.5 L 231 158.5 L 229 163.5 L 223.5 169 L 218.5 171 L 197.5 171 L 192.5 169 L 188 164.5 L 186 160.5 L 185 153.5 L 188 146.5 L 191.5 143 L 197.5 140 Z "/><path d="M 171.5 166 L 177.5 166 L 180.5 167 L 187 171.5 L 190 176.5 L 190 200.5 Q 188 206 183.5 209 L 179.5 211 L 173.5 212 L 167.5 210 L 161 203.5 Q 159.2 201.3 160 196.5 L 159 195.5 L 159 181.5 L 162 172.5 L 165.5 169 L 171.5 166 Z "/><path d="M 50.5 223 L 60.5 223 L 68 228.5 L 71 234.5 L 71 256.5 Q 69.1 262.6 64.5 266 L 59.5 268 L 51.5 268 Q 45.3 265.7 42 260.5 L 40 255.5 L 40 235.5 L 42 230.5 L 48.5 224 L 50.5 223 Z "/><path d="M 13.5 263 L 30.5 263 Q 31.5 265 35.5 264 L 43 270.5 L 45 274.5 L 45 282.5 Q 43.1 288.6 38.5 292 L 33.5 294 L 10.5 294 Q 5 292 2 287.5 L 0 283.5 L 0 274.5 Q 2.3 268.3 7.5 265 L 13.5 263 Z "/><path d="M 80.5 263 L 97.5 263 L 103.5 265 L 108 268.5 L 111 273.5 L 112 279.5 L 109 287.5 L 104.5 292 L 100.5 294 L 77.5 294 Q 71.3 291.7 68 286.5 L 66 281.5 L 66 276.5 L 69 269.5 L 72.5 266 L 80.5 263 Z "/><path d="M 54.5 289 L 61.5 290 L 69 296.5 L 71 301.5 L 71 322.5 L 69 327.5 L 63.5 333 L 58.5 335 L 53.5 335 L 46.5 332 L 43 328.5 L 40 321.5 L 40 302.5 Q 41.8 301.8 41 298.5 L 46.5 292 L 54.5 289 Z "/><path d="M 98.5 400 L 107.5 402 L 113 407.5 L 115 411.5 L 115 434.5 Q 112.7 440.7 107.5 444 L 101.5 446 L 96.5 446 L 90.5 443 L 87 439.5 L 84 430.5 L 84 415.5 L 85 414.5 Q 84.3 410.3 86 408.5 L 92.5 402 L 98.5 400 Z "/><path d="M 55.5 441 L 77.5 441 L 80.5 442 L 86 446.5 L 89 451.5 L 89 460.5 Q 86.7 466.7 81.5 470 L 76.5 472 L 56.5 472 L 51.5 470 L 46 464.5 L 44 460.5 L 44 452.5 L 45 449.5 L 49.5 444 L 55.5 441 Z "/><path d="M 121.5 441 L 144.5 441 Q 150.7 443.3 154 448.5 L 156 453.5 L 156 458.5 L 154 464.5 L 148.5 470 L 146.5 470 L 143.5 472 L 122.5 472 L 116.5 469 L 113 465.5 L 111 461.5 L 110 455.5 Q 112 454.5 111 450.5 L 117.5 443 L 121.5 441 Z "/><path d="M 96.5 467 L 103.5 467 L 106.5 468 L 113 473.5 L 115 478.5 L 115 501.5 Q 113 507 108.5 510 L 104.5 512 L 95.5 512 Q 89.3 509.7 86 504.5 Q 84.3 502.7 85 498.5 L 84 497.5 L 84 482.5 L 87 473.5 L 91.5 469 L 96.5 467 Z "/></svg>',da=je,ca='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" fill="currentColor"/><rect x="14" y="14" width="7" height="7" fill="none" stroke="currentColor" stroke-width="1"/><path d="M12 4a8 8 0 0 1 7.25 7.25" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round"/><path d="M20.75 10 L17.25 10 L19 12.5 Z" fill="currentColor"/><path d="M12 20a8 8 0 0 1-8-8" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round"/><path d="M6 14 L2.5 14 L4 11 Z" fill="currentColor"/></svg>',Se='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="2.5" y="2.5" width="15" height="15" rx="1.5" fill="#fff" stroke="currentColor" stroke-width="1.2"/><g fill="none" stroke="#000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 6.5h4.5M5.5 10h7M5.5 13.5h9"/><path d="M13.25 6.5v4.25h-3.25"/></g></svg>',ua='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20" fill="none" style="fill:none"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12.4 3.25H5.5A2.25 2.25 0 0 0 3.25 5.5v9A2.25 2.25 0 0 0 5.5 16.75h9A2.25 2.25 0 0 0 16.75 14.5V8.6"/><g transform="rotate(45 13.2 6.7)"><rect x="11.7" y="1.55" width="3" height="7.45" rx="1.45"/><path d="M11.7 3.2h3"/><path d="M11.7 9 13.2 12.15 14.7 9"/><rect x="12.8" y="7.05" width="0.8" height="1.2" rx="0.4"/></g></g></svg>',ha='<path fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="butt" stroke-linejoin="miter" d="M2.6 6.8v8.5h5.2l2.2 2.4 2.2-2.4h5.2"/>',We='<g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" transform="rotate(46 14.8 9)"><rect x="13.65" y="4.7" width="2.3" height="5.6" rx="1.05"/><path d="M13.65 10.3 14.8 12.9 15.95 10.3"/></g>';function B(r){return`<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20">${ha}${r}</svg>`}const ma=B('<path fill="currentColor" d="M6.4 12.2c-1.85 0-3.3-1.25-3.3-2.85 0-1.35.95-2.5 2.3-2.8.45-1.7 1.95-2.85 3.7-2.85 1.25 0 2.35.55 3.05 1.45.55-.7 1.45-1.15 2.5-1.15 1.85 0 3.25 1.3 3.25 2.95 0 .3-.05.55-.1.8 1.2.4 2.05 1.4 2.05 2.65 0 1.55-1.5 2.8-3.4 2.8H6.4Z"/>'),pa=B(`<rect fill="none" stroke="currentColor" stroke-width="1.35" x="5" y="2.8" width="8.2" height="7.2"/><rect fill="${f}" x="4.2" y="2" width="2" height="2"/><rect fill="${f}" x="12.2" y="9" width="2" height="2"/>${We}`),ba=B(`<ellipse fill="none" stroke="currentColor" stroke-width="1.35" cx="9" cy="6.6" rx="4" ry="3.6"/><rect fill="${f}" x="8" y="2.1" width="2" height="2"/><rect fill="${f}" x="4" y="5.6" width="2" height="2"/>${We}`),fa=B('<path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" d="M4.4 12.6 10.2 7"/><rect fill="currentColor" x="10.2" y="1.2" width="7.8" height="5.8" rx=".35"/>'),va=B('<path fill="currentColor" fill-rule="evenodd" d="M10 2.2 15.3 13.1h-2.2l-1.05-2.95H7.95L6.9 13.1H4.7L10 2.2Zm0 3.4-1.15 3.2h2.3L10 5.6Z"/>'),xa=B('<g transform="rotate(-40 10 7.6)" fill="currentColor"><path d="M3.5 6.75h9V5.15L16.7 7.6 12.5 10.05V8.45h-9Z"/></g>'),ga=he("M624 475.968V640h144a128 128 0 0 1 128 128H128a128 128 0 0 1 128-128h144V475.968a192 192 0 1 1 224 0M128 896v-64h768v64z"),Qe=`<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="3.5" y="3" width="13" height="14" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M3.5 6.5h13"/><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M6.5 9.5h7M6.5 12h7M6.5 14.5h3.2"/><g fill="none" stroke="${f}" stroke-width="1.7" stroke-linecap="round"><circle cx="14.5" cy="14.7" r="4.2"/><path d="M17.5 17.7 19.5 19.7"/></g></svg>`,ka=Qe,Ye='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" d="M4.5 2h6.4L15.5 6.6V16.5A1.5 1.5 0 0 1 14 18H4.5A1.5 1.5 0 0 1 3 16.5V3.5A1.5 1.5 0 0 1 4.5 2z"/><path stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" d="M10.9 2v4.6h4.6"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M10 5.8v6M7.2 9.6 10 12.5l2.8-2.9"/></svg>',ya='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776"/></svg>',me='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" d="M15.5 2H9.1L4.5 6.6V16.5A1.5 1.5 0 0 0 6 18h9.5A1.5 1.5 0 0 0 17 16.5V3.5A1.5 1.5 0 0 0 15.5 2z"/><path stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" d="M9.1 2v4.6H4.5"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M10 14.2V8M7.2 10.4 10 7.5l2.8 2.9"/></svg>',wa=je,qe=he("M512 160c320 0 512 352 512 352S832 864 512 864 0 512 0 512s192-352 512-352m0 64c-225.28 0-384.128 208.064-436.8 288 52.608 79.872 211.456 288 436.8 288 225.28 0 384.128-208.064 436.8-288-52.608-79.872-211.456-288-436.8-288m0 64a224 224 0 1 1 0 448 224 224 0 0 1 0-448m0 64a160.19 160.19 0 0 0-160 160c0 88.192 71.744 160 160 160s160-71.808 160-160-71.744-160-160-160"),Xe=he("M876.8 156.8c0-9.6-3.2-16-9.6-22.4s-12.8-9.6-22.4-9.6-16 3.2-22.4 9.6L736 220.8c-64-32-137.6-51.2-224-60.8-160 16-288 73.6-377.6 176S0 496 0 512s48 73.6 134.4 176c22.4 25.6 44.8 48 73.6 67.2l-86.4 89.6c-6.4 6.4-9.6 12.8-9.6 22.4s3.2 16 9.6 22.4 12.8 9.6 22.4 9.6 16-3.2 22.4-9.6l704-710.4c3.2-6.4 6.4-12.8 6.4-22.4m-646.4 528Q115.2 579.2 76.8 512q43.2-72 153.6-172.8C304 272 400 230.4 512 224c64 3.2 124.8 19.2 176 44.8l-54.4 54.4C598.4 300.8 560 288 512 288c-64 0-115.2 22.4-160 64s-64 96-64 160c0 48 12.8 89.6 35.2 124.8L256 707.2c-9.6-6.4-19.2-16-25.6-22.4m140.8-96Q352 555.2 352 512c0-44.8 16-83.2 48-112s67.2-48 112-48c28.8 0 54.4 6.4 73.6 19.2zM889.599 336c-12.8-16-28.8-28.8-41.6-41.6l-48 48c73.6 67.2 124.8 124.8 150.4 169.6q-43.2 72-153.6 172.8c-73.6 67.2-172.8 108.8-284.8 115.2-51.2-3.2-99.2-12.8-140.8-28.8l-48 48c57.6 22.4 118.4 38.4 188.8 44.8 160-16 288-73.6 377.6-176S1024 528 1024 512s-48.001-73.6-134.401-176","M511.998 672c-12.8 0-25.6-3.2-38.4-6.4l-51.2 51.2c28.8 12.8 57.6 19.2 89.6 19.2 64 0 115.2-22.4 160-64 41.6-41.6 64-96 64-160 0-32-6.4-64-19.2-89.6l-51.2 51.2c3.2 12.8 6.4 25.6 6.4 38.4 0 44.8-16 83.2-48 112s-67.2 48-112 48"),Pa='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="m18.5 10 4.4 11h-2.155l-1.201-3h-4.09l-1.199 3h-2.154L16.5 10h2zM10 2v2h6v2h-1.968a18.222 18.222 0 0 1-3.62 6.301 14.864 14.864 0 0 0 2.336 1.707l-.751 1.878A17.015 17.015 0 0 1 9 13.725 16.676 16.676 0 0 1 3.524 17.273l-.536-1.929a14.7 14.7 0 0 0 5.327-3.042A18.078 18.078 0 0 1 4.767 8h2.24A16.032 16.032 0 0 0 9 10.877 16.165 16.165 0 0 0 11.91 6.001L2 6V4h6V2h2zm7.5 10.885L16.253 16h2.492L17.5 12.885z"/></svg>',La='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><circle cx="10" cy="10" r="4" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="1.5" d="M10 2v2M10 16v2M2 10h2M16 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4"/></svg>',Ma='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M10 3a7 7 0 1 0 0 14 9 9 0 0 1 0-14Z"/></svg>',Ca=me,Ea='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M4 3h12v14H4V3Zm2 2v2h8V5H6Zm0 4v6h8V9H6Z"/></svg>',Ta='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M5 3h7l3 3v11H5V3Zm6 0v3h3"/><text x="6" y="16" fill="currentColor" font-size="5" font-family="Arial">PDF</text></svg>',Ia='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="none" stroke="currentColor" stroke-width="1.5" d="M4 4h12v12H4z"/><circle cx="8" cy="10" r="2" fill="currentColor"/></svg>',Sa='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="14" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="15" y="5" width="1.5" height="10" rx=".5" fill="currentColor"/></svg>',Je='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="3" rx=".5" fill="currentColor"/><rect x="5" y="8" width="10" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',et='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="5" y="3" width="10" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="3" y="14" width="14" height="3" rx=".5" fill="currentColor"/></svg>',tt='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="3" y="3" width="3" height="14" rx=".5" fill="currentColor"/><rect x="8" y="5" width="9" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',at='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><rect x="5" y="5" width="9" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="14" y="3" width="3" height="14" rx=".5" fill="currentColor"/></svg>',ot='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M5 5l10 10M15 5 5 15"/></svg>',Oa='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><circle cx="10" cy="4" r="1.5" fill="currentColor"/><circle cx="10" cy="10" r="1.5" fill="currentColor"/><circle cx="10" cy="16" r="1.5" fill="currentColor"/></svg>',Aa='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="M10 13.5 14.5 9h-9L10 13.5Z"/></svg>',Da='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M10 2.6 18 9.8h-2.1V17h-4.4v-4.4H8.5V17H4.1V9.8H2L10 2.6Zm0 1.8L5.3 9.8V15.8h2V11.4h5.4v4.4h2V9.8L10 4.4Z"/></svg>',za=`<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20">${Ke}<path fill="${f}" d="M14.85 0.85 15.95 4.05 19.15 5.15 15.95 6.25 14.85 9.45 13.75 6.25 10.55 5.15 13.75 4.05Z"/><path fill="${f}" d="M17.55 8.35 18.15 10.15 19.95 10.75 18.15 11.35 17.55 13.15 16.95 11.35 15.15 10.75 16.95 10.15Z"/></svg>`,Na='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="currentColor" d="M8.08 2.1h3.84l.32 1.52a6.4 6.4 0 0 1 1.36.78l1.48-.64 1.92 1.92-.64 1.48c.3.42.54.88.78 1.36l1.52.32v3.84l-1.52.32a6.4 6.4 0 0 1-.78 1.36l.64 1.48-1.92 1.92-1.48-.64a6.4 6.4 0 0 1-1.36.78l-.32 1.52H8.08l-.32-1.52a6.4 6.4 0 0 1-1.36-.78l-1.48.64-1.92-1.92.64-1.48a6.4 6.4 0 0 1-.78-1.36L1.34 11.92V8.08l1.52-.32c.24-.48.48-.94.78-1.36l-.64-1.48 1.92-1.92 1.48.64c.42-.3.88-.54 1.36-.78L8.08 2.1ZM10 7.2A2.8 2.8 0 1 0 10 12.8 2.8 2.8 0 0 0 10 7.2Z"/></svg>',Oe='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 20 20"><path fill="none" stroke="currentColor" stroke-width="1.5" d="M10 2.5v6M7 5.5h6"/><circle cx="10" cy="14.5" r="3.2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="14.5" r="1.1" fill="currentColor"/></svg>';function j(r,e="ml-ex-ui-icon"){if(typeof r=="function")return r();if(r instanceof HTMLElement)return r.cloneNode(!0);const t=document.createElement("span");return t.className=e,t.innerHTML=r,t}const Ba="1.8.0-preview.3",Ra={version:Ba};class Va extends oe{constructor(e){super(),this.actions=e}async execute(e){this.actions.prepare(),this.actions.toggle()}}class Ae{constructor(e,t="layers"){this.dockPanel=e,this.layersTabId=t,this.handleCloseLayerManager=()=>{this.hide()},ye.on("close-layer-manager",this.handleCloseLayerManager)}toggleFromCommand(){this.dockPanel.hasTab(this.layersTabId)&&this.dockPanel.open(this.layersTabId)}hide(){this.dockPanel.close()}refreshLocale(){this.dockPanel.refreshLocale()}destroy(){ye.off("close-layer-manager",this.handleCloseLayerManager)}}class Ha{toggleFromCommand(){var e;(e=this.current)==null||e.toggleFromCommand()}hide(){var e;(e=this.current)==null||e.hide()}refreshLocale(){var e;(e=this.current)==null||e.refreshLocale()}}class Ua extends oe{constructor(e){super(),this.actions=e}async execute(e){this.actions.prepare(),this.actions.toggle()}}class _a extends oe{constructor(e){super(),this.actions=e}async execute(e){this.actions.prepare(),this.actions.toggle()}}class Fa extends oe{constructor(e){super(),this.actions=e}async execute(e){this.actions.prepare(),this.actions.toggle()}}const $a='<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 512 512"><path fill="none" stroke="currentColor" stroke-miterlimit="10" stroke-width="32" d="M221.09 64a157.09 157.09 0 1 0 157.09 157.09A157.1 157.1 0 0 0 221.09 64Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-miterlimit="10" stroke-width="32" d="M338.29 338.29L448 448"/></svg>';function De(r,e){return[e,{type:"separator",id:"toolbar-layout-switcher-separator"},...r]}const Za=["select","pan"];function Ka(r){if(r==="phone")return{enabled:!0,placement:"bottom",items:"default",collapsible:!1,defaultCollapsed:!1,edgeOffset:0,sideOffset:0,showLabels:!0,size:"stretch",overflow:"menu",showBorder:!0,showButtonBorder:!1,showSeparators:!0,showChildrenIndicator:!1,subToolbar:{showLabels:!0,showSeparators:!1,size:"stretch",overflow:"wrap",replaceOnNested:!0}};const e={enabled:!0,placement:"right",items:"default",collapsible:!1,defaultCollapsed:!1,edgeOffset:8,sideOffset:0,showLabels:!1,size:"auto",overflow:"menu",showBorder:!0,showButtonBorder:!1,showSeparators:!0,showChildrenIndicator:!0,subToolbar:{replaceOnNested:!1}};return r==="pad"?{...e,excludeItems:[...Za]}:e}const Ga=["mountTarget","enabled","inCanvasParent","showButtonBorder"];function ja(r,e,t){const a=Ka(r),o={};if(e)if(r==="phone")for(const l of Ga)e[l]!==void 0&&(o[l]=e[l]);else Object.assign(o,e);return{...a,...o,...t}}function Wa(r={}){var e,t,a,o,l,i,n,s,c,d,h,b,m,k,P,I,V,H,U,u,p,w,y,L;const v=((e=r.dockPanel)==null?void 0:e.enabled)===!0;return{host:r.host,layout:r.layout??"auto",layouts:r.layouts??{},dockPanel:{enabled:v,defaultOpen:((t=r.dockPanel)==null?void 0:t.defaultOpen)??!1,defaultSide:((a=r.dockPanel)==null?void 0:a.defaultSide)??"left",defaultHeight:((o=r.dockPanel)==null?void 0:o.defaultHeight)??240,defaultWidth:((l=r.dockPanel)==null?void 0:l.defaultWidth)??280},toolbar:{enabled:((i=r.toolbar)==null?void 0:i.enabled)===!1?!1:((n=r.toolbar)==null?void 0:n.enabled)??!0,placement:((s=r.toolbar)==null?void 0:s.placement)??"right",items:((c=r.toolbar)==null?void 0:c.items)??"default",...r.toolbar&&"excludeItems"in r.toolbar?{excludeItems:r.toolbar.excludeItems}:{},appendItems:(d=r.toolbar)==null?void 0:d.appendItems,appendItemsAfter:(h=r.toolbar)==null?void 0:h.appendItemsAfter,appendItemsBefore:(b=r.toolbar)==null?void 0:b.appendItemsBefore,collapsible:((m=r.toolbar)==null?void 0:m.collapsible)??!1,defaultCollapsed:((k=r.toolbar)==null?void 0:k.defaultCollapsed)??!1,edgeOffset:((P=r.toolbar)==null?void 0:P.edgeOffset)??8,sideOffset:((I=r.toolbar)==null?void 0:I.sideOffset)??0,showLabels:(V=r.toolbar)==null?void 0:V.showLabels,size:(H=r.toolbar)==null?void 0:H.size,overflow:(U=r.toolbar)==null?void 0:U.overflow,showBorder:((u=r.toolbar)==null?void 0:u.showBorder)??!0,showButtonBorder:((p=r.toolbar)==null?void 0:p.showButtonBorder)??!1,showSeparators:((w=r.toolbar)==null?void 0:w.showSeparators)??!0,inCanvasParent:((y=r.toolbar)==null?void 0:y.inCanvasParent)===!0,subToolbar:(L=r.toolbar)==null?void 0:L.subToolbar},shouldCreateDockPanel:v}}const Qa=["ml-ex-ui-dock-main","ml-ex-ui-toolbar-main"];function rt(r,e,t=Qa){let a=r;for(;a!==e&&a.parentElement&&t.some(o=>{var l;return((l=a.classList)==null?void 0:l.contains(o))===!0});)a=a.parentElement;return a}function ie(r,e){var t;if(e)return e;const a=(t=g.instance.curView)==null?void 0:t.container,o=a==null?void 0:a.parentElement;return o&&(o===r||r.contains(o))?rt(o,r):r}function Ya(){var r,e;const t=(r=g.instance.curDocument)==null?void 0:r.database,a=(e=t==null?void 0:t.objects)==null?void 0:e.layout;if(!t||!(a!=null&&a.newIterator))return[];const o=[],l=new Set;for(const i of t.objects.layout.newIterator()){const n=i.blockTableRecordId;!n||l.has(n)||(l.add(n),o.push({name:i.layoutName,tabOrder:i.tabOrder,blockTableRecordId:n,isActive:n===t.currentSpaceId}))}return o.sort((i,n)=>i.tabOrder-n.tabOrder),o}function qa(r){Ft().layoutManager.setCurrentLayoutBtrId(r)}function Xa(){return Ya().map(r=>({id:`layout-${r.blockTableRecordId}`,label:r.name,action:()=>qa(r.blockTableRecordId),toggle:{getValue:()=>{var e;const t=(e=g.instance.curDocument)==null?void 0:e.database;return(t==null?void 0:t.currentSpaceId)===r.blockTableRecordId},on:{},off:{}}}))}function lt(){return _e({id:"layout",label:"toolbar.layout",icon:ea,requiresDocument:!0,childrenUi:"menu",children:[]},Xa)}const Ja=["top","bottom","left","right"],eo={top:Je,bottom:et,left:tt,right:at},to={top:"toolbar.placementTop",bottom:"toolbar.placementBottom",left:"toolbar.placementLeft",right:"toolbar.placementRight"};function ao(r){return{id:"toolbar-placement",label:"toolbar.placement",icon:Sa,requiresDocument:!1,childrenUi:"toolbar",childIcon:"selected",selectedChildId:`placement-${(r==null?void 0:r.getPlacement())??"right"}`,children:Ja.map(e=>({id:`placement-${e}`,label:to[e],icon:eo[e],requiresDocument:!1,action:()=>r==null?void 0:r.setPlacement(e)}))}}const oo=["en","zh","ja","ko","cs","tr","ar"],ro={en:"EN",zh:"中",ja:"日",ko:"한",cs:"CS",tr:"TR",ar:"AR"},lo={en:"toolbar.localeEn",zh:"toolbar.localeZh",ja:"toolbar.localeJa",ko:"toolbar.localeKo",cs:"toolbar.localeCs",tr:"toolbar.localeTr",ar:"toolbar.localeAr"};function io(r){return`<span class="ml-ex-ui-locale-badge">${r}</span>`}function no(r){const e=(r==null?void 0:r.getLocale())??"en";return{id:"locale",label:"toolbar.locale",icon:Pa,requiresDocument:!1,childrenUi:"toolbar",childIcon:"selected",selectedChildId:`locale-${e}`,children:oo.map(t=>({id:`locale-${t}`,label:lo[t],icon:io(ro[t]),requiresDocument:!1,action:()=>r==null?void 0:r.setLocale(t)}))}}function so(r){const e=()=>(r==null?void 0:r.getTheme())??"light",t=()=>{const a=e()==="dark"?"light":"dark";r==null||r.setTheme(a)};return{id:"theme",requiresDocument:!1,toggle:{getValue:()=>e()==="light",on:{label:"toolbar.themeLight",icon:La,action:t},off:{label:"toolbar.themeDark",icon:Ma,action:t}}}}function co(){const r=()=>te.instance.toggle("useSimulatedMouseOnTouch");return{id:"simulated-mouse",requiresDocument:!1,toggle:{getValue:()=>!!te.instance.get("useSimulatedMouseOnTouch"),on:{label:"toolbar.simulatedMouseOn",icon:Oe,action:r},off:{label:"toolbar.simulatedMouseOff",icon:Oe,action:r}}}}function it(){try{return g.instance.isReadingModeEnabled()}catch{return!1}}function uo(){return{id:"reading-mode",requiresDocument:!0,toggle:{getValue:it,on:{label:"toolbar.readingMode",icon:Se,command:"readingmode"},off:{label:"toolbar.readingMode",icon:Se,command:"readingmode"}}}}function nt(){return{id:"find",label:"toolbar.find",icon:$a,command:"find"}}function st(){return{id:"measure",label:"toolbar.measure",icon:ta,childrenUi:"toolbar",children:[{id:"measure-distance",label:"toolbar.measureDistance",icon:oa,command:"measuredistance"},{id:"measure-continuous",label:"toolbar.measureContinuous",icon:ra,command:"measurecontinuous"},{id:"measure-angle",label:"toolbar.measureAngle",icon:la,command:"measureangle"},{id:"measure-area",label:"toolbar.measureArea",icon:ia,command:"measurearea"},{id:"measure-arc",label:"toolbar.measureArc",icon:na,command:"measurearc"},{id:"measure-point",label:"toolbar.measurePoint",icon:sa,command:"measurepoint"},{id:"measurement-panel",label:"toolbar.measurementPanel",icon:ka,command:"measurementpanel"},{id:"measurement-vis",toggle:{getValue:Ht,on:{label:"toolbar.showMeasurements",icon:qe,command:"measurementvis"},off:{label:"toolbar.hideMeasurements",icon:Xe,command:"measurementvis"}}},{id:"clear-measurements",label:"toolbar.clearMeasurements",icon:da,command:"clearmeasurements"},{type:"separator",id:"sep-measure-import-export"},{id:"measurement-import",label:"toolbar.measurementImport",icon:Ye,command:"measurementimport"},{id:"measurement-export",label:"toolbar.measurementExport",icon:me,command:"measurementexport"}]}}function dt(){return{id:"annotation",label:"toolbar.annotation",icon:ua,minOpenMode:_t.Review,childrenUi:"toolbar",children:[{id:"markup-cloud",label:"toolbar.markupCloud",icon:ma,command:"markupcloud"},{id:"markup-callout",label:"toolbar.markupCallout",icon:fa,command:"markupcallout"},{id:"markup-text",label:"toolbar.markupText",icon:va,command:"markuptext"},{id:"markup-rect",label:"toolbar.markupRect",icon:pa,command:"markuprect"},{id:"markup-circle",label:"toolbar.markupCircle",icon:ba,command:"markupcircle"},{id:"markup-arrow",label:"toolbar.markupArrow",icon:xa,command:"markuparrow"},{id:"markup-stamp",label:"toolbar.markupStamp",icon:ga,command:"markupstamp"},{id:"markup-panel",label:"toolbar.markupPanel",icon:Qe,command:"markuppanel"},{id:"markup-vis",toggle:{getValue:Ut,on:{label:"toolbar.showMarkup",icon:qe,command:"markupvis"},off:{label:"toolbar.hideMarkup",icon:Xe,command:"markupvis"}}},{id:"clear-markups",label:"toolbar.clearMarkups",icon:wa,command:"clearmarkups"},{type:"separator",id:"sep-markup-import-export"},{id:"markup-import",label:"toolbar.markupImport",icon:Ye,command:"markupimport"},{id:"markup-export",label:"toolbar.markupExport",icon:me,command:"markupexport"}]}}function ct(){return{id:"zoom",label:"toolbar.zoom",icon:Ie,childrenUi:"toolbar",childIcon:"selected",selectedChildId:"zoom-extent",children:[{id:"zoom-saved",label:"toolbar.zoomSaved",icon:Da,command:`zoom
saved`},{id:"zoom-extent",label:"toolbar.zoomExtent",icon:Ie,command:`zoom
all`},{id:"zoom-smart-extents",label:"toolbar.zoomSmartExtents",icon:za,command:`zoom
smart`},{id:"zoom-window",label:"toolbar.zoomWindow",icon:Jt,command:`zoom
window`}]}}function ut(r){return{id:"settings",label:"toolbar.settings",icon:Na,requiresDocument:!1,childrenUi:"toolbar",children:[co(),ao(r),so(r),{id:"switch-bg",label:"toolbar.switchBg",icon:ca,command:"switchbg",disabled:it},uo(),no(r)]}}function ho(){return _e({id:"open",label:"toolbar.open",icon:ya,requiresDocument:!1,childrenUi:"menu",action:()=>{try{const r=g.instance.dataSourceManager.list();if(Le(r)){const e=Me(r)[0];e&&Ce(e)}}catch{}}},()=>{try{const r=g.instance.dataSourceManager.list();return Le(r)?[]:Me(r).map(e=>({id:`ds-${e.id}`,label:e.label,requiresDocument:!1,action:()=>{Ce(e)}}))}catch{return[]}})}function ht(r){return[{id:"select",label:"toolbar.select",icon:qt,command:"select"},{id:"pan",label:"toolbar.pan",icon:Xt,command:"pan"},ct(),nt(),{id:"layer",label:"toolbar.layer",icon:Ge,command:"layer"},lt(),st(),dt(),{id:"export",label:"toolbar.export",icon:Ca,childrenUi:"toolbar",children:[{id:"export-html",label:"toolbar.exportHtml",icon:Ea,command:"chtml"},{id:"export-pdf",label:"toolbar.exportPdf",icon:Ta,command:"cpdf"},{id:"export-svg",label:"toolbar.exportSvg",icon:Ia,command:"csvg"}]},{type:"separator",id:"sep-settings"},ut(r)]}function mt(r){return[ct(),nt(),st(),{...dt(),label:"toolbar.annotationShort"},{id:"layer",label:"toolbar.layerShort",icon:Ge,command:"layer"},lt(),ut(r)]}function de(r,e){var t;for(const a of r)Rt(a)||(e.has(a.id)||e.set(a.id,a),!Vt(a)&&(t=a.children)!=null&&t.length&&de(a.children,e))}function mo(r,e="desktop"){const t=new Map;Pe(ht(r),t),de([ho()],t);const a=mt(r);return e==="phone"?Pe(a,t):de(a,t),t}function po(r,e,t){if(!e.length)return r;const a=(t==null?void 0:t.before)??(t==null?void 0:t.after);if(!a)return[...r,...e];const o=r.findIndex(i=>i.id===a);if(o===-1)return[...r,...e];const l=t!=null&&t.before?o:o+1;return[...r.slice(0,l),...e,...r.slice(l)]}function ze(r,e,t="desktop"){var a,o;const l=r??{},i=mo(e,t);let n;if(l.items==="default"||l.items==null?n=t==="phone"?mt(e):ht(e):n=ke(l.items,i),(a=l.appendItems)!=null&&a.length&&(n=po(n,ke(l.appendItems,i),{after:l.appendItemsAfter,before:l.appendItemsBefore})),(o=l.excludeItems)!=null&&o.length){const s=new Set(l.excludeItems);n=n.filter(c=>!c.id||!s.has(c.id))}return n}function bo(r,e){var t;if(e)return e;const a=(t=g.instance.curView)==null?void 0:t.container,o=a==null?void 0:a.parentElement;return o&&(o===r||r.contains(o))?rt(o,r,["ml-ex-ui-toolbar-main"]):a&&(a===r||r.contains(a))?a:r}const fo="SimpleUiPlugin",vo={"toolbar.select":"تحديد","toolbar.open":"فتح","toolbar.pan":"تحريك العرض","toolbar.zoom":"تكبير","toolbar.zoomExtent":"ملاءمة","toolbar.zoomSmartExtents":"ذكية","toolbar.zoomWindow":"نافذة","toolbar.zoomSaved":"محفوظ","toolbar.zoomOriginal":"محفوظ","toolbar.layer":"مدير الطبقات","toolbar.find":"بحث","toolbar.layerShort":"الطبقات","toolbar.layout":"المخطط","toolbar.settings":"الإعدادات","toolbar.simulatedMouseOn":"ماوس","toolbar.simulatedMouseOff":"عدسة","toolbar.measure":"القياس","toolbar.measureDistance":"مسافة","toolbar.measureContinuous":"مستمر","toolbar.measureAngle":"زاوية","toolbar.measureArea":"مساحة","toolbar.measureArc":"قوس","toolbar.measurePoint":"XY","toolbar.showMeasurements":"إظهار","toolbar.hideMeasurements":"إخفاء","toolbar.measurementImport":"استيراد","toolbar.measurementExport":"تصدير","toolbar.clearMeasurements":"مسح","toolbar.measurementPanel":"نتائج","toolbar.switchBg":"خلفية","toolbar.readingMode":"قراءة","toolbar.annotation":"أدوات المراجعة","toolbar.annotationShort":"مراجعة","toolbar.markupCloud":"سحابة","toolbar.markupCallout":"وسيلة شرح","toolbar.markupText":"نص","toolbar.markupRect":"مستطيل","toolbar.markupCircle":"دائرة","toolbar.markupArrow":"سهم","toolbar.markupStamp":"ختم","toolbar.markupPanel":"نتائج","toolbar.markupImport":"استيراد","toolbar.markupExport":"تصدير","toolbar.clearMarkups":"مسح","toolbar.showMarkup":"إظهار","toolbar.hideMarkup":"إخفاء","toolbar.export":"تصدير","toolbar.exportHtml":"تصدير HTML","toolbar.exportPdf":"تصدير PDF","toolbar.exportSvg":"تصدير SVG","toolbar.placement":"موضع شريط الأدوات","toolbar.placementTop":"أعلى","toolbar.placementBottom":"أسفل","toolbar.placementLeft":"يسار","toolbar.placementRight":"يمين","toolbar.themeLight":"فاتح","toolbar.themeDark":"داكن","toolbar.locale":"اللغة","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"طي شريط الأدوات","toolbar.moreOverflow":"المزيد من الأدوات","toolbar.expand":"توسيع شريط الأدوات","layerManager.title":"مدير الطبقات","layerManager.name":"الاسم","layerManager.on":"تشغيل","layerManager.color":"اللون","layerManager.currentLayer":"الطبقة الحالية","layerManager.searchPlaceholder":"البحث في الطبقات","layerManager.zoomToLayer":"تم التكبير إلى الطبقة: {layer}","layerManager.sortByNameAsc":"ترتيب حسب الاسم تصاعديًا","layerManager.sortByNameDesc":"ترتيب حسب الاسم تنازليًا","layerManager.sortByNameNone":"إلغاء ترتيب الاسم","colorPicker.title":"تحديد اللون","colorPicker.index":"فهرس اللون: ","colorPicker.rgb":"RGB: ","colorPicker.input":"اللون","colorPicker.inputPlaceholder":"1-255 أو #RRGGBB","colorPicker.ok":"موافق","colorPicker.cancel":"إلغاء","dockPanel.close":"إغلاق اللوحة","dockPanel.dockSide":"جهة الإرساء","dockPanel.dockTop":"إرساء بالأعلى","dockPanel.dockBottom":"إرساء بالأسفل","dockPanel.dockLeft":"إرساء باليسار","dockPanel.dockRight":"إرساء باليمين","dockPanel.moreTabs":"المزيد من علامات التبويب","dockPanel.tab.layers":"الطبقات","dockPanel.tab.review":"المراجعة","dockPanel.tab.find":"بحث","dockPanel.tab.measurements":"القياسات","dockPanel.resize":"تغيير ارتفاع اللوحة","reviewPalette.searchPlaceholder":"البحث في علامات المراجعة","reviewPalette.empty":"لا توجد علامات مراجعة حتى الآن","reviewPalette.type":"النوع","reviewPalette.status":"الحالة","reviewPalette.author":"المؤلف","reviewPalette.summary":"الملخص","reviewPalette.details":"التفاصيل","reviewPalette.closeDetails":"إغلاق التفاصيل","reviewPalette.label":"التسمية","reviewPalette.comment":"التعليق","reviewPalette.zoomTo":"تكبير إلى","reviewPalette.delete":"حذف","reviewPalette.clear":"مسح الكل","reviewPalette.statusValues.open":"مفتوح","reviewPalette.statusValues.question":"سؤال","reviewPalette.statusValues.answered":"تمت الإجابة","reviewPalette.statusValues.closed":"مغلق","reviewPalette.typeValues.cloud":"سحابة","reviewPalette.typeValues.callout":"وسيلة شرح","reviewPalette.typeValues.text":"نص","reviewPalette.typeValues.rect":"مستطيل","reviewPalette.typeValues.circle":"دائرة","reviewPalette.typeValues.arrow":"سهم","reviewPalette.typeValues.stamp":"ختم","reviewPalette.typeValues.line":"خط","reviewPalette.typeValues.highlight":"تمييز","reviewPalette.typeValues.symbol":"رمز","measurePalette.filterGroup":"التصفية حسب النوع","measurePalette.empty":"لا توجد قياسات حتى الآن","measurePalette.type":"النوع","measurePalette.value":"القيمة","measurePalette.delete":"حذف","measurePalette.clear":"مسح الكل","measurePalette.typeValues.distance":"مسافة","measurePalette.typeValues.angle":"زاوية","measurePalette.typeValues.area":"مساحة","measurePalette.typeValues.arc":"قوس","measurePalette.typeValues.point":"XY","findPalette.placeholder":"ابحث عن نص","findPalette.input":"نص البحث","findPalette.find":"بحث","findPalette.matchCase":"مطابقة حالة الأحرف","findPalette.currentLayoutOnly":"التخطيط الحالي فقط","findPalette.hint":"اضغط Enter للبحث عن النصوص والنصوص متعددة الأسطر والسمات والنص داخل الكتل والأبعاد وخطوط الإشارة والجداول في الرسم بالكامل (كل التخطيطات).","findPalette.hintLayout":"اضغط Enter للبحث عن النصوص والنصوص متعددة الأسطر والسمات والنص داخل الكتل والأبعاد وخطوط الإشارة والجداول في التخطيط الحالي.","findPalette.noResults":"لم يتم العثور على نص","findPalette.count":"عدد النتائج: {count}","findPalette.countLayouts":"عدد النتائج: {count} (عدد التخطيطات: {layouts})","findPalette.countTruncated":"تم عرض النتائج الأولى فقط (الحد الأقصى: {count}) — قم بتضييق البحث","findPalette.noDocument":"افتح رسمًا للبحث","findPalette.layoutUnavailable":'تعذر فتح التخطيط "{layout}"',"findPalette.kind.text":"نص","findPalette.kind.mtext":"نص متعدد الأسطر","findPalette.kind.attribute":"سمة","findPalette.kind.block":"نص كتلة","findPalette.kind.dimension":"بُعد","findPalette.kind.leader":"خط إشارة","findPalette.kind.table":"جدول","findPalette.unnamedLayout":"(تخطيط بلا اسم)"},xo={ACAD:{layer:{description:"فتح أو إغلاق لوحة مدير الطبقات"},markuppanel:{description:"فتح لوحة المراجعة"},measurementpanel:{description:"فتح لوحة قائمة القياسات"},find:{description:"فتح لوحة البحث عن النص"}}},go={ACAD:{layer:{description:"Otevře nebo zavře dokovací panel správce hladin"},markuppanel:{description:"Otevře dokovací panel kontroly"},measurementpanel:{description:"Otevře dokovací panel seznamu měření"},find:{description:"Otevře dokovací panel hledání textu"}}},ko={ACAD:{layer:{description:"Opens or closes the layer manager dock panel"},markuppanel:{description:"Opens the review palette dock panel"},measurementpanel:{description:"Opens the measurement list dock panel"},find:{description:"Opens the text search dock panel"}}},yo={ACAD:{layer:{description:"画層マネージャのドッキング パネルを開くか閉じます"},markuppanel:{description:"レビュー パレットのドッキング パネルを開きます"},measurementpanel:{description:"計測一覧のドッキング パネルを開きます"},find:{description:"文字検索のドッキング パネルを開きます"}}},wo={ACAD:{layer:{description:"도면층 관리자 도킹 패널을 열거나 닫습니다"},markuppanel:{description:"검토 팔레트 도킹 패널을 엽니다"},measurementpanel:{description:"측정 목록 도킹 패널을 엽니다"},find:{description:"문자 검색 도킹 패널을 엽니다"}}},Po={ACAD:{layer:{description:"Katman yöneticisi yerleştirme panelini açar veya kapatır"},markuppanel:{description:"İnceleme paleti yerleştirme panelini açar"},measurementpanel:{description:"Ölçüm listesi yerleştirme panelini açar"},find:{description:"Metin arama yerleştirme panelini açar"}}},Lo={ACAD:{layer:{description:"打开或关闭图层管理器停靠面板"},markuppanel:{description:"打开批注面板停靠页"},measurementpanel:{description:"打开测量列表面板"},find:{description:"打开文字查找面板"}}},Mo={"toolbar.select":"Výběr","toolbar.open":"Otevřít","toolbar.pan":"Posun","toolbar.zoom":"Zoom","toolbar.zoomExtent":"Rozsah","toolbar.zoomSmartExtents":"Chytrý","toolbar.zoomWindow":"Okno","toolbar.zoomSaved":"Uložený","toolbar.zoomOriginal":"Uložený","toolbar.layer":"Správce hladin","toolbar.find":"Hledat","toolbar.layerShort":"Hladiny","toolbar.layout":"Rozvržení","toolbar.settings":"Nastavení","toolbar.simulatedMouseOn":"Myš","toolbar.simulatedMouseOff":"Lupa","toolbar.measure":"Měření","toolbar.measureDistance":"Vzdálenost","toolbar.measureContinuous":"Spojité","toolbar.measureAngle":"Úhel","toolbar.measureArea":"Plocha","toolbar.measureArc":"Oblouk","toolbar.measurePoint":"XY","toolbar.showMeasurements":"Zobrazit","toolbar.hideMeasurements":"Skrýt","toolbar.measurementImport":"Importovat","toolbar.measurementExport":"Exportovat","toolbar.clearMeasurements":"Vymazat","toolbar.measurementPanel":"Výsledky","toolbar.switchBg":"Pozadí","toolbar.readingMode":"Čtení","toolbar.annotation":"Nástroje kontroly","toolbar.annotationShort":"Kontrola","toolbar.markupCloud":"Obláček","toolbar.markupCallout":"Odkaz","toolbar.markupText":"Text","toolbar.markupRect":"Obdélník","toolbar.markupCircle":"Kružnice","toolbar.markupArrow":"Šipka","toolbar.markupStamp":"Razítko","toolbar.markupPanel":"Výsledky","toolbar.markupImport":"Importovat","toolbar.markupExport":"Exportovat","toolbar.clearMarkups":"Vymazat","toolbar.showMarkup":"Zobrazit","toolbar.hideMarkup":"Skrýt","toolbar.export":"Export","toolbar.exportHtml":"Exportovat HTML","toolbar.exportPdf":"Exportovat PDF","toolbar.exportSvg":"Exportovat SVG","toolbar.placement":"Pozice panelu nástrojů","toolbar.placementTop":"Nahoře","toolbar.placementBottom":"Dole","toolbar.placementLeft":"Vlevo","toolbar.placementRight":"Vpravo","toolbar.themeLight":"Světlý","toolbar.themeDark":"Tmavý","toolbar.locale":"Jazyk","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"Sbalit panel nástrojů","toolbar.moreOverflow":"Další nástroje","toolbar.expand":"Rozbalit panel nástrojů","layerManager.title":"Správce hladin","layerManager.name":"Název","layerManager.on":"Zapnuto","layerManager.color":"Barva","layerManager.currentLayer":"Aktuální hladina","layerManager.searchPlaceholder":"Hledat hladiny","layerManager.zoomToLayer":"Přiblíženo na hladinu: {layer}","layerManager.sortByNameAsc":"Řadit podle názvu vzestupně","layerManager.sortByNameDesc":"Řadit podle názvu sestupně","layerManager.sortByNameNone":"Zrušit řazení podle názvu","colorPicker.title":"Vybrat barvu","colorPicker.index":"Index barvy: ","colorPicker.rgb":"RGB: ","colorPicker.input":"Barva","colorPicker.inputPlaceholder":"1-255 nebo #RRGGBB","colorPicker.ok":"OK","colorPicker.cancel":"Zrušit","dockPanel.close":"Zavřít panel","dockPanel.dockSide":"Strana ukotvení","dockPanel.dockTop":"Ukotvit nahoře","dockPanel.dockBottom":"Ukotvit dole","dockPanel.dockLeft":"Ukotvit vlevo","dockPanel.dockRight":"Ukotvit vpravo","dockPanel.moreTabs":"Další karty","dockPanel.tab.layers":"Hladiny","dockPanel.tab.review":"Kontrola","dockPanel.tab.find":"Hledat","dockPanel.tab.measurements":"Měření","dockPanel.resize":"Změnit velikost panelu","reviewPalette.searchPlaceholder":"Hledat poznámky","reviewPalette.empty":"Zatím žádné poznámky","reviewPalette.type":"Typ","reviewPalette.status":"Stav","reviewPalette.author":"Autor","reviewPalette.summary":"Souhrn","reviewPalette.details":"Podrobnosti","reviewPalette.closeDetails":"Zavřít podrobnosti","reviewPalette.label":"Popisek","reviewPalette.comment":"Komentář","reviewPalette.zoomTo":"Přiblížit na","reviewPalette.delete":"Odstranit","reviewPalette.clear":"Vymazat vše","reviewPalette.statusValues.open":"Otevřeno","reviewPalette.statusValues.question":"Otázka","reviewPalette.statusValues.answered":"Zodpovězeno","reviewPalette.statusValues.closed":"Uzavřeno","reviewPalette.typeValues.cloud":"Oblak","reviewPalette.typeValues.callout":"Odnož","reviewPalette.typeValues.text":"Text","reviewPalette.typeValues.rect":"Obdélník","reviewPalette.typeValues.circle":"Kružnice","reviewPalette.typeValues.arrow":"Šipka","reviewPalette.typeValues.stamp":"Razítko","reviewPalette.typeValues.line":"Čára","reviewPalette.typeValues.highlight":"Zvýraznění","reviewPalette.typeValues.symbol":"Symbol","measurePalette.filterGroup":"Filtrovat podle typu","measurePalette.empty":"Zatím žádná měření","measurePalette.type":"Typ","measurePalette.value":"Hodnota","measurePalette.delete":"Odstranit","measurePalette.clear":"Vymazat vše","measurePalette.typeValues.distance":"Vzdálenost","measurePalette.typeValues.angle":"Úhel","measurePalette.typeValues.area":"Plocha","measurePalette.typeValues.arc":"Oblouk","measurePalette.typeValues.point":"XY","findPalette.placeholder":"Hledat text","findPalette.input":"Hledaný text","findPalette.find":"Hledat","findPalette.matchCase":"Rozlišovat velikost písmen","findPalette.currentLayoutOnly":"Pouze aktuální layout","findPalette.hint":"Stiskněte Enter pro hledání textu, víceřádkového textu, atributů a textu v blocích, kótách, odkazech a tabulkách v celém výkresu (všechny layouty).","findPalette.hintLayout":"Stiskněte Enter pro hledání textu, víceřádkového textu, atributů a textu v blocích, kótách, odkazech a tabulkách v aktuálním layoutu.","findPalette.noResults":"Nebyl nalezen žádný text","findPalette.count":"Nalezeno: {count}","findPalette.countLayouts":"Nalezeno: {count} (layouty: {layouts})","findPalette.countTruncated":"Zobrazeno prvních {count} výsledků – upřesněte hledání","findPalette.noDocument":"Pro hledání otevřete výkres","findPalette.layoutUnavailable":"Layout „{layout}“ se nepodařilo otevřít","findPalette.kind.text":"Text","findPalette.kind.mtext":"Mtext","findPalette.kind.attribute":"Atribut","findPalette.kind.block":"Text bloku","findPalette.kind.dimension":"Kóta","findPalette.kind.leader":"Odkaz","findPalette.kind.table":"Tabulka","findPalette.unnamedLayout":"(nepojmenovaný layout)"},pt={"toolbar.select":"Select","toolbar.open":"Open","toolbar.pan":"Pan","toolbar.zoom":"Zoom","toolbar.zoomExtent":"Extents","toolbar.zoomSmartExtents":"Smart","toolbar.zoomWindow":"Window","toolbar.zoomSaved":"Saved","toolbar.zoomOriginal":"Saved","toolbar.layer":"Layer Manager","toolbar.find":"Find","toolbar.layerShort":"Layers","toolbar.layout":"Layout","toolbar.settings":"Settings","toolbar.simulatedMouseOn":"Mouse","toolbar.simulatedMouseOff":"Loupe","toolbar.measure":"Measure","toolbar.measureDistance":"Distance","toolbar.measureContinuous":"Continuous","toolbar.measureAngle":"Angle","toolbar.measureArea":"Area","toolbar.measureArc":"Arc","toolbar.measurePoint":"XY","toolbar.showMeasurements":"Show","toolbar.hideMeasurements":"Hide","toolbar.measurementImport":"Import","toolbar.measurementExport":"Export","toolbar.clearMeasurements":"Clear","toolbar.measurementPanel":"Results","toolbar.switchBg":"Background","toolbar.readingMode":"Reading","toolbar.annotation":"Review tools","toolbar.annotationShort":"Review","toolbar.markupCloud":"Cloud","toolbar.markupCallout":"Callout","toolbar.markupText":"Text","toolbar.markupRect":"Rect","toolbar.markupCircle":"Circle","toolbar.markupArrow":"Arrow","toolbar.markupStamp":"Stamp","toolbar.markupPanel":"Results","toolbar.markupImport":"Import","toolbar.markupExport":"Export","toolbar.clearMarkups":"Clear","toolbar.showMarkup":"Show","toolbar.hideMarkup":"Hide","toolbar.export":"Export","toolbar.exportHtml":"Export HTML","toolbar.exportPdf":"Export PDF","toolbar.exportSvg":"Export SVG","toolbar.placement":"Toolbar Position","toolbar.placementTop":"Top","toolbar.placementBottom":"Bottom","toolbar.placementLeft":"Left","toolbar.placementRight":"Right","toolbar.themeLight":"Light","toolbar.themeDark":"Dark","toolbar.locale":"Language","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"Collapse toolbar","toolbar.moreOverflow":"More tools","toolbar.expand":"Expand toolbar","layerManager.title":"Layer Manager","layerManager.name":"Name","layerManager.on":"On","layerManager.color":"Color","layerManager.currentLayer":"Current layer","layerManager.searchPlaceholder":"Search layers","layerManager.zoomToLayer":"Zoomed to layer: {layer}","layerManager.sortByNameAsc":"Sort by name ascending","layerManager.sortByNameDesc":"Sort by name descending","layerManager.sortByNameNone":"Clear name sort","colorPicker.title":"Select Color","colorPicker.index":"Color Index: ","colorPicker.rgb":"RGB: ","colorPicker.input":"Color","colorPicker.inputPlaceholder":"1-255 or #RRGGBB","colorPicker.ok":"OK","colorPicker.cancel":"Cancel","dockPanel.close":"Close panel","dockPanel.dockSide":"Dock side","dockPanel.dockTop":"Dock to top","dockPanel.dockBottom":"Dock to bottom","dockPanel.dockLeft":"Dock to left","dockPanel.dockRight":"Dock to right","dockPanel.moreTabs":"More tabs","dockPanel.tab.layers":"Layers","dockPanel.tab.review":"Review","dockPanel.tab.find":"Find","dockPanel.tab.measurements":"Measurements","dockPanel.resize":"Resize panel","reviewPalette.searchPlaceholder":"Search markups","reviewPalette.empty":"No markups yet","reviewPalette.type":"Type","reviewPalette.status":"Status","reviewPalette.author":"Author","reviewPalette.summary":"Summary","reviewPalette.details":"Details","reviewPalette.closeDetails":"Close details","reviewPalette.label":"Label","reviewPalette.comment":"Comment","reviewPalette.zoomTo":"Zoom to","reviewPalette.delete":"Delete","reviewPalette.clear":"Clear all","reviewPalette.statusValues.open":"Open","reviewPalette.statusValues.question":"Question","reviewPalette.statusValues.answered":"Answered","reviewPalette.statusValues.closed":"Closed","reviewPalette.typeValues.cloud":"Cloud","reviewPalette.typeValues.callout":"Callout","reviewPalette.typeValues.text":"Text","reviewPalette.typeValues.rect":"Rectangle","reviewPalette.typeValues.circle":"Circle","reviewPalette.typeValues.arrow":"Arrow","reviewPalette.typeValues.stamp":"Stamp","reviewPalette.typeValues.line":"Line","reviewPalette.typeValues.highlight":"Highlight","reviewPalette.typeValues.symbol":"Symbol","measurePalette.filterGroup":"Filter by type","measurePalette.empty":"No measurements yet","measurePalette.type":"Type","measurePalette.value":"Value","measurePalette.delete":"Delete","measurePalette.clear":"Clear all","measurePalette.typeValues.distance":"Distance","measurePalette.typeValues.angle":"Angle","measurePalette.typeValues.area":"Area","measurePalette.typeValues.arc":"Arc","measurePalette.typeValues.point":"XY","findPalette.placeholder":"Find text","findPalette.input":"Search text","findPalette.find":"Find","findPalette.matchCase":"Match case","findPalette.currentLayoutOnly":"Current layout only","findPalette.hint":"Press Enter to search text, multiline text, attributes and the text in blocks, dimensions, leaders and tables in the whole drawing (all layouts).","findPalette.hintLayout":"Press Enter to search text, multiline text, attributes and the text in blocks, dimensions, leaders and tables in the current layout.","findPalette.noResults":"No text found","findPalette.count":"{count} found","findPalette.countLayouts":"{count} found in {layouts} layouts","findPalette.countTruncated":"First {count} results shown — refine the search","findPalette.noDocument":"Open a drawing to search","findPalette.layoutUnavailable":'Could not open layout "{layout}"',"findPalette.kind.text":"Text","findPalette.kind.mtext":"MText","findPalette.kind.attribute":"Attribute","findPalette.kind.block":"Block text","findPalette.kind.dimension":"Dimension","findPalette.kind.leader":"Leader","findPalette.kind.table":"Table","findPalette.unnamedLayout":"(unnamed layout)"},Co={"toolbar.select":"選択","toolbar.open":"開く","toolbar.pan":"画面移動","toolbar.zoom":"ズーム","toolbar.zoomExtent":"範囲","toolbar.zoomSmartExtents":"スマート","toolbar.zoomWindow":"窓","toolbar.zoomSaved":"保存済み","toolbar.zoomOriginal":"保存済み","toolbar.layer":"画層マネージャ","toolbar.find":"検索","toolbar.layerShort":"画層","toolbar.layout":"レイアウト","toolbar.settings":"設定","toolbar.simulatedMouseOn":"マウス","toolbar.simulatedMouseOff":"ルーペ","toolbar.measure":"計測","toolbar.measureDistance":"距離","toolbar.measureContinuous":"連続","toolbar.measureAngle":"角度","toolbar.measureArea":"面積","toolbar.measureArc":"円弧","toolbar.measurePoint":"座標","toolbar.showMeasurements":"表示","toolbar.hideMeasurements":"非表示","toolbar.measurementImport":"読み込み","toolbar.measurementExport":"書き出し","toolbar.clearMeasurements":"クリア","toolbar.measurementPanel":"結果","toolbar.switchBg":"背景","toolbar.readingMode":"閲覧","toolbar.annotation":"レビュー ツール","toolbar.annotationShort":"レビュー","toolbar.markupCloud":"雲マーク","toolbar.markupCallout":"吹き出し","toolbar.markupText":"文字","toolbar.markupRect":"長方形","toolbar.markupCircle":"円","toolbar.markupArrow":"矢印","toolbar.markupStamp":"スタンプ","toolbar.markupPanel":"結果","toolbar.markupImport":"読み込み","toolbar.markupExport":"書き出し","toolbar.clearMarkups":"クリア","toolbar.showMarkup":"表示","toolbar.hideMarkup":"非表示","toolbar.export":"書き出し","toolbar.exportHtml":"HTML 書き出し","toolbar.exportPdf":"PDF 書き出し","toolbar.exportSvg":"SVG 書き出し","toolbar.placement":"ツールバーの位置","toolbar.placementTop":"上","toolbar.placementBottom":"下","toolbar.placementLeft":"左","toolbar.placementRight":"右","toolbar.themeLight":"ライト","toolbar.themeDark":"ダーク","toolbar.locale":"言語","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"ツールバーを折りたたむ","toolbar.moreOverflow":"その他のツール","toolbar.expand":"ツールバーを展開","layerManager.title":"画層マネージャ","layerManager.name":"名前","layerManager.on":"表示","layerManager.color":"色","layerManager.currentLayer":"現在の画層","layerManager.searchPlaceholder":"画層を検索","layerManager.zoomToLayer":"画層にズームしました: {layer}","layerManager.sortByNameAsc":"名前の昇順で並べ替え","layerManager.sortByNameDesc":"名前の降順で並べ替え","layerManager.sortByNameNone":"名前の並べ替えを解除","colorPicker.title":"色を選択","colorPicker.index":"色番号: ","colorPicker.rgb":"RGB: ","colorPicker.input":"色","colorPicker.inputPlaceholder":"1-255 または #RRGGBB","colorPicker.ok":"OK","colorPicker.cancel":"キャンセル","dockPanel.close":"パネルを閉じる","dockPanel.dockSide":"ドッキング位置","dockPanel.dockTop":"上にドッキング","dockPanel.dockBottom":"下にドッキング","dockPanel.dockLeft":"左にドッキング","dockPanel.dockRight":"右にドッキング","dockPanel.moreTabs":"その他のタブ","dockPanel.tab.layers":"画層","dockPanel.tab.review":"レビュー","dockPanel.tab.find":"検索","dockPanel.tab.measurements":"計測","dockPanel.resize":"パネルのサイズを変更","reviewPalette.searchPlaceholder":"マークアップを検索","reviewPalette.empty":"マークアップはまだありません","reviewPalette.type":"種類","reviewPalette.status":"状態","reviewPalette.author":"作成者","reviewPalette.summary":"概要","reviewPalette.details":"詳細","reviewPalette.closeDetails":"詳細を閉じる","reviewPalette.label":"ラベル","reviewPalette.comment":"コメント","reviewPalette.zoomTo":"ズーム","reviewPalette.delete":"削除","reviewPalette.clear":"すべてクリア","reviewPalette.statusValues.open":"未対応","reviewPalette.statusValues.question":"質問","reviewPalette.statusValues.answered":"回答済み","reviewPalette.statusValues.closed":"完了","reviewPalette.typeValues.cloud":"雲マーク","reviewPalette.typeValues.callout":"吹き出し","reviewPalette.typeValues.text":"文字","reviewPalette.typeValues.rect":"長方形","reviewPalette.typeValues.circle":"円","reviewPalette.typeValues.arrow":"矢印","reviewPalette.typeValues.stamp":"スタンプ","reviewPalette.typeValues.line":"線分","reviewPalette.typeValues.highlight":"ハイライト","reviewPalette.typeValues.symbol":"シンボル","measurePalette.filterGroup":"種類でフィルタ","measurePalette.empty":"計測はまだありません","measurePalette.type":"種類","measurePalette.value":"値","measurePalette.delete":"削除","measurePalette.clear":"すべてクリア","measurePalette.typeValues.distance":"距離","measurePalette.typeValues.angle":"角度","measurePalette.typeValues.area":"面積","measurePalette.typeValues.arc":"円弧","measurePalette.typeValues.point":"座標","findPalette.placeholder":"文字を検索","findPalette.input":"検索文字列","findPalette.find":"検索","findPalette.matchCase":"大文字と小文字を区別","findPalette.currentLayoutOnly":"現在のレイアウトのみ","findPalette.hint":"Enter キーを押すと、図面全体 (すべてのレイアウト) の文字、マルチテキスト、属性、およびブロック、寸法、引出線、表に含まれる文字を検索します。","findPalette.hintLayout":"Enter キーを押すと、現在のレイアウトの文字、マルチテキスト、属性、およびブロック、寸法、引出線、表に含まれる文字を検索します。","findPalette.noResults":"文字が見つかりません","findPalette.count":"{count} 件見つかりました","findPalette.countLayouts":"{layouts} 個のレイアウトで {count} 件見つかりました","findPalette.countTruncated":"最初の {count} 件を表示しています — 検索条件を絞り込んでください","findPalette.noDocument":"検索するには図面を開いてください","findPalette.layoutUnavailable":"レイアウト「{layout}」を開けませんでした","findPalette.kind.text":"文字","findPalette.kind.mtext":"マルチテキスト","findPalette.kind.attribute":"属性","findPalette.kind.block":"ブロック内の文字","findPalette.kind.dimension":"寸法","findPalette.kind.leader":"引出線","findPalette.kind.table":"表","findPalette.unnamedLayout":"(名前のないレイアウト)"},Eo={"toolbar.select":"선택","toolbar.open":"열기","toolbar.pan":"초점이동","toolbar.zoom":"줌","toolbar.zoomExtent":"범위","toolbar.zoomSmartExtents":"스마트","toolbar.zoomWindow":"윈도우","toolbar.zoomSaved":"저장된 뷰","toolbar.zoomOriginal":"저장된 뷰","toolbar.layer":"도면층 관리자","toolbar.find":"찾기","toolbar.layerShort":"도면층","toolbar.layout":"배치","toolbar.settings":"설정","toolbar.simulatedMouseOn":"마우스","toolbar.simulatedMouseOff":"돋보기","toolbar.measure":"측정","toolbar.measureDistance":"거리","toolbar.measureContinuous":"연속","toolbar.measureAngle":"각도","toolbar.measureArea":"면적","toolbar.measureArc":"호","toolbar.measurePoint":"XY","toolbar.showMeasurements":"표시","toolbar.hideMeasurements":"숨기기","toolbar.measurementImport":"가져오기","toolbar.measurementExport":"내보내기","toolbar.clearMeasurements":"지우기","toolbar.measurementPanel":"결과","toolbar.switchBg":"배경","toolbar.readingMode":"읽기","toolbar.annotation":"검토 도구","toolbar.annotationShort":"검토","toolbar.markupCloud":"구름","toolbar.markupCallout":"설명선","toolbar.markupText":"문자","toolbar.markupRect":"직사각형","toolbar.markupCircle":"원","toolbar.markupArrow":"화살표","toolbar.markupStamp":"스탬프","toolbar.markupPanel":"결과","toolbar.markupImport":"가져오기","toolbar.markupExport":"내보내기","toolbar.clearMarkups":"지우기","toolbar.showMarkup":"표시","toolbar.hideMarkup":"숨기기","toolbar.export":"내보내기","toolbar.exportHtml":"HTML 내보내기","toolbar.exportPdf":"PDF 내보내기","toolbar.exportSvg":"SVG 내보내기","toolbar.placement":"도구막대 위치","toolbar.placementTop":"위쪽","toolbar.placementBottom":"아래쪽","toolbar.placementLeft":"왼쪽","toolbar.placementRight":"오른쪽","toolbar.themeLight":"밝게","toolbar.themeDark":"어둡게","toolbar.locale":"언어","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"도구막대 접기","toolbar.moreOverflow":"추가 도구","toolbar.expand":"도구막대 펼치기","layerManager.title":"도면층 관리자","layerManager.name":"이름","layerManager.on":"켜기","layerManager.color":"색상","layerManager.currentLayer":"현재 도면층","layerManager.searchPlaceholder":"도면층 검색","layerManager.zoomToLayer":"도면층으로 줌: {layer}","layerManager.sortByNameAsc":"이름 오름차순 정렬","layerManager.sortByNameDesc":"이름 내림차순 정렬","layerManager.sortByNameNone":"이름 정렬 해제","colorPicker.title":"색상 선택","colorPicker.index":"색상 번호: ","colorPicker.rgb":"RGB: ","colorPicker.input":"색상","colorPicker.inputPlaceholder":"1-255 또는 #RRGGBB","colorPicker.ok":"확인","colorPicker.cancel":"취소","dockPanel.close":"패널 닫기","dockPanel.dockSide":"도킹 위치","dockPanel.dockTop":"위쪽에 도킹","dockPanel.dockBottom":"아래쪽에 도킹","dockPanel.dockLeft":"왼쪽에 도킹","dockPanel.dockRight":"오른쪽에 도킹","dockPanel.moreTabs":"추가 탭","dockPanel.tab.layers":"도면층","dockPanel.tab.review":"검토","dockPanel.tab.find":"찾기","dockPanel.tab.measurements":"측정","dockPanel.resize":"패널 크기 조정","reviewPalette.searchPlaceholder":"마크업 검색","reviewPalette.empty":"아직 마크업이 없습니다","reviewPalette.type":"유형","reviewPalette.status":"상태","reviewPalette.author":"작성자","reviewPalette.summary":"요약","reviewPalette.details":"상세 정보","reviewPalette.closeDetails":"상세 정보 닫기","reviewPalette.label":"레이블","reviewPalette.comment":"설명","reviewPalette.zoomTo":"줌","reviewPalette.delete":"삭제","reviewPalette.clear":"모두 지우기","reviewPalette.statusValues.open":"열림","reviewPalette.statusValues.question":"질문","reviewPalette.statusValues.answered":"답변됨","reviewPalette.statusValues.closed":"닫힘","reviewPalette.typeValues.cloud":"구름","reviewPalette.typeValues.callout":"설명선","reviewPalette.typeValues.text":"문자","reviewPalette.typeValues.rect":"직사각형","reviewPalette.typeValues.circle":"원","reviewPalette.typeValues.arrow":"화살표","reviewPalette.typeValues.stamp":"스탬프","reviewPalette.typeValues.line":"선","reviewPalette.typeValues.highlight":"강조","reviewPalette.typeValues.symbol":"기호","measurePalette.filterGroup":"유형별 필터","measurePalette.empty":"아직 측정이 없습니다","measurePalette.type":"유형","measurePalette.value":"값","measurePalette.delete":"삭제","measurePalette.clear":"모두 지우기","measurePalette.typeValues.distance":"거리","measurePalette.typeValues.angle":"각도","measurePalette.typeValues.area":"면적","measurePalette.typeValues.arc":"호","measurePalette.typeValues.point":"XY","findPalette.placeholder":"문자 찾기","findPalette.input":"검색 문자","findPalette.find":"찾기","findPalette.matchCase":"대소문자 구분","findPalette.currentLayoutOnly":"현재 배치만","findPalette.hint":"Enter 키를 눌러 전체 도면(모든 배치)에서 문자, 여러 줄 문자, 속성 및 블록, 치수, 지시선, 테이블 내 문자를 검색합니다.","findPalette.hintLayout":"Enter 키를 눌러 현재 배치에서 문자, 여러 줄 문자, 속성 및 블록, 치수, 지시선, 테이블 내 문자를 검색합니다.","findPalette.noResults":"문자를 찾을 수 없습니다","findPalette.count":"{count}개 찾음","findPalette.countLayouts":"{layouts}개 배치에서 {count}개 찾음","findPalette.countTruncated":"처음 {count}개 결과만 표시됩니다 — 검색 조건을 좁히십시오","findPalette.noDocument":"검색하려면 도면을 여십시오","findPalette.layoutUnavailable":'배치 "{layout}"을(를) 열 수 없습니다',"findPalette.kind.text":"문자","findPalette.kind.mtext":"여러 줄 문자","findPalette.kind.attribute":"속성","findPalette.kind.block":"블록 문자","findPalette.kind.dimension":"치수","findPalette.kind.leader":"지시선","findPalette.kind.table":"테이블","findPalette.unnamedLayout":"(이름 없는 배치)"},To={"toolbar.select":"Seç","toolbar.open":"Aç","toolbar.pan":"Kaydır","toolbar.zoom":"Yakınlaştır","toolbar.zoomExtent":"Sınırlar","toolbar.zoomSmartExtents":"Akıllı","toolbar.zoomWindow":"Pencere","toolbar.zoomSaved":"Kayıtlı","toolbar.zoomOriginal":"Kayıtlı","toolbar.layer":"Katman Yöneticisi","toolbar.find":"Bul","toolbar.layerShort":"Katman","toolbar.layout":"Düzen","toolbar.settings":"Ayarlar","toolbar.simulatedMouseOn":"Fare","toolbar.simulatedMouseOff":"Büyüteç","toolbar.measure":"Ölçüm","toolbar.measureDistance":"Mesafe","toolbar.measureContinuous":"Sürekli","toolbar.measureAngle":"Açı","toolbar.measureArea":"Alan","toolbar.measureArc":"Yay","toolbar.measurePoint":"XY","toolbar.showMeasurements":"Göster","toolbar.hideMeasurements":"Gizle","toolbar.measurementImport":"İçe Aktar","toolbar.measurementExport":"Dışa Aktar","toolbar.clearMeasurements":"Temizle","toolbar.measurementPanel":"Sonuç","toolbar.switchBg":"Arka Plan","toolbar.readingMode":"Okuma","toolbar.annotation":"İnceleme araçları","toolbar.annotationShort":"İnceleme","toolbar.markupCloud":"Bulut","toolbar.markupCallout":"Çağrı","toolbar.markupText":"Metin","toolbar.markupRect":"Dikdörtgen","toolbar.markupCircle":"Daire","toolbar.markupArrow":"Ok","toolbar.markupStamp":"Damga","toolbar.markupPanel":"Sonuç","toolbar.markupImport":"İçe Aktar","toolbar.markupExport":"Dışa Aktar","toolbar.clearMarkups":"Temizle","toolbar.showMarkup":"Göster","toolbar.hideMarkup":"Gizle","toolbar.export":"Dışa Aktar","toolbar.exportHtml":"HTML Dışa Aktar","toolbar.exportPdf":"PDF Dışa Aktar","toolbar.exportSvg":"SVG Dışa Aktar","toolbar.placement":"Araç Çubuğu Konumu","toolbar.placementTop":"Üst","toolbar.placementBottom":"Alt","toolbar.placementLeft":"Sol","toolbar.placementRight":"Sağ","toolbar.themeLight":"Açık","toolbar.themeDark":"Koyu","toolbar.locale":"Dil","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"Araç çubuğunu daralt","toolbar.moreOverflow":"Diğer araçlar","toolbar.expand":"Araç çubuğunu genişlet","layerManager.title":"Katman Yöneticisi","layerManager.name":"Ad","layerManager.on":"Açık","layerManager.color":"Renk","layerManager.currentLayer":"Geçerli katman","layerManager.searchPlaceholder":"Katmanlarda ara","layerManager.zoomToLayer":"Katmana yakınlaştırıldı: {layer}","layerManager.sortByNameAsc":"Ada göre artan sırala","layerManager.sortByNameDesc":"Ada göre azalan sırala","layerManager.sortByNameNone":"Ad sıralamasını temizle","colorPicker.title":"Renk Seç","colorPicker.index":"Renk İndeksi: ","colorPicker.rgb":"RGB: ","colorPicker.input":"Renk","colorPicker.inputPlaceholder":"1-255 veya #RRGGBB","colorPicker.ok":"Tamam","colorPicker.cancel":"İptal","dockPanel.close":"Paneli kapat","dockPanel.dockSide":"Yerleşim kenarı","dockPanel.dockTop":"Üste yerleştir","dockPanel.dockBottom":"Alta yerleştir","dockPanel.dockLeft":"Sola yerleştir","dockPanel.dockRight":"Sağa yerleştir","dockPanel.moreTabs":"Diğer sekmeler","dockPanel.tab.layers":"Katmanlar","dockPanel.tab.review":"İnceleme","dockPanel.tab.find":"Bul","dockPanel.tab.measurements":"Ölçümler","dockPanel.resize":"Panel boyutunu ayarla","reviewPalette.searchPlaceholder":"İşaretlerde ara","reviewPalette.empty":"Henüz işaret yok","reviewPalette.type":"Tür","reviewPalette.status":"Durum","reviewPalette.author":"Yazar","reviewPalette.summary":"Özet","reviewPalette.details":"Ayrıntılar","reviewPalette.closeDetails":"Ayrıntıları kapat","reviewPalette.label":"Etiket","reviewPalette.comment":"Yorum","reviewPalette.zoomTo":"Yakınlaştır","reviewPalette.delete":"Sil","reviewPalette.clear":"Tümünü temizle","reviewPalette.statusValues.open":"Açık","reviewPalette.statusValues.question":"Soru","reviewPalette.statusValues.answered":"Yanıtlandı","reviewPalette.statusValues.closed":"Kapalı","reviewPalette.typeValues.cloud":"Bulut","reviewPalette.typeValues.callout":"Çağrı","reviewPalette.typeValues.text":"Metin","reviewPalette.typeValues.rect":"Dikdörtgen","reviewPalette.typeValues.circle":"Daire","reviewPalette.typeValues.arrow":"Ok","reviewPalette.typeValues.stamp":"Damga","reviewPalette.typeValues.line":"Çizgi","reviewPalette.typeValues.highlight":"Vurgu","reviewPalette.typeValues.symbol":"Sembol","measurePalette.filterGroup":"Türe göre filtrele","measurePalette.empty":"Henüz ölçüm yok","measurePalette.type":"Tür","measurePalette.value":"Değer","measurePalette.delete":"Sil","measurePalette.clear":"Tümünü temizle","measurePalette.typeValues.distance":"Mesafe","measurePalette.typeValues.angle":"Açı","measurePalette.typeValues.area":"Alan","measurePalette.typeValues.arc":"Yay","measurePalette.typeValues.point":"XY","findPalette.placeholder":"Metin ara","findPalette.input":"Aranacak metin","findPalette.find":"Bul","findPalette.matchCase":"Büyük/küçük harf duyarlı","findPalette.currentLayoutOnly":"Yalnızca geçerli yerleşim","findPalette.hint":"Tüm çizimde (tüm yerleşimler) metin, çok satırlı metin, öznitelikler ile blok, ölçü, kılavuz ve tablolardaki metni aramak için Enter tuşuna basın.","findPalette.hintLayout":"Geçerli yerleşimde metin, çok satırlı metin, öznitelikler ile blok, ölçü, kılavuz ve tablolardaki metni aramak için Enter tuşuna basın.","findPalette.noResults":"Metin bulunamadı","findPalette.count":"{count} sonuç","findPalette.countLayouts":"{layouts} yerleşimde {count} sonuç","findPalette.countTruncated":"İlk {count} sonuç gösteriliyor — aramayı daraltın","findPalette.noDocument":"Aramak için bir çizim açın","findPalette.layoutUnavailable":'"{layout}" yerleşimi açılamadı',"findPalette.kind.text":"Metin","findPalette.kind.mtext":"Çok satırlı metin","findPalette.kind.attribute":"Öznitelik","findPalette.kind.block":"Blok metni","findPalette.kind.dimension":"Ölçü","findPalette.kind.leader":"Kılavuz","findPalette.kind.table":"Tablo","findPalette.unnamedLayout":"(adsız yerleşim)"},Io={"toolbar.select":"选择","toolbar.open":"打开","toolbar.pan":"平移","toolbar.zoom":"缩放","toolbar.zoomExtent":"范围","toolbar.zoomSmartExtents":"智能","toolbar.zoomWindow":"窗口","toolbar.zoomSaved":"保存的视图","toolbar.zoomOriginal":"保存的视图","toolbar.layer":"图层管理器","toolbar.find":"查找","toolbar.layerShort":"图层","toolbar.layout":"布局","toolbar.settings":"设置","toolbar.simulatedMouseOn":"鼠标","toolbar.simulatedMouseOff":"放大","toolbar.measure":"测量","toolbar.measureDistance":"测距离","toolbar.measureContinuous":"连续测","toolbar.measureAngle":"测角度","toolbar.measureArea":"测面积","toolbar.measureArc":"测弧长","toolbar.measurePoint":"测坐标","toolbar.showMeasurements":"显示","toolbar.hideMeasurements":"隐藏","toolbar.measurementImport":"导入","toolbar.measurementExport":"导出","toolbar.clearMeasurements":"清除","toolbar.measurementPanel":"看结果","toolbar.switchBg":"背景","toolbar.readingMode":"阅读","toolbar.annotation":"审阅工具","toolbar.annotationShort":"批注","toolbar.markupCloud":"云线","toolbar.markupCallout":"标注","toolbar.markupText":"文字","toolbar.markupRect":"矩形","toolbar.markupCircle":"圆","toolbar.markupArrow":"箭头","toolbar.markupStamp":"图章","toolbar.markupPanel":"看结果","toolbar.markupImport":"导入","toolbar.markupExport":"导出","toolbar.clearMarkups":"清除","toolbar.showMarkup":"显示","toolbar.hideMarkup":"隐藏","toolbar.export":"导出","toolbar.exportHtml":"导出 HTML","toolbar.exportPdf":"导出 PDF","toolbar.exportSvg":"导出 SVG","toolbar.placement":"工具栏位置","toolbar.placementTop":"上方","toolbar.placementBottom":"下方","toolbar.placementLeft":"左侧","toolbar.placementRight":"右侧","toolbar.themeLight":"浅色","toolbar.themeDark":"深色","toolbar.locale":"语言","toolbar.localeEn":"English","toolbar.localeZh":"中文","toolbar.localeCs":"Čeština","toolbar.localeTr":"Türkçe","toolbar.localeAr":"العربية","toolbar.localeJa":"日本語","toolbar.localeKo":"한국어","toolbar.collapse":"收起工具栏","toolbar.moreOverflow":"更多工具","toolbar.expand":"展开工具栏","layerManager.title":"图层管理器","layerManager.name":"名称","layerManager.on":"开","layerManager.color":"颜色","layerManager.currentLayer":"当前图层","layerManager.searchPlaceholder":"搜索图层","layerManager.zoomToLayer":"已缩放至图层：{layer}","layerManager.sortByNameAsc":"按名称升序排序","layerManager.sortByNameDesc":"按名称降序排序","layerManager.sortByNameNone":"取消名称排序","colorPicker.title":"选择颜色","colorPicker.index":"颜色索引：","colorPicker.rgb":"RGB：","colorPicker.input":"颜色","colorPicker.inputPlaceholder":"1-255 或 #RRGGBB","colorPicker.ok":"确定","colorPicker.cancel":"取消","dockPanel.close":"关闭面板","dockPanel.dockSide":"停靠位置","dockPanel.dockTop":"停靠在顶部","dockPanel.dockBottom":"停靠在底部","dockPanel.dockLeft":"停靠在左侧","dockPanel.dockRight":"停靠在右侧","dockPanel.moreTabs":"更多标签页","dockPanel.tab.layers":"图层","dockPanel.tab.review":"批注","dockPanel.tab.find":"查找","dockPanel.tab.measurements":"测量","dockPanel.resize":"调整面板高度","reviewPalette.searchPlaceholder":"搜索批注","reviewPalette.empty":"暂无批注","reviewPalette.type":"类型","reviewPalette.status":"状态","reviewPalette.author":"作者","reviewPalette.summary":"摘要","reviewPalette.details":"详情","reviewPalette.closeDetails":"关闭详情","reviewPalette.label":"标签","reviewPalette.comment":"评论","reviewPalette.zoomTo":"缩放到","reviewPalette.delete":"删除","reviewPalette.clear":"全部清除","reviewPalette.statusValues.open":"打开","reviewPalette.statusValues.question":"疑问","reviewPalette.statusValues.answered":"已答复","reviewPalette.statusValues.closed":"已关闭","reviewPalette.typeValues.cloud":"云线","reviewPalette.typeValues.callout":"标注","reviewPalette.typeValues.text":"文字","reviewPalette.typeValues.rect":"矩形","reviewPalette.typeValues.circle":"圆","reviewPalette.typeValues.arrow":"箭头","reviewPalette.typeValues.stamp":"图章","reviewPalette.typeValues.line":"直线","reviewPalette.typeValues.highlight":"高亮","reviewPalette.typeValues.symbol":"符号","measurePalette.filterGroup":"按类型筛选","measurePalette.empty":"暂无测量","measurePalette.type":"类型","measurePalette.value":"数值","measurePalette.delete":"删除","measurePalette.clear":"全部清除","measurePalette.typeValues.distance":"距离","measurePalette.typeValues.angle":"角度","measurePalette.typeValues.area":"面积","measurePalette.typeValues.arc":"弧长","measurePalette.typeValues.point":"坐标","findPalette.placeholder":"查找文字","findPalette.input":"搜索文字","findPalette.find":"查找","findPalette.matchCase":"区分大小写","findPalette.currentLayoutOnly":"仅当前布局","findPalette.hint":"按回车键在整个图纸（所有布局）中搜索文字、多行文字、属性，以及块、标注、引线和表格中的文字。","findPalette.hintLayout":"按回车键在当前布局中搜索文字、多行文字、属性，以及块、标注、引线和表格中的文字。","findPalette.noResults":"未找到文字","findPalette.count":"找到 {count} 项","findPalette.countLayouts":"在 {layouts} 个布局中找到 {count} 项","findPalette.countTruncated":"仅显示前 {count} 项结果，请缩小搜索范围","findPalette.noDocument":"请先打开图纸再搜索","findPalette.layoutUnavailable":"无法打开布局“{layout}”","findPalette.kind.text":"文字","findPalette.kind.mtext":"多行文字","findPalette.kind.attribute":"属性","findPalette.kind.block":"块文字","findPalette.kind.dimension":"标注","findPalette.kind.leader":"引线","findPalette.kind.table":"表格","findPalette.unnamedLayout":"（未命名布局）"},A="simpleUi";let Ne=!1;function D(r){const e={};for(const[t,a]of Object.entries(r)){const o=t.split(".");let l=e;for(let i=0;i<o.length-1;i++){const n=o[i],s=l[n];(!s||typeof s=="string")&&(l[n]={}),l=l[n]}l[o[o.length-1]]=a}return e}function So(){Ne||(C.mergeLocaleMessage("en",{command:ko,[A]:D(pt)}),C.mergeLocaleMessage("zh",{command:Lo,[A]:D(Io)}),C.mergeLocaleMessage("ja",{command:yo,[A]:D(Co)}),C.mergeLocaleMessage("ko",{command:wo,[A]:D(Eo)}),C.mergeLocaleMessage("cs",{command:go,[A]:D(Mo)}),C.mergeLocaleMessage("tr",{command:Po,[A]:D(To)}),C.mergeLocaleMessage("ar",{command:xo,[A]:D(vo)}),Ne=!0)}class Oo{t(e,t){const a=`${A}.${e}`;let o=C.t(a,{fallback:e});return o===e&&(o=pt[e]??e),t?Object.keys(t).reduce((l,i)=>l.replace(`{${i}}`,t[i]),o):o}}function Be(r){const e=r.getAttribute("data-ml-ui-theme");if(e==="light"||e==="dark")return e}function Re(r){const e=J.instance().getVar(se.COLORTHEME,r);return Ue(e)?"light":"dark"}class Ao{constructor(e,t){this.host=e,this.onThemeChanged=t,this.handleSysVarChanged=a=>{var o;const l=(o=g.instance.curDocument)==null?void 0:o.database;!l||a.database!==l||a.name.toLowerCase()===se.COLORTHEME.toLowerCase()&&this.applyTheme(Ue(a.newVal)?"light":"dark")},this.handleDocumentActivated=a=>{this.applyTheme(Re(a.doc.database))}}start(){this.syncFromCurrentSource(),J.instance().events.sysVarChanged.addEventListener(this.handleSysVarChanged),g.instance.events.documentActivated.addEventListener(this.handleDocumentActivated)}stop(){J.instance().events.sysVarChanged.removeEventListener(this.handleSysVarChanged),g.instance.events.documentActivated.removeEventListener(this.handleDocumentActivated)}getTheme(){return Be(this.host)??"dark"}setTheme(e){var t;const a=(t=g.instance.curDocument)==null?void 0:t.database;if(a){J.instance().setVar(se.COLORTHEME,e==="light"?1:0,a);return}this.applyTheme(e)}syncFromCurrentSource(){var e;const t=(e=g.instance.curDocument)==null?void 0:e.database;if(t){this.applyTheme(Re(t));return}Be(this.host)}applyTheme(e){var t;gt(e,this.host),(t=this.onThemeChanged)==null||t.call(this)}}const ce="ml-ex-ui-styles";function R(){if(Dt(),document.getElementById(ce))return;const r=document.createElement("style");r.id=ce,r.textContent=`
    .ml-ex-ui-layer-manager {
      position: absolute;
      z-index: 100;
      width: min(280px, calc(100% - 16px));
      max-width: calc(100% - 16px);
      min-height: 120px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      background: var(--ml-ui-bg, #ffffff);
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      box-shadow: var(--ml-ui-shadow, 0 6px 18px rgba(0, 0, 0, 0.35));
      border-radius: 8px;
      overflow: hidden;
      color: var(--ml-ui-text, #303133);
      font-size: 12px;
    }

    .ml-ex-ui-layer-manager.is-compact {
      width: calc(100% - 16px);
      max-width: none;
      border-radius: 12px 12px 8px 8px;
    }

    .ml-ex-ui-layer-manager.is-compact .ml-ex-ui-layer-table th:first-child,
    .ml-ex-ui-layer-manager.is-compact .ml-ex-ui-layer-table td:first-child {
      width: 100%;
      max-width: 0;
    }

    .ml-ex-ui-layer-manager.is-compact .ml-ex-ui-layer-name {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ml-ex-ui-layer-manager.is-hidden {
      display: none;
    }

    .ml-ex-ui-layer-manager .ml-ex-ui-layer-list {
      flex: 1;
      min-height: 0;
    }

    .ml-ex-ui-layer-manager-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 10px;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
      user-select: none;
      font-weight: 600;
      flex: 0 0 auto;
    }

    .ml-ex-ui-layer-table-wrap {
      overflow: auto;
      flex: 1;
    }

    .ml-ex-ui-layer-table {
      width: 100%;
      border-collapse: collapse;
    }

    .ml-ex-ui-layer-table th,
    .ml-ex-ui-layer-table td {
      padding: 4px 8px;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
      text-align: left;
    }

    .ml-ex-ui-layer-table th {
      position: sticky;
      top: 0;
      background: var(--ml-ui-bg, #ffffff);
      z-index: 1;
    }

    .ml-ex-ui-layer-table td.center,
    .ml-ex-ui-layer-table th.center {
      text-align: center;
      vertical-align: middle;
    }

    .ml-ex-ui-layer-name-header.is-sortable {
      padding: 0;
    }

    .ml-ex-ui-layer-name-sort {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      width: 100%;
      margin: 0;
      padding: 4px 8px;
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    .ml-ex-ui-layer-name-sort:hover {
      color: var(--ml-ui-accent, #409eff);
    }

    .ml-ex-ui-layer-name-header.is-sorted-asc .ml-ex-ui-layer-name-sort,
    .ml-ex-ui-layer-name-header.is-sorted-desc .ml-ex-ui-layer-name-sort {
      color: var(--ml-ui-accent, #409eff);
    }

    .ml-ex-ui-layer-sort-indicator {
      display: inline-block;
      min-width: 0.75em;
      font-size: 10px;
      line-height: 1;
      opacity: 0.85;
    }

    .ml-ex-ui-layer-header-on {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }

    .ml-ex-ui-layer-header-on span {
      line-height: 1;
    }

    .ml-ex-ui-layer-header-on input[type='checkbox'] {
      margin: 0;
    }

    .ml-ex-ui-layer-name {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }

    .ml-ex-ui-layer-current-marker {
      color: var(--ml-ui-accent, #409eff);
      font-weight: 600;
    }

    .ml-ex-ui-layer-color {
      display: inline-block;
      width: 20px;
      height: 20px;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 3px;
      cursor: pointer;
    }

    .ml-ex-ui-color-dialog-backdrop {
      position: fixed;
      inset: 0;
      z-index: 120;
      background: var(--ml-ui-overlay, rgba(0, 0, 0, 0.18));
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .ml-ex-ui-color-dialog {
      width: fit-content;
      max-width: calc(100vw - 24px);
      background: var(--ml-ui-bg, #ffffff);
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 8px;
      box-shadow: var(--ml-ui-shadow, 0 6px 18px rgba(0, 0, 0, 0.35));
      padding: 12px;
      color: var(--ml-ui-text, #303133);
      font-family: Arial, sans-serif;
      font-size: 12px;
    }

    .ml-ex-ui-color-dialog-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }

    .ml-ex-ui-color-dialog-title {
      font-weight: 600;
    }

    .ml-ex-ui-color-dialog-close {
      border: none;
      background: transparent;
      color: var(--ml-ui-text-muted, #606266);
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      padding: 2px 6px;
    }

    .ml-ex-ui-dialog-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 8px;
    }

    .ml-ex-ui-btn {
      padding: 4px 12px;
      border-radius: 4px;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      cursor: pointer;
      font-size: 12px;
    }

    .ml-ex-ui-btn-primary {
      border-color: var(--ml-ui-accent, #409eff);
      background: var(--ml-ui-accent, #409eff);
      color: #fff;
    }

    .ml-ex-ui-toast {
      position: fixed;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 200;
      padding: 8px 14px;
      border-radius: 6px;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      box-shadow: var(--ml-ui-shadow, 0 2px 6px rgba(0, 0, 0, 0.12));
    }

    .ml-ex-ui-layer-list {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      overflow: hidden;
      gap: 8px;
    }

    .ml-ex-ui-layer-toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      flex: 0 0 auto;
      padding: 0 8px;
      box-sizing: border-box;
    }

    .ml-ex-ui-layer-list > .ml-ex-ui-layer-toolbar:first-child {
      padding-top: 8px;
    }

    .ml-ex-ui-layer-search {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      flex: 1;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 4px;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      font: inherit;
      font-size: 12px;
      padding: 4px 8px;
    }

    .ml-ex-ui-review-palette {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      gap: 8px;
      padding: 8px;
      box-sizing: border-box;
      color: var(--ml-ui-text, #303133);
      font-size: 12px;
    }

    .ml-ex-ui-review-toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      flex: 0 0 auto;
    }

    .ml-ex-ui-review-search,
    .ml-ex-ui-review-input,
    .ml-ex-ui-review-select,
    .ml-ex-ui-review-textarea {
      box-sizing: border-box;
      width: 100%;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 4px;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      font: inherit;
      padding: 4px 8px;
    }

    .ml-ex-ui-review-search {
      flex: 1;
      min-width: 0;
    }

    .ml-ex-ui-review-textarea {
      resize: vertical;
      min-height: 44px;
    }

    .ml-ex-ui-review-btn {
      flex: 0 0 auto;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 4px;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      font: inherit;
      padding: 4px 8px;
      cursor: pointer;
    }

    .ml-ex-ui-review-btn:hover:not(:disabled) {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-review-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .ml-ex-ui-review-btn-danger {
      color: var(--ml-ui-danger, #f56c6c);
      border-color: var(--ml-ui-danger, #f56c6c);
    }

    .ml-ex-ui-review-table-wrap {
      flex: 1;
      min-height: 120px;
      overflow: auto;
    }

    .ml-ex-ui-review-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    .ml-ex-ui-review-table th,
    .ml-ex-ui-review-table td {
      padding: 4px 6px;
      text-align: left;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ml-ex-ui-review-table th {
      font-weight: 600;
      position: sticky;
      top: 0;
      background: var(--ml-ui-bg, #ffffff);
    }

    .ml-ex-ui-review-table th:nth-child(1),
    .ml-ex-ui-review-table td:nth-child(1) {
      width: 88px;
    }

    .ml-ex-ui-review-table th:nth-child(2),
    .ml-ex-ui-review-table td:nth-child(2) {
      width: 96px;
    }

    .ml-ex-ui-review-row {
      cursor: pointer;
    }

    .ml-ex-ui-review-row:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-review-row.is-selected {
      background: var(--ml-ui-accent-soft, rgba(64, 158, 255, 0.12));
    }

    .ml-ex-ui-review-empty-row td {
      text-align: center;
      color: var(--ml-ui-muted, #909399);
      white-space: normal;
      padding: 16px 8px;
    }

    .ml-ex-ui-review-detail {
      border-top: 1px solid var(--ml-ui-border, #dcdfe6);
      padding-top: 6px;
      max-height: 46%;
      overflow: auto;
      flex: 0 0 auto;
    }

    .ml-ex-ui-review-detail-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      margin-bottom: 4px;
    }

    .ml-ex-ui-review-detail-title {
      font-weight: 600;
    }

    .ml-ex-ui-review-detail-close {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      margin-left: auto;
      border: none;
      border-radius: 50%;
      background: transparent;
      color: var(--ml-ui-text, #303133);
      cursor: pointer;
      padding: 0;
    }

    .ml-ex-ui-review-detail-close:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-review-field {
      margin-bottom: 4px;
    }

    .ml-ex-ui-review-field-label {
      display: block;
      margin-bottom: 2px;
      line-height: 1.2;
    }

    .ml-ex-ui-review-detail-actions {
      display: flex;
      flex-direction: row;
      justify-content: flex-start;
      align-items: center;
      gap: 4px;
      margin-top: 4px;
    }

    .ml-ex-ui-review-detail-actions .ml-ex-ui-review-btn {
      flex: 0 0 auto;
      width: auto;
    }

    .ml-ex-ui-measure-palette {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      gap: 8px;
      padding: 8px;
      box-sizing: border-box;
      color: var(--ml-ui-text, #303133);
      font-size: 12px;
    }

    .ml-ex-ui-measure-toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      flex: 0 0 auto;
    }

    .ml-ex-ui-measure-filter {
      display: flex;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 4px;
    }

    .ml-ex-ui-measure-filter-btn {
      flex: 1 1 0;
      min-width: 0;
      border: none;
      border-right: 1px solid var(--ml-ui-border, #dcdfe6);
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      font: inherit;
      font-size: 11px;
      padding: 4px 2px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .ml-ex-ui-measure-filter-btn:last-child {
      border-right: none;
    }

    .ml-ex-ui-measure-filter-btn:hover:not(.is-active) {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-measure-filter-btn.is-active {
      background: var(--ml-ui-accent-soft, rgba(64, 158, 255, 0.16));
      color: var(--ml-ui-accent, #409eff);
    }

    .ml-ex-ui-measure-btn {
      flex: 0 0 auto;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 4px;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      font: inherit;
      padding: 4px 8px;
      cursor: pointer;
    }

    .ml-ex-ui-measure-btn:hover:not(:disabled) {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-measure-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .ml-ex-ui-measure-btn-danger {
      color: #f56c6c;
      border-color: rgba(245, 108, 108, 0.55);
    }

    .ml-ex-ui-measure-table-wrap {
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
    }

    .ml-ex-ui-measure-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    .ml-ex-ui-measure-table th,
    .ml-ex-ui-measure-table td {
      padding: 6px 8px;
      text-align: left;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ml-ex-ui-measure-table th {
      font-weight: 600;
      color: var(--ml-ui-text-muted, #606266);
    }

    .ml-ex-ui-measure-table th:nth-child(1),
    .ml-ex-ui-measure-table td:nth-child(1) {
      width: 28%;
    }

    .ml-ex-ui-measure-actions-col {
      width: 72px;
      text-align: right;
    }

    .ml-ex-ui-measure-row {
      cursor: pointer;
    }

    .ml-ex-ui-measure-row:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.04));
    }

    .ml-ex-ui-measure-row.is-selected {
      background: var(--ml-ui-accent-soft, rgba(64, 158, 255, 0.12));
    }

    .ml-ex-ui-measure-empty-row td {
      text-align: center;
      color: var(--ml-ui-text-muted, #606266);
      cursor: default;
    }

    .ml-ex-ui-measure-row-delete {
      padding: 2px 6px;
      font-size: 11px;
    }

    .ml-ex-ui-find-palette {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      gap: 8px;
      padding: 8px;
      box-sizing: border-box;
      color: var(--ml-ui-text, #303133);
      font-size: 12px;
    }

    .ml-ex-ui-find-form {
      display: flex;
      gap: 8px;
      align-items: center;
      flex: 0 0 auto;
    }

    .ml-ex-ui-find-input {
      flex: 1 1 auto;
      min-width: 0;
      box-sizing: border-box;
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 4px;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      font: inherit;
      /* 16px avoids iOS focus zoom on touch screens. */
      font-size: 16px;
      padding: 4px 8px;
    }

    .ml-ex-ui-find-option {
      display: flex;
      gap: 6px;
      align-items: center;
      flex: 0 0 auto;
      cursor: pointer;
    }

    .ml-ex-ui-find-status {
      flex: 0 0 auto;
      color: var(--ml-ui-text-muted, #606266);
    }

    .ml-ex-ui-find-list {
      flex: 1 1 auto;
      min-height: 0;
      margin: 0;
      padding: 0;
      list-style: none;
      overflow: auto;
      touch-action: pan-y;
    }

    .ml-ex-ui-find-row {
      padding: 6px 8px;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
      cursor: pointer;
    }

    .ml-ex-ui-find-row:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.04));
    }

    .ml-ex-ui-find-row.is-selected {
      background: var(--ml-ui-accent-soft, rgba(64, 158, 255, 0.12));
    }

    .ml-ex-ui-find-layout {
      color: var(--ml-ui-text-muted, #606266);
      font-size: 11px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ml-ex-ui-find-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ml-ex-ui-find-meta {
      color: var(--ml-ui-text-muted, #606266);
      font-size: 11px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ml-ex-ui-layer-list .ml-ex-ui-layer-table-wrap {
      flex: 1;
      min-height: 0;
    }

    .ml-ex-ui-host-dock {
      min-height: 0;
      min-width: 0;
    }

    .ml-ex-ui-host-dock:not([class*='ml-ex-ui-host-dock-']) {
      display: flex;
      flex-direction: column;
    }

    .ml-ex-ui-host-dock-top,
    .ml-ex-ui-host-dock-bottom,
    .ml-ex-ui-host-dock-sheet {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }

    .ml-ex-ui-host-dock-left,
    .ml-ex-ui-host-dock-right {
      display: flex;
      flex-direction: row;
      min-width: 0;
      min-height: 0;
    }

    .ml-ex-ui-dock-main {
      flex: 1 1 auto;
      min-height: 0;
      min-width: 0;
      position: relative;
      overflow: hidden;
    }

    .ml-ex-ui-dock-panel {
      --ml-ex-ui-dock-size: 240px;
      display: flex;
      flex-direction: column;
      flex: 0 0 auto;
      background: var(--ml-ui-bg, #ffffff);
      color: var(--ml-ui-text, #303133);
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      font-size: 12px;
      z-index: 25;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
    }

    .ml-ex-ui-dock-panel[data-open='false'] {
      display: none;
    }

    .ml-ex-ui-dock-panel[data-side='bottom'],
    .ml-ex-ui-dock-panel[data-side='top'] {
      width: 100%;
      height: var(--ml-ex-ui-dock-size);
      border-left: none;
      border-right: none;
    }

    .ml-ex-ui-dock-panel[data-side='bottom'] {
      border-bottom: none;
      border-top: none;
    }

    .ml-ex-ui-dock-panel[data-side='top'] {
      border-top: none;
      border-bottom: none;
    }

    .ml-ex-ui-dock-panel[data-side='left'],
    .ml-ex-ui-dock-panel[data-side='right'] {
      flex-direction: row;
      height: 100%;
      width: var(--ml-ex-ui-dock-size);
      border-top: none;
      border-bottom: none;
    }

    .ml-ex-ui-dock-content {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
    }

    .ml-ex-ui-dock-panel[data-side='left'] {
      border-left: none;
      border-right: none;
    }

    .ml-ex-ui-dock-panel[data-side='right'] {
      border-right: none;
      border-left: none;
    }

    .ml-ex-ui-dock-resize-handle {
      flex: 0 0 auto;
      background: transparent;
      touch-action: none;
      z-index: 1;
    }

    .ml-ex-ui-dock-resize-handle:hover,
    .ml-ex-ui-dock-resize-handle:active {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.08));
    }

    .ml-ex-ui-dock-panel[data-side='bottom'] .ml-ex-ui-dock-resize-handle {
      order: -1;
      width: 100%;
      height: 6px;
      cursor: ns-resize;
      border-top: 1px solid var(--ml-ui-border, #dcdfe6);
    }

    .ml-ex-ui-dock-panel[data-side='top'] .ml-ex-ui-dock-resize-handle {
      order: 2;
      width: 100%;
      height: 6px;
      cursor: ns-resize;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
    }

    .ml-ex-ui-dock-panel[data-side='left'] .ml-ex-ui-dock-resize-handle {
      order: 2;
      align-self: stretch;
      width: 6px;
      cursor: ew-resize;
      border-right: 1px solid var(--ml-ui-border, #dcdfe6);
    }

    .ml-ex-ui-dock-panel[data-side='right'] .ml-ex-ui-dock-resize-handle {
      order: -1;
      align-self: stretch;
      width: 6px;
      cursor: ew-resize;
      border-left: 1px solid var(--ml-ui-border, #dcdfe6);
    }

    .ml-ex-ui-dock-sheet-chrome {
      display: none;
      position: relative;
    }

    .ml-ex-ui-dock-sheet-grabber {
      flex: 1 1 auto;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 20px;
      cursor: ns-resize;
      touch-action: none;
    }

    .ml-ex-ui-dock-sheet-grabber::before {
      content: '';
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      width: 36px;
      height: 4px;
      border-radius: 2px;
      background: var(--ml-ui-text-muted, #909399);
      opacity: 0.7;
    }

    .ml-ex-ui-dock-sheet-close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 28px;
      border: none;
      background: transparent;
      color: var(--ml-ui-text-muted, #606266);
      cursor: pointer;
      flex: 0 0 auto;
      position: relative;
      z-index: 1;
    }

    .ml-ex-ui-dock-sheet-close:hover {
      color: var(--ml-ui-text, #303133);
    }

    .ml-ex-ui-dock-header {
      display: flex;
      align-items: stretch;
      flex: 0 0 auto;
      border-bottom: 1px solid var(--ml-ui-border, #dcdfe6);
      background: var(--ml-ui-bg, #ffffff);
      min-height: 28px;
    }

    .ml-ex-ui-dock-tabs-wrap {
      display: flex;
      align-items: stretch;
      flex: 1 1 auto;
      min-width: 0;
    }

    .ml-ex-ui-dock-tabs {
      display: flex;
      align-items: stretch;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
    }

    .ml-ex-ui-dock-tab-overflow-btn {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      border: none;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--ml-ui-text-muted, #606266);
      font-size: 14px;
      line-height: 1;
      cursor: pointer;
    }

    .ml-ex-ui-dock-tab-overflow-btn[hidden] {
      display: none !important;
    }

    .ml-ex-ui-dock-tab-overflow-btn:hover,
    .ml-ex-ui-dock-tab-overflow-btn.is-active {
      color: var(--ml-ui-text, #303133);
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.04));
    }

    .ml-ex-ui-dock-tab-overflow-btn.is-active {
      border-bottom-color: var(--ml-ui-accent, #409eff);
    }

    .ml-ex-ui-dock-tab[hidden] {
      display: none;
    }

    .ml-ex-ui-dock-tab {
      flex: 0 0 auto;
      border: none;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--ml-ui-text-muted, #606266);
      padding: 6px 12px;
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }

    .ml-ex-ui-dock-tab:hover {
      color: var(--ml-ui-text, #303133);
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.04));
    }

    .ml-ex-ui-dock-tab.is-active {
      color: var(--ml-ui-text, #303133);
      border-bottom-color: var(--ml-ui-accent, #409eff);
    }

    .ml-ex-ui-dock-actions {
      display: flex;
      align-items: center;
      flex: 0 0 auto;
      gap: 2px;
      padding: 0 4px;
    }

    .ml-ex-ui-dock-action-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: var(--ml-ui-text-muted, #606266);
      cursor: pointer;
    }

    .ml-ex-ui-dock-action-btn:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
      color: var(--ml-ui-text, #303133);
    }

    .ml-ex-ui-dock-body {
      flex: 1 1 auto;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
      position: relative;
    }

    .ml-ex-ui-dock-tab-panel {
      position: absolute;
      inset: 0;
      overflow: auto;
    }

    .ml-ex-ui-dock-tab-panel:has(> .ml-ex-ui-review-palette),
    .ml-ex-ui-dock-tab-panel:has(> .ml-ex-ui-measure-palette),
    .ml-ex-ui-dock-tab-panel:has(> .ml-ex-ui-find-palette),
    .ml-ex-ui-dock-tab-panel:has(> .ml-ex-ui-layer-list) {
      overflow: hidden;
    }

    .ml-ex-ui-dock-tab-panel[hidden] {
      display: none;
    }

    .ml-ex-ui-dock-side-menu {
      position: fixed;
      z-index: 110;
      min-width: 160px;
      padding: 4px 0;
      background: var(--ml-ui-bg, #ffffff);
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 6px;
      box-shadow: var(--ml-ui-shadow, 0 6px 18px rgba(0, 0, 0, 0.35));
    }

    .ml-ex-ui-dock-side-menu-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      border: none;
      background: transparent;
      color: var(--ml-ui-text, #303133);
      padding: 6px 12px;
      font-size: 12px;
      cursor: pointer;
      text-align: left;
    }

    .ml-ex-ui-dock-side-menu-item:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-dock-side-menu-item.is-selected {
      color: var(--ml-ui-accent, #409eff);
    }

    .ml-ex-ui-dock-tab-overflow-menu {
      position: fixed;
      z-index: 110;
      min-width: 160px;
      padding: 4px 0;
      background: var(--ml-ui-bg, #ffffff);
      border: 1px solid var(--ml-ui-border, #dcdfe6);
      border-radius: 6px;
      box-shadow: var(--ml-ui-shadow, 0 6px 18px rgba(0, 0, 0, 0.35));
    }

    .ml-ex-ui-dock-tab-overflow-menu-item {
      display: block;
      width: 100%;
      border: none;
      background: transparent;
      color: var(--ml-ui-text, #303133);
      padding: 6px 12px;
      font-size: 12px;
      cursor: pointer;
      text-align: left;
      white-space: nowrap;
    }

    .ml-ex-ui-dock-tab-overflow-menu-item:hover {
      background: var(--ml-ui-border, rgba(0, 0, 0, 0.06));
    }

    .ml-ex-ui-dock-tab-overflow-menu-item.is-selected {
      color: var(--ml-ui-accent, #409eff);
    }

    @media (max-width: ${zt}px) {
      .ml-ex-ui-dock-panel[data-open='true'][data-phone-sheet='true'] {
        position: absolute;
        left: 0;
        right: 0;
        top: auto;
        bottom: var(--ml-ex-ui-phone-sheet-inset, 0px);
        width: 100%;
        height: var(--ml-ex-ui-dock-size);
        max-height: calc(100% - var(--ml-ex-ui-phone-sheet-inset, 0px));
        flex: none;
        flex-direction: column;
        z-index: 35;
        border: none;
        border-top: 1px solid var(--ml-ui-border, #dcdfe6);
        border-radius: 12px 12px 0 0;
        box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.18);
      }

      .ml-ex-ui-dock-panel[data-phone-sheet='true'] .ml-ex-ui-dock-resize-handle {
        display: none;
      }

      .ml-ex-ui-dock-panel[data-phone-sheet='true'] .ml-ex-ui-dock-sheet-chrome {
        display: flex;
        align-items: center;
        flex: 0 0 auto;
        min-height: 28px;
      }

      .ml-ex-ui-dock-panel[data-phone-sheet='true'] .ml-ex-ui-dock-header {
        display: none;
      }

      .ml-ex-ui-host-dock-sheet .ml-ex-ui-dock-main {
        flex: 1 1 auto;
      }
    }
  `,document.head.appendChild(r)}function Do(){var r;At(),!document.querySelector(".ml-ex-ui-layer-manager, .ml-ex-ui-dock-panel, .ml-ex-ui-review-palette, .ml-ex-ui-measure-palette, .ml-ex-ui-find-palette")&&((r=document.getElementById(ce))==null||r.remove())}const ne=120,Ve=.75,zo=28;class No{constructor(e){this.tabs=new Map,this.closeListeners=new Set,this.overflowTabIds=[],this.resizeStartPos=0,this.resizeStartSize=0,this.handleResizePointerDown=o=>{if(o.button!==0||!this.isPanelOpen)return;o.preventDefault(),this.resizePointerId=o.pointerId,this.resizeStartPos=this.usesVerticalResize()?o.clientY:o.clientX,this.resizeStartSize=this.size;const l=o.currentTarget instanceof HTMLElement?o.currentTarget:this.resizeHandle;this.resizeCaptureTarget=l,l.setPointerCapture(o.pointerId),document.addEventListener("pointermove",this.handleResizePointerMove),document.addEventListener("pointerup",this.handleResizePointerUp),document.addEventListener("pointercancel",this.handleResizePointerUp)},this.handleResizePointerMove=o=>{if(this.resizePointerId!==o.pointerId)return;o.preventDefault();const l=this.usesPhoneSheet()?this.resizeStartPos-o.clientY:this.side==="bottom"?this.resizeStartPos-o.clientY:this.side==="top"?o.clientY-this.resizeStartPos:this.side==="right"?this.resizeStartPos-o.clientX:o.clientX-this.resizeStartPos;this.setSize(this.resizeStartSize+l)},this.handleResizePointerUp=o=>{if(this.resizePointerId!==o.pointerId)return;this.resizePointerId=void 0;const l=this.resizeCaptureTarget??this.resizeHandle;l.hasPointerCapture(o.pointerId)&&l.releasePointerCapture(o.pointerId),this.resizeCaptureTarget=void 0,document.removeEventListener("pointermove",this.handleResizePointerMove),document.removeEventListener("pointerup",this.handleResizePointerUp),document.removeEventListener("pointercancel",this.handleResizePointerUp)},this.handleDocumentPointerDown=o=>{o.target instanceof Node&&(this.sideMenuRoot&&!this.sideMenuRoot.contains(o.target)&&!this.sideMenuButton.contains(o.target)&&this.closeSideMenu(),this.overflowMenuRoot&&!this.overflowMenuRoot.contains(o.target)&&!this.overflowButton.contains(o.target)&&this.closeOverflowMenu())},this.handleMobileMediaChange=()=>{this.usesPhoneSheet()&&this.side!=="bottom"&&this.side!=="top"&&(this.size=this.defaultHeight),this.applyLayoutState()},this.host=e.host,this.i18n=e.i18n,this.side=e.defaultSide??"left",this.isPanelOpen=e.defaultOpen??!1,this.defaultHeight=e.defaultHeight??240,this.defaultWidth=e.defaultWidth??280,this.onOpen=e.onOpen,this.size=this.side==="bottom"||this.side==="top"?this.defaultHeight:this.defaultWidth,R(),this.ensureHostLayout(),this.root=document.createElement("div"),this.root.className="ml-ex-ui-dock-panel",this.root.dataset.side=this.side,this.root.dataset.open=String(this.isPanelOpen),this.resizeHandle=document.createElement("div"),this.resizeHandle.className="ml-ex-ui-dock-resize-handle",this.resizeHandle.addEventListener("pointerdown",this.handleResizePointerDown),this.contentEl=document.createElement("div"),this.contentEl.className="ml-ex-ui-dock-content";const t=document.createElement("div");t.className="ml-ex-ui-dock-header",this.tabsWrap=document.createElement("div"),this.tabsWrap.className="ml-ex-ui-dock-tabs-wrap",this.tabsEl=document.createElement("div"),this.tabsEl.className="ml-ex-ui-dock-tabs",this.tabsEl.setAttribute("role","tablist"),this.overflowButton=document.createElement("button"),this.overflowButton.type="button",this.overflowButton.className="ml-ex-ui-dock-tab-overflow-btn",this.overflowButton.hidden=!0,this.overflowButton.textContent="»",this.overflowButton.title=this.i18n.t("dockPanel.moreTabs"),this.overflowButton.setAttribute("aria-label",this.i18n.t("dockPanel.moreTabs")),this.overflowButton.addEventListener("click",o=>{o.stopPropagation(),this.toggleOverflowMenu()}),this.tabsWrap.appendChild(this.tabsEl),this.tabsWrap.appendChild(this.overflowButton),this.tabOverflowObserver=new ResizeObserver(()=>{this.scheduleUpdateTabOverflow()}),this.tabOverflowObserver.observe(this.tabsWrap);const a=document.createElement("div");a.className="ml-ex-ui-dock-actions",this.sideMenuButton=document.createElement("button"),this.sideMenuButton.type="button",this.sideMenuButton.className="ml-ex-ui-dock-action-btn",this.sideMenuButton.title=this.i18n.t("dockPanel.dockSide"),this.sideMenuButton.setAttribute("aria-label",this.i18n.t("dockPanel.dockSide")),this.sideMenuButton.appendChild(j(Oa)),this.sideMenuButton.addEventListener("click",o=>{o.stopPropagation(),this.toggleSideMenu()}),this.closeButton=document.createElement("button"),this.closeButton.type="button",this.closeButton.className="ml-ex-ui-dock-action-btn",this.closeButton.title=this.i18n.t("dockPanel.close"),this.closeButton.setAttribute("aria-label",this.i18n.t("dockPanel.close")),this.closeButton.appendChild(j(ot)),this.closeButton.addEventListener("click",()=>this.close()),a.appendChild(this.sideMenuButton),a.appendChild(this.closeButton),t.appendChild(this.tabsWrap),t.appendChild(a),this.bodyEl=document.createElement("div"),this.bodyEl.className="ml-ex-ui-dock-body",this.contentEl.appendChild(t),this.contentEl.appendChild(this.bodyEl),this.sheetChrome=document.createElement("div"),this.sheetChrome.className="ml-ex-ui-dock-sheet-chrome",this.sheetGrabber=document.createElement("div"),this.sheetGrabber.className="ml-ex-ui-dock-sheet-grabber",this.sheetGrabber.setAttribute("role","separator"),this.sheetGrabber.setAttribute("aria-orientation","horizontal"),this.sheetGrabber.title=this.i18n.t("dockPanel.resize"),this.sheetGrabber.setAttribute("aria-label",this.i18n.t("dockPanel.resize")),this.sheetGrabber.addEventListener("pointerdown",this.handleResizePointerDown),this.sheetCloseButton=document.createElement("button"),this.sheetCloseButton.type="button",this.sheetCloseButton.className="ml-ex-ui-dock-sheet-close",this.sheetCloseButton.title=this.i18n.t("dockPanel.close"),this.sheetCloseButton.setAttribute("aria-label",this.i18n.t("dockPanel.close")),this.sheetCloseButton.appendChild(j(Aa)),this.sheetCloseButton.addEventListener("click",()=>this.close()),this.sheetChrome.append(this.sheetGrabber,this.sheetCloseButton),this.root.appendChild(this.sheetChrome),this.root.appendChild(this.contentEl),this.root.appendChild(this.resizeHandle),this.ensureDockMainWrapper(),this.mountToHost(),this.bindMobileMediaQuery(),this.applyLayoutState()}addCloseListener(e){return this.closeListeners.add(e),()=>this.closeListeners.delete(e)}hasTab(e){return this.tabs.has(e)}addTab(e){if(this.tabs.has(e.id)||!e.labelKey&&!e.label)return!1;const t=`ml-ex-ui-dock-tab-${e.id}`,a=`ml-ex-ui-dock-tabpanel-${e.id}`,o=document.createElement("button");o.type="button",o.className="ml-ex-ui-dock-tab",o.id=t,o.setAttribute("role","tab"),o.setAttribute("aria-controls",a),o.dataset.tabId=e.id,o.textContent=this.getTabLabel(e),o.addEventListener("click",()=>{this.openPanel(e.id)});const l=document.createElement("div");return l.className="ml-ex-ui-dock-tab-panel",l.id=a,l.setAttribute("role","tabpanel"),l.setAttribute("aria-labelledby",t),l.dataset.tabId=e.id,l.hidden=!0,l.tabIndex=-1,l.appendChild(e.content),this.tabs.set(e.id,{id:e.id,labelKey:e.labelKey,label:e.label,tabButton:o,panel:l}),this.tabsEl.appendChild(o),this.bodyEl.appendChild(l),this.activeTabId||this.setActiveTab(e.id),this.scheduleUpdateTabOverflow(),!0}reparentTo(e){if(this.host===e){this.ensureMounted(),this.applyLayoutState();return}const t=this.isPanelOpen,a=this.activeTabId;this.closeSideMenu(),this.closeOverflowMenu(),this.releaseDockMainWrapper(),this.root.remove(),this.clearHostLayoutClasses(),this.host=e,this.ensureHostLayout(),this.ensureDockMainWrapper(),this.mountToHost(),this.isPanelOpen=t,a&&this.tabs.has(a)&&this.setActiveTab(a),this.ensureMounted(),this.applyLayoutState()}ensureMounted(){this.root.isConnected||this.mountToHost()}removeTab(e){const t=this.tabs.get(e);if(t){if(t.tabButton.remove(),t.panel.remove(),this.tabs.delete(e),this.activeTabId===e){const a=this.tabs.keys().next().value;this.activeTabId=void 0,a&&this.setActiveTab(a)}this.scheduleUpdateTabOverflow()}}get hasTabs(){return this.tabs.size>0}open(e){var t;(t=this.onOpen)==null||t.call(this),e?this.setActiveTab(e):this.activeTabId?this.setActiveTab(this.activeTabId):this.tabs.size>0&&this.setActiveTab(this.tabs.keys().next().value),this.isPanelOpen=!0,this.ensureMounted(),this.applyLayoutState()}close(){this.isPanelOpen=!1,this.closeSideMenu(),this.closeOverflowMenu(),this.applyLayoutState();for(const e of[...this.closeListeners])e()}toggle(e){if(this.isPanelOpen&&(!e||this.activeTabId===e)){this.close();return}this.open(e)}setSide(e){if(this.side===e)return;const t=this.side;this.side=e,(t==="left"||t==="right")&&(e==="left"||e==="right")||(t==="top"||t==="bottom")&&(e==="top"||e==="bottom")||(this.size=e==="bottom"||e==="top"?this.defaultHeight:this.defaultWidth),this.closeSideMenu(),this.closeOverflowMenu(),this.mountToHost(),this.applyLayoutState(),this.scheduleUpdateTabOverflow()}getMountHost(){return this.host}get isOpen(){return this.isPanelOpen}getSide(){return this.side}getSize(){return this.size}setPanelSize(e){this.setSize(e)}get activeTab(){return this.activeTabId}refreshLocale(){for(const e of this.tabs.values())e.tabButton.textContent=this.getTabLabel(e);this.sideMenuButton.title=this.i18n.t("dockPanel.dockSide"),this.sideMenuButton.setAttribute("aria-label",this.i18n.t("dockPanel.dockSide")),this.closeButton.title=this.i18n.t("dockPanel.close"),this.closeButton.setAttribute("aria-label",this.i18n.t("dockPanel.close")),this.overflowButton.title=this.i18n.t("dockPanel.moreTabs"),this.overflowButton.setAttribute("aria-label",this.i18n.t("dockPanel.moreTabs")),this.sheetGrabber.title=this.i18n.t("dockPanel.resize"),this.sheetGrabber.setAttribute("aria-label",this.i18n.t("dockPanel.resize")),this.sheetCloseButton.title=this.i18n.t("dockPanel.close"),this.sheetCloseButton.setAttribute("aria-label",this.i18n.t("dockPanel.close")),this.sideMenuRoot&&this.renderSideMenuItems(),this.overflowMenuRoot&&this.renderOverflowMenuItems(),this.scheduleUpdateTabOverflow()}destroy(){var e;document.removeEventListener("pointerdown",this.handleDocumentPointerDown,!0),document.removeEventListener("pointermove",this.handleResizePointerMove),document.removeEventListener("pointerup",this.handleResizePointerUp),document.removeEventListener("pointercancel",this.handleResizePointerUp),this.tabOverflowFrame!==void 0&&(cancelAnimationFrame(this.tabOverflowFrame),this.tabOverflowFrame=void 0),(e=this.tabOverflowObserver)==null||e.disconnect(),this.tabOverflowObserver=void 0,this.unbindMobileMediaQuery(),this.closeSideMenu(),this.closeOverflowMenu(),this.releaseDockMainWrapper(),this.clearHostLayoutClasses(),this.root.remove()}openPanel(e){this.setActiveTab(e),this.isPanelOpen=!0,this.applyLayoutState()}setActiveTab(e){if(this.tabs.has(e)){this.activeTabId=e;for(const t of this.tabs.values()){const a=t.id===e;t.tabButton.classList.toggle("is-active",a),t.tabButton.setAttribute("aria-selected",String(a)),t.tabButton.tabIndex=a?0:-1,t.panel.hidden=!a,a?t.panel.removeAttribute("aria-hidden"):t.panel.setAttribute("aria-hidden","true")}this.scheduleUpdateTabOverflow()}}ensureHostLayout(){getComputedStyle(this.host).position==="static"&&(this.host.style.position="relative"),this.host.classList.contains("ml-ex-ui-host-dock")||this.host.classList.add("ml-ex-ui-host-dock")}ensureDockMainWrapper(){var e;if((e=this.dockMainWrapper)!=null&&e.isConnected)return;const t=[];if(Array.from(this.host.childNodes).forEach(o=>{o instanceof HTMLElement&&o.classList.contains("ml-ex-ui-dock-panel")||t.push(o)}),t.length===0)return;const a=document.createElement("div");a.className="ml-ex-ui-dock-main",t.forEach(o=>a.appendChild(o)),this.host.appendChild(a),this.dockMainWrapper=a}releaseDockMainWrapper(){var e;if(!((e=this.dockMainWrapper)!=null&&e.isConnected)){this.dockMainWrapper=void 0;return}for(;this.dockMainWrapper.firstChild;)this.host.insertBefore(this.dockMainWrapper.firstChild,this.dockMainWrapper);this.dockMainWrapper.remove(),this.dockMainWrapper=void 0}clearHostLayoutClasses(){this.host.classList.remove("ml-ex-ui-host-dock","ml-ex-ui-host-dock-top","ml-ex-ui-host-dock-bottom","ml-ex-ui-host-dock-left","ml-ex-ui-host-dock-right","ml-ex-ui-host-dock-sheet")}mountToHost(){if(this.ensureDockMainWrapper(),this.root.isConnected&&this.root.remove(),this.side==="left"||this.side==="top"){this.host.insertBefore(this.root,this.host.firstChild);return}this.host.appendChild(this.root)}applyLayoutState(){const e=this.usesPhoneSheet();this.root.dataset.side=this.side,this.root.dataset.open=String(this.isPanelOpen),this.root.dataset.phoneSheet=String(e),this.host.classList.remove("ml-ex-ui-host-dock-top","ml-ex-ui-host-dock-bottom","ml-ex-ui-host-dock-left","ml-ex-ui-host-dock-right","ml-ex-ui-host-dock-sheet"),this.isPanelOpen&&this.host.classList.add(e?"ml-ex-ui-host-dock-sheet":`ml-ex-ui-host-dock-${this.side}`),e?this.syncPhoneSheetInset():this.root.style.removeProperty("--ml-ex-ui-phone-sheet-inset"),this.root.style.setProperty("--ml-ex-ui-dock-size",`${this.size}px`),this.scheduleUpdateTabOverflow()}setSize(e){const t=this.getMaxSize();this.size=Math.max(ne,Math.min(t,e)),this.root.style.setProperty("--ml-ex-ui-dock-size",`${this.size}px`),this.scheduleUpdateTabOverflow()}getMaxSize(){if(this.usesPhoneSheet()||this.side==="bottom"||this.side==="top"){const e=this.usesPhoneSheet()?this.host.clientHeight-this.getPhoneChromeInset():this.host.clientHeight;return Math.max(ne,e*Ve)}return Math.max(ne,this.host.clientWidth*Ve)}usesPhoneSheet(){return kt()}usesVerticalResize(){return this.usesPhoneSheet()||this.side==="bottom"||this.side==="top"}bindMobileMediaQuery(){typeof window.matchMedia=="function"&&(this.mobileMediaQuery=window.matchMedia(yt),this.mobileMediaQuery.addEventListener("change",this.handleMobileMediaChange))}unbindMobileMediaQuery(){var e;(e=this.mobileMediaQuery)==null||e.removeEventListener("change",this.handleMobileMediaChange),this.mobileMediaQuery=void 0}syncPhoneSheetInset(){this.root.style.setProperty("--ml-ex-ui-phone-sheet-inset",`${this.getPhoneChromeInset()}px`)}getPhoneChromeInset(){let e=0;const t=this.host.querySelector(".ml-ex-ui-toolbar");return t instanceof HTMLElement&&this.isElementVisible(t)&&(e+=t.offsetHeight),this.host.querySelectorAll(".ml-ex-ui-subtoolbar").forEach(a=>{a instanceof HTMLElement&&this.isElementVisible(a)&&(e+=a.offsetHeight)}),e}isElementVisible(e){return e.hidden?!1:e.offsetParent!==null||e.getClientRects().length>0}toggleSideMenu(){if(this.sideMenuRoot){this.closeSideMenu();return}this.closeOverflowMenu(),this.openSideMenu()}openSideMenu(){this.sideMenuRoot=document.createElement("div"),this.sideMenuRoot.className="ml-ex-ui-dock-side-menu",this.sideMenuRoot.setAttribute("role","menu"),this.renderSideMenuItems();const e=this.sideMenuButton.getBoundingClientRect();this.host.appendChild(this.sideMenuRoot),this.sideMenuRoot.style.top=`${e.bottom+4}px`,this.sideMenuRoot.style.left=`${Math.max(8,e.right-160)}px`,this.syncOutsidePointerListener()}renderSideMenuItems(){this.sideMenuRoot&&(this.sideMenuRoot.replaceChildren(),[{side:"top",labelKey:"dockPanel.dockTop",icon:Je},{side:"bottom",labelKey:"dockPanel.dockBottom",icon:et},{side:"left",labelKey:"dockPanel.dockLeft",icon:tt},{side:"right",labelKey:"dockPanel.dockRight",icon:at}].forEach(e=>{const t=document.createElement("button");t.type="button",t.className="ml-ex-ui-dock-side-menu-item",t.setAttribute("role","menuitem"),e.side===this.side&&t.classList.add("is-selected"),t.appendChild(j(e.icon));const a=document.createElement("span");a.textContent=this.i18n.t(e.labelKey),t.appendChild(a),t.addEventListener("click",o=>{o.stopPropagation(),this.setSide(e.side),this.closeSideMenu()}),this.sideMenuRoot.appendChild(t)}))}closeSideMenu(){var e;(e=this.sideMenuRoot)==null||e.remove(),this.sideMenuRoot=void 0,this.syncOutsidePointerListener()}syncOutsidePointerListener(){document.removeEventListener("pointerdown",this.handleDocumentPointerDown,!0),(this.sideMenuRoot||this.overflowMenuRoot)&&document.addEventListener("pointerdown",this.handleDocumentPointerDown,!0)}scheduleUpdateTabOverflow(){this.tabOverflowFrame===void 0&&(this.tabOverflowFrame=requestAnimationFrame(()=>{this.tabOverflowFrame=void 0,this.updateTabOverflow()}))}updateTabOverflow(){const e=Array.from(this.tabs.values());if(e.length===0){this.overflowButton.hidden=!0,this.overflowTabIds=[];return}this.overflowButton.hidden=!0,e.forEach(s=>{s.tabButton.hidden=!1});const t=this.tabsWrap.clientWidth;if(t<=0)return;if(e.reduce((s,c)=>s+c.tabButton.offsetWidth,0)<=t){this.overflowTabIds=[],this.overflowButton.hidden=!0,this.overflowButton.classList.remove("is-active"),this.overflowMenuRoot&&this.closeOverflowMenu();return}const a=this.activeTabId??e[0].id,o=t-zo,l=new Set(e.map(s=>s.id)),i=new Set,n=()=>e.filter(s=>l.has(s.id)).reduce((s,c)=>s+c.tabButton.offsetWidth,0);for(;l.size>1&&n()>o;){let s;for(let c=e.length-1;c>=0;c-=1){const d=e[c].id;if(!(d===a||!l.has(d))){s=d;break}}if(!s)break;l.delete(s),i.add(s)}if(!l.has(a))for(i.delete(a),l.add(a);l.size>1&&n()>o;){let s;for(let c=e.length-1;c>=0;c-=1){const d=e[c].id;if(!(d===a||!l.has(d))){s=d;break}}if(!s)break;l.delete(s),i.add(s)}e.forEach(s=>{s.tabButton.hidden=i.has(s.id)}),this.overflowTabIds=e.filter(s=>i.has(s.id)).map(s=>s.id),this.overflowButton.hidden=this.overflowTabIds.length===0,this.overflowButton.classList.toggle("is-active",this.overflowTabIds.includes(a)),this.overflowMenuRoot&&this.overflowTabIds.length===0?this.closeOverflowMenu():this.overflowMenuRoot&&this.renderOverflowMenuItems()}getTabLabel(e){return e.label?e.label:e.labelKey?this.i18n.t(e.labelKey):""}toggleOverflowMenu(){if(this.overflowMenuRoot){this.closeOverflowMenu();return}this.closeSideMenu(),this.openOverflowMenu()}openOverflowMenu(){if(this.overflowTabIds.length===0)return;this.overflowMenuRoot=document.createElement("div"),this.overflowMenuRoot.className="ml-ex-ui-dock-tab-overflow-menu",this.overflowMenuRoot.setAttribute("role","menu"),this.renderOverflowMenuItems();const e=this.overflowButton.getBoundingClientRect();this.host.appendChild(this.overflowMenuRoot),this.overflowMenuRoot.style.top=`${e.bottom+4}px`,this.overflowMenuRoot.style.left=`${Math.max(8,e.right-180)}px`,this.syncOutsidePointerListener()}renderOverflowMenuItems(){this.overflowMenuRoot&&(this.overflowMenuRoot.replaceChildren(),this.overflowTabIds.forEach(e=>{const t=this.tabs.get(e);if(!t)return;const a=document.createElement("button");a.type="button",a.className="ml-ex-ui-dock-tab-overflow-menu-item",a.setAttribute("role","menuitem"),e===this.activeTabId&&a.classList.add("is-selected"),a.textContent=this.getTabLabel(t),a.addEventListener("click",o=>{o.stopPropagation(),this.openPanel(e),this.closeOverflowMenu()}),this.overflowMenuRoot.appendChild(a)}))}closeOverflowMenu(){var e;(e=this.overflowMenuRoot)==null||e.remove(),this.overflowMenuRoot=void 0,this.syncOutsidePointerListener()}}class Bo{constructor(e){this.result={hits:[],truncated:!1},this.activeIndex=-1,this.searchState="idle",this.navigationNote="",this.editor=e.editor,this.i18n=e.i18n,R(),this.element=document.createElement("div"),this.element.className="ml-ex-ui-find-palette",this.buildDom(),this.refreshLocale()}refreshLocale(){this.inputEl.placeholder=this.i18n.t("findPalette.placeholder"),this.inputEl.setAttribute("aria-label",this.i18n.t("findPalette.input")),this.findButton.textContent=this.i18n.t("findPalette.find"),this.matchCaseLabelEl.lastChild.textContent=this.i18n.t("findPalette.matchCase"),this.layoutOnlyLabelEl.lastChild.textContent=this.i18n.t("findPalette.currentLayoutOnly"),this.renderResults()}focus(){this.inputEl.focus(),this.inputEl.select()}search(e,t=this.matchCaseEl.checked,a=this.scope){this.inputEl.value=e,this.matchCaseEl.checked=t,this.layoutOnlyEl.checked=a==="layout",this.runSearch()}get hits(){return this.result.hits}get scope(){return this.layoutOnlyEl.checked?"layout":"drawing"}destroy(){this.result={hits:[],truncated:!1}}buildDom(){const e=document.createElement("div");e.className="ml-ex-ui-find-form",this.inputEl=document.createElement("input"),this.inputEl.type="search",this.inputEl.className="ml-ex-ui-find-input",this.inputEl.autocomplete="off",this.inputEl.spellcheck=!1,this.inputEl.addEventListener("keydown",t=>{t.key==="Enter"&&(t.preventDefault(),this.handleEnter(t.shiftKey))}),this.inputEl.addEventListener("keyup",t=>t.stopPropagation()),this.findButton=document.createElement("button"),this.findButton.type="button",this.findButton.className="ml-ex-ui-measure-btn ml-ex-ui-find-btn",this.findButton.addEventListener("click",()=>{this.runSearch(),this.result.hits.length>0&&this.navigateTo(0)}),e.append(this.inputEl,this.findButton),this.matchCaseLabelEl=document.createElement("label"),this.matchCaseLabelEl.className="ml-ex-ui-find-option",this.matchCaseEl=document.createElement("input"),this.matchCaseEl.type="checkbox",this.matchCaseEl.addEventListener("change",()=>{this.searched&&this.runSearch()}),this.matchCaseLabelEl.append(this.matchCaseEl,document.createTextNode("")),this.layoutOnlyLabelEl=document.createElement("label"),this.layoutOnlyLabelEl.className="ml-ex-ui-find-option",this.layoutOnlyEl=document.createElement("input"),this.layoutOnlyEl.type="checkbox",this.layoutOnlyEl.dataset.findScope="layout",this.layoutOnlyEl.addEventListener("change",()=>{this.searched?this.runSearch():this.renderResults()}),this.layoutOnlyLabelEl.append(this.layoutOnlyEl,document.createTextNode("")),this.statusEl=document.createElement("div"),this.statusEl.className="ml-ex-ui-find-status",this.statusEl.setAttribute("role","status"),this.statusEl.setAttribute("aria-live","polite"),this.listEl=document.createElement("ul"),this.listEl.className="ml-ex-ui-find-list",this.listEl.addEventListener("click",t=>{const a=t.target;if(!(a instanceof Element))return;const o=a.closest("li[data-find-index]");!(o instanceof HTMLElement)||!this.listEl.contains(o)||this.navigateTo(Number(o.dataset.findIndex))}),this.element.append(e,this.matchCaseLabelEl,this.layoutOnlyLabelEl,this.statusEl,this.listEl)}handleEnter(e){const t=this.inputEl.value;if(!(this.searched&&this.searched.query===t&&this.searched.matchCase===this.matchCaseEl.checked&&this.searched.scope===this.scope)||this.result.hits.length===0){this.runSearch(),this.result.hits.length>0&&this.navigateTo(0);return}const a=this.result.hits.length,o=this.activeIndex<0?0:(this.activeIndex+(e?a-1:1))%a;this.navigateTo(o)}runSearch(){var e;const t=this.editor.curView,a=(e=this.editor.curDocument)==null?void 0:e.database,o=this.inputEl.value;if(this.activeIndex=-1,this.navigationNote="",!t||!a||!o.trim()){this.result={hits:[],truncated:!1},this.searched=void 0,this.searchState=t&&a?"idle":"no-document",this.renderResults();return}const l=t.activeLayoutBtrId,i=this.matchCaseEl.checked,n=this.scope;this.result=Yt(a,o,{matchCase:i,scope:n,currentLayoutId:l}),this.searched={query:o,matchCase:i,scope:n,layoutId:l},this.searchState="done",this.renderResults()}renderResults(){var e,t;this.listEl.replaceChildren();const a=this.result.hits;if(this.searchState==="no-document"){this.statusEl.textContent=this.i18n.t("findPalette.noDocument");return}if(this.searchState==="idle"){this.statusEl.textContent=this.i18n.t(this.scope==="layout"?"findPalette.hintLayout":"findPalette.hint");return}if(a.length===0){this.statusEl.textContent=this.i18n.t("findPalette.noResults");return}const o=new Set(a.map(s=>s.layoutId)).size,l=this.result.truncated?"findPalette.countTruncated":o>1?"findPalette.countLayouts":"findPalette.count";this.statusEl.textContent=this.i18n.t(l,{count:String(a.length),layouts:String(o)})+(this.navigationNote?` — ${this.navigationNote}`:"");const i=((e=this.searched)==null?void 0:e.query)??"",n=((t=this.searched)==null?void 0:t.matchCase)??!1;a.forEach((s,c)=>{const d=document.createElement("li");d.className="ml-ex-ui-find-row",d.dataset.findIndex=String(c),d.tabIndex=0,d.addEventListener("keydown",P=>{(P.key==="Enter"||P.key===" ")&&(P.preventDefault(),this.navigateTo(c))}),c===this.activeIndex&&d.classList.add("is-selected");const h=document.createElement("div");h.className="ml-ex-ui-find-layout",h.dataset.layoutId=s.layoutId;const b=this.layoutLabel(s.layoutName);h.textContent=b,h.title=b;const m=document.createElement("div");m.className="ml-ex-ui-find-text",m.textContent=Wt(s.text,i,n),m.title=s.text;const k=document.createElement("div");k.className="ml-ex-ui-find-meta",k.textContent=this.describeHit(s),d.append(h,m,k),this.listEl.appendChild(d)})}layoutLabel(e){return e.trim()?e:this.i18n.t("findPalette.unnamedLayout")}describeHit(e){let t=this.i18n.t(`findPalette.kind.${e.kind}`);if(e.kind==="attribute"||e.kind==="block"&&e.tag){const o=[e.blockName,e.tag].filter(Boolean).join(" / ");o&&(t=`${t} ${o}`)}const a=`(${He(e.position.x)}, ${He(e.position.y)})`;return`${t} · ${e.layer} · ${a}`}dockInsets(){var e;const t=(e=this.editor.curView)==null?void 0:e.canvas,a=this.element.closest(".ml-ex-ui-dock-panel");if(!t||!a||a.dataset.open==="false")return;const o=t.getBoundingClientRect(),l=a.getBoundingClientRect(),i=l.right>o.left&&l.left<o.right,n=l.bottom>o.top&&l.top<o.bottom;if(!i||!n||l.width===0||l.height===0)return;switch(a.dataset.side){case"left":return{left:Math.min(o.width,Math.max(0,l.right-o.left))};case"right":return{right:Math.min(o.width,Math.max(0,o.right-l.left))};case"top":return{top:Math.min(o.height,Math.max(0,l.bottom-o.top))};case"bottom":return{bottom:Math.min(o.height,Math.max(0,o.bottom-l.top))}}const s=Math.max(0,Math.min(o.width,l.right-o.left)),c=Math.max(0,Math.min(o.width,o.right-l.left)),d=Math.max(0,Math.min(o.height,l.bottom-o.top)),h=Math.max(0,Math.min(o.height,o.bottom-l.top)),b=Math.max(s,c,d,h);if(!(b<=0))return b===s?{left:s}:b===c?{right:c}:b===d?{top:d}:{bottom:h}}navigateTo(e){var t;const a=this.editor.curView,o=(t=this.editor.curDocument)==null?void 0:t.database,l=this.result.hits[e];if(!(!a||!o||!l||!this.searched)){if(this.searched.scope==="layout"&&a.activeLayoutBtrId!==this.searched.layoutId){this.runSearch();return}this.activeIndex=e,this.navigationNote="",this.listEl.querySelectorAll("li[data-find-index]").forEach(i=>{var n;const s=Number(i.dataset.findIndex)===e;i.classList.toggle("is-selected",s),s&&((n=i.scrollIntoView)==null||n.call(i,{block:"nearest"}))}),Ot(this.editor,l,{insets:this.dockInsets()}).then(i=>{i!=="layout-missing"&&i!=="layout-switch-failed"&&i!=="layout-mismatch"||(this.navigationNote=this.i18n.t("findPalette.layoutUnavailable",{layout:this.layoutLabel(l.layoutName)}),this.renderResults())})}}}function He(r){return String(Math.round(r*100)/100)}class Ro{constructor(e,t,a){this.i18n=e,R(),this.backdrop=document.createElement("div"),this.backdrop.className="ml-ex-ui-color-dialog-backdrop",this.backdrop.addEventListener("mousedown",h=>{h.target===this.backdrop&&this.finish(null)});const o=document.createElement("div");o.className="ml-ex-ui-color-dialog",o.addEventListener("mousedown",h=>h.stopPropagation());const l=document.createElement("div");l.className="ml-ex-ui-color-dialog-header";const i=document.createElement("div");i.className="ml-ex-ui-color-dialog-title",i.textContent=this.i18n.t("colorPicker.title");const n=document.createElement("button");n.type="button",n.className="ml-ex-ui-color-dialog-close",n.setAttribute("aria-label","Close"),n.textContent="×",n.addEventListener("click",()=>this.finish(null)),l.appendChild(i),l.appendChild(n),o.appendChild(l),this.picker=Nt({labels:{index:this.i18n.t("colorPicker.index"),rgb:this.i18n.t("colorPicker.rgb"),input:this.i18n.t("colorPicker.input"),inputPlaceholder:this.i18n.t("colorPicker.inputPlaceholder")},initialIndex:this.toColorIndex(a)}),o.appendChild(this.picker.root);const s=document.createElement("div");s.className="ml-ex-ui-dialog-actions";const c=document.createElement("button");c.type="button",c.className="ml-ex-ui-btn",c.textContent=this.i18n.t("colorPicker.cancel"),c.addEventListener("click",()=>this.finish(null));const d=document.createElement("button");d.type="button",d.className="ml-ex-ui-btn ml-ex-ui-btn-primary",d.textContent=this.i18n.t("colorPicker.ok"),d.addEventListener("click",()=>this.finish(this.toSelectedColor())),s.appendChild(c),s.appendChild(d),o.appendChild(s),this.backdrop.appendChild(o),t.appendChild(this.backdrop)}open(){return new Promise(e=>{this.resolve=e})}finish(e){var t;this.picker.dispose(),this.backdrop.remove(),(t=this.resolve)==null||t.call(this,e),this.resolve=void 0}toColorIndex(e){return e?e.isByLayer?256:e.isByBlock?0:e.isByACI&&e.colorIndex!=null?e.colorIndex:null:null}toSelectedColor(){const e=this.picker.getIndex();if(e==null)return null;if(e===256){const t=new ee;return t.setByLayer(),t}if(e===0){const t=new ee;return t.setByBlock(),t}return new ee(Bt.ByACI,e)}}class Vo{constructor(e){if(this.nameSortOrder="none",this.handleDocumentActivated=()=>{this.bindToActiveDocument(),this.renderRows()},this.handleLayersChanged=()=>{this.renderRows()},this.editor=e.editor,this.i18n=e.i18n,this.host=e.host,this.showHeader=e.showHeader??!1,R(),this.element=document.createElement("div"),this.element.className="ml-ex-ui-layer-list",this.showHeader){const P=document.createElement("div");P.className="ml-ex-ui-layer-manager-header";const I=document.createElement("span");this.titleEl=I,I.textContent=e.i18n.t("layerManager.title"),P.appendChild(I),this.element.appendChild(P)}const t=document.createElement("div");t.className="ml-ex-ui-layer-toolbar",this.searchInput=document.createElement("input"),this.searchInput.type="search",this.searchInput.className="ml-ex-ui-layer-search",this.searchInput.placeholder=e.i18n.t("layerManager.searchPlaceholder"),this.searchInput.setAttribute("aria-label",e.i18n.t("layerManager.searchPlaceholder")),this.searchInput.addEventListener("input",()=>this.renderRows()),t.appendChild(this.searchInput),this.element.appendChild(t);const a=document.createElement("div");a.className="ml-ex-ui-layer-table-wrap";const o=document.createElement("table");o.className="ml-ex-ui-layer-table";const l=document.createElement("thead"),i=document.createElement("tr"),n=document.createElement("th");this.nameHeaderEl=n,n.className="ml-ex-ui-layer-name-header is-sortable",n.setAttribute("role","columnheader"),n.setAttribute("aria-sort","none");const s=document.createElement("button");s.type="button",s.className="ml-ex-ui-layer-name-sort";const c=document.createElement("span");this.nameHeaderLabelEl=c,c.textContent=e.i18n.t("layerManager.name");const d=document.createElement("span");this.nameSortIndicatorEl=d,d.className="ml-ex-ui-layer-sort-indicator",d.setAttribute("aria-hidden","true"),s.appendChild(c),s.appendChild(d),s.addEventListener("click",()=>{this.cycleNameSortOrder()}),n.appendChild(s),this.updateNameSortHeader();const h=document.createElement("th");h.className="center";const b=document.createElement("div");b.className="ml-ex-ui-layer-header-on";const m=document.createElement("span");this.onLabelEl=m,m.textContent=e.i18n.t("layerManager.on"),this.masterCheckbox=document.createElement("input"),this.masterCheckbox.type="checkbox",this.masterCheckbox.addEventListener("change",()=>{this.toggleVisibleLayers(this.masterCheckbox.checked),this.renderRows()}),b.appendChild(m),b.appendChild(this.masterCheckbox),h.appendChild(b);const k=document.createElement("th");k.className="center",this.colorHeaderEl=k,k.textContent=e.i18n.t("layerManager.color"),i.appendChild(n),i.appendChild(h),i.appendChild(k),l.appendChild(i),this.tbody=document.createElement("tbody"),o.appendChild(l),o.appendChild(this.tbody),a.appendChild(o),this.element.appendChild(a),this.editor.events.documentActivated.addEventListener(this.handleDocumentActivated),this.bindToActiveDocument(),this.renderRows()}get activeLayerStore(){var e;return(e=this.editor.curDocument)==null?void 0:e.layerStore}bindToActiveDocument(){this.subscribedLayerStore&&this.subscribedLayerStore.events.changed.removeEventListener(this.handleLayersChanged),this.subscribedLayerStore=this.activeLayerStore,this.subscribedLayerStore&&this.subscribedLayerStore.events.changed.addEventListener(this.handleLayersChanged)}refreshLocale(){this.titleEl&&(this.titleEl.textContent=this.i18n.t("layerManager.title"));const e=this.i18n.t("layerManager.searchPlaceholder");this.searchInput.placeholder=e,this.searchInput.setAttribute("aria-label",e),this.nameHeaderLabelEl.textContent=this.i18n.t("layerManager.name"),this.onLabelEl.textContent=this.i18n.t("layerManager.on"),this.colorHeaderEl.textContent=this.i18n.t("layerManager.color"),this.updateNameSortHeader()}cycleNameSortOrder(){this.nameSortOrder==="none"?this.nameSortOrder="asc":this.nameSortOrder==="asc"?this.nameSortOrder="desc":this.nameSortOrder="none",this.updateNameSortHeader(),this.renderRows()}updateNameSortHeader(){var e;const t=this.nameSortOrder==="asc"?"layerManager.sortByNameDesc":this.nameSortOrder==="desc"?"layerManager.sortByNameNone":"layerManager.sortByNameAsc",a=this.i18n.t(t);this.nameHeaderEl.title=a,(e=this.nameHeaderEl.querySelector("button"))==null||e.setAttribute("aria-label",a),this.nameHeaderEl.setAttribute("aria-sort",this.nameSortOrder==="asc"?"ascending":this.nameSortOrder==="desc"?"descending":"none"),this.nameHeaderEl.classList.toggle("is-sorted-asc",this.nameSortOrder==="asc"),this.nameHeaderEl.classList.toggle("is-sorted-desc",this.nameSortOrder==="desc"),this.nameSortIndicatorEl.textContent=this.nameSortOrder==="asc"?"▲":this.nameSortOrder==="desc"?"▼":""}getFilteredLayers(e){const t=this.searchInput.value.trim().toLowerCase();return t?e.filter(a=>a.name.toLowerCase().includes(t)):e}getSortedLayers(e){if(this.nameSortOrder==="none")return e;const t=this.nameSortOrder==="asc"?1:-1;return[...e].sort((a,o)=>t*a.name.localeCompare(o.name,void 0,{numeric:!0,sensitivity:"base"}))}toggleVisibleLayers(e){const t=this.activeLayerStore;if(t){if(!this.searchInput.value.trim()){e?t.setAllLayersOn():t.setAllLayersOffExceptCurrent();return}for(const a of this.getFilteredLayers(t.getLayers()))a.isOn!==e&&t.setLayerOn(a.name,e)}}destroy(){this.editor.events.documentActivated.removeEventListener(this.handleDocumentActivated),this.subscribedLayerStore&&this.subscribedLayerStore.events.changed.removeEventListener(this.handleLayersChanged)}renderRows(){const e=this.activeLayerStore;if(this.tbody.replaceChildren(),!e){this.masterCheckbox.disabled=!0,this.masterCheckbox.checked=!1,this.masterCheckbox.indeterminate=!1;return}const t=this.getSortedLayers(this.getFilteredLayers(e.getLayers())),a=e.getCurrentLayerName();t.forEach(i=>{this.tbody.appendChild(this.createRow(i,a))});const o=t.length>0&&t.every(i=>i.isOn),l=t.some(i=>i.isOn);this.masterCheckbox.disabled=t.length===0,this.masterCheckbox.checked=o,this.masterCheckbox.indeterminate=l&&!o}createRow(e,t){const a=document.createElement("tr");a.addEventListener("dblclick",()=>{var d;(d=g.instance.curView)!=null&&d.zoomToFitLayer(e.name)&&this.showToast(this.i18n.t("layerManager.zoomToLayer",{layer:e.name}))});const o=document.createElement("td"),l=document.createElement("span");if(l.className="ml-ex-ui-layer-name",l.textContent=e.name,e.name===t){const d=document.createElement("span");d.className="ml-ex-ui-layer-current-marker",d.textContent="*",d.title=this.i18n.t("layerManager.currentLayer"),d.setAttribute("aria-hidden","true"),l.appendChild(d)}o.appendChild(l);const i=document.createElement("td");i.className="center";const n=document.createElement("input");n.type="checkbox",n.checked=e.isOn,n.addEventListener("change",()=>{var d;(d=this.activeLayerStore)==null||d.setLayerOn(e.name,n.checked)}),i.appendChild(n);const s=document.createElement("td");s.className="center";const c=document.createElement("span");return c.className="ml-ex-ui-layer-color",c.style.background=e.cssColor,c.addEventListener("click",async()=>{var d;const h=ee.fromString(e.color),b=await new Ro(this.i18n,this.host,h??void 0).open();b&&((d=this.activeLayerStore)==null||d.setLayerColor(e.name,b))}),s.appendChild(c),a.appendChild(o),a.appendChild(i),a.appendChild(s),a}showToast(e){const t=document.createElement("div");t.className="ml-ex-ui-toast",t.textContent=e,document.body.appendChild(t),window.setTimeout(()=>t.remove(),1500)}}const Ho=["distance","arc","angle","area"];class Uo{constructor(e){this.filterButtons=new Map,this.measurements=[],this.tableContentKey="",this.editor=e.editor,this.i18n=e.i18n,R(),this.element=document.createElement("div"),this.element.className="ml-ex-ui-measure-palette",this.buildDom(),this.refreshLocale(),this.unsubscribeList=Lt(()=>this.syncFromStore()),this.unsubscribeSelection=Mt(()=>this.syncFromStore()),this.syncFromStore()}refreshLocale(){this.filterGroup.setAttribute("aria-label",this.i18n.t("measurePalette.filterGroup"));for(const[e,t]of this.filterButtons){const a=this.i18n.t(`measurePalette.typeValues.${e}`);t.textContent=a,t.title=a,t.setAttribute("aria-label",a)}this.clearButton.textContent=this.i18n.t("measurePalette.clear"),this.typeHeaderEl.textContent=this.i18n.t("measurePalette.type"),this.valueHeaderEl.textContent=this.i18n.t("measurePalette.value"),this.renderTable()}destroy(){var e,t;(e=this.unsubscribeList)==null||e.call(this),this.unsubscribeList=void 0,(t=this.unsubscribeSelection)==null||t.call(this),this.unsubscribeSelection=void 0}buildDom(){const e=document.createElement("div");e.className="ml-ex-ui-measure-toolbar",this.filterGroup=document.createElement("div"),this.filterGroup.className="ml-ex-ui-measure-filter",this.filterGroup.setAttribute("role","group");for(const i of Ho){const n=document.createElement("button");n.type="button",n.className="ml-ex-ui-measure-filter-btn",n.dataset.measureFilter=i,n.setAttribute("aria-pressed","false"),n.addEventListener("click",()=>this.toggleFilter(i)),this.filterButtons.set(i,n),this.filterGroup.appendChild(n)}e.appendChild(this.filterGroup),this.clearButton=document.createElement("button"),this.clearButton.type="button",this.clearButton.className="ml-ex-ui-measure-btn",this.clearButton.addEventListener("click",()=>this.clearAll()),e.appendChild(this.clearButton),this.element.appendChild(e);const t=document.createElement("div");t.className="ml-ex-ui-measure-table-wrap";const a=document.createElement("table");a.className="ml-ex-ui-measure-table";const o=document.createElement("thead"),l=document.createElement("tr");this.typeHeaderEl=document.createElement("th"),this.valueHeaderEl=document.createElement("th"),this.actionsHeaderEl=document.createElement("th"),this.actionsHeaderEl.className="ml-ex-ui-measure-actions-col",l.append(this.typeHeaderEl,this.valueHeaderEl,this.actionsHeaderEl),o.appendChild(l),a.appendChild(o),this.tbody=document.createElement("tbody"),this.tbody.addEventListener("click",i=>{const n=i.target;if(!(n instanceof Element))return;const s=n.closest("button[data-measure-delete]");if(s instanceof HTMLElement&&this.tbody.contains(s)){i.stopPropagation();const d=s.dataset.measureDelete;d&&this.removeOne(d);return}const c=this.rowMeasurementId(i);c&&this.handleRowClick(c)}),a.appendChild(this.tbody),t.appendChild(a),this.element.appendChild(t)}syncFromStore(){const e=this.editor.curView;this.measurements=e?Ct(e):[],this.selectedId=Et(),this.clearButton.disabled=this.measurements.length===0,this.refreshTable()}rowMeasurementId(e){const t=e.target;if(!(t instanceof Element))return;const a=t.closest("tr[data-measure-id]");if(!(!a||!this.tbody.contains(a)))return a instanceof HTMLElement?a.dataset.measureId:void 0}refreshTable(){var e;const t=(e=this.editor.curDocument)==null?void 0:e.database,a=this.measurements.map(o=>`${o.id}	${o.type}	${we(o.id,t)}`).join(`
`);if(a===this.tableContentKey&&this.tbody.querySelector("tr[data-measure-id], .ml-ex-ui-measure-empty-row")){this.syncRowSelection();return}this.tableContentKey=a,this.renderTable()}syncRowSelection(){this.tbody.querySelectorAll("tr[data-measure-id]").forEach(e=>{e.classList.toggle("is-selected",e.dataset.measureId===this.selectedId)})}renderTable(){var e;const t=this.filteredMeasurements(),a=(e=this.editor.curDocument)==null?void 0:e.database;if(this.tbody.replaceChildren(),t.length===0){const l=document.createElement("tr");l.className="ml-ex-ui-measure-empty-row";const i=document.createElement("td");i.colSpan=3,i.textContent=this.i18n.t("measurePalette.empty"),l.appendChild(i),this.tbody.appendChild(l);return}const o=this.i18n.t("measurePalette.delete");for(const l of t){const i=document.createElement("tr");i.className="ml-ex-ui-measure-row",i.dataset.measureId=l.id,l.id===this.selectedId&&i.classList.add("is-selected");const n=document.createElement("td");n.textContent=this.typeLabel(l.type);const s=document.createElement("td"),c=we(l.id,a)||"—";s.textContent=c,s.title=c;const d=document.createElement("td");d.className="ml-ex-ui-measure-actions-col";const h=document.createElement("button");h.type="button",h.className="ml-ex-ui-measure-btn ml-ex-ui-measure-btn-danger ml-ex-ui-measure-row-delete",h.dataset.measureDelete=l.id,h.textContent=o,h.title=o,h.setAttribute("aria-label",o),d.appendChild(h),i.append(n,s,d),this.tbody.appendChild(i)}}filteredMeasurements(){return this.activeFilter?this.measurements.filter(e=>e.type===this.activeFilter):this.measurements}toggleFilter(e){this.activeFilter=this.activeFilter===e?void 0:e;for(const[t,a]of this.filterButtons){const o=this.activeFilter===t;a.classList.toggle("is-active",o),a.setAttribute("aria-pressed",String(o))}this.renderTable()}handleRowClick(e){const t=this.measurements.find(o=>o.id===e),a=this.editor.curView;!t||!a||Tt(a,t)}removeOne(e){const t=this.editor.curView;t&&It(t,e)}clearAll(){const e=this.editor.curView;e&&St(e)}typeLabel(e){const t=`measurePalette.typeValues.${e}`,a=this.i18n.t(t);return a===t?e:a}}class _o{constructor(e){this.markups=[],this.tableContentKey="",this.detailsOpen=!0,this.editor=e.editor,this.i18n=e.i18n,R(),this.element=document.createElement("div"),this.element.className="ml-ex-ui-review-palette",this.buildDom(),this.refreshLocale(),this.unsubscribeStore=le().subscribe(()=>{this.syncFromStore()}),this.syncFromStore()}refreshLocale(){this.searchInput.placeholder=this.i18n.t("reviewPalette.searchPlaceholder"),this.clearButton.textContent=this.i18n.t("reviewPalette.clear"),this.typeHeaderEl.textContent=this.i18n.t("reviewPalette.type"),this.statusHeaderEl.textContent=this.i18n.t("reviewPalette.status"),this.authorHeaderEl.textContent=this.i18n.t("reviewPalette.author"),this.summaryHeaderEl.textContent=this.i18n.t("reviewPalette.summary"),this.detailTitleEl.textContent=this.i18n.t("reviewPalette.details");const e=this.i18n.t("reviewPalette.closeDetails");this.closeDetailsButton.title=e,this.closeDetailsButton.setAttribute("aria-label",e),this.statusFieldLabelEl.textContent=this.i18n.t("reviewPalette.status"),this.authorFieldLabelEl.textContent=this.i18n.t("reviewPalette.author"),this.textFieldLabelEl.textContent=this.i18n.t("reviewPalette.label"),this.commentFieldLabelEl.textContent=this.i18n.t("reviewPalette.comment"),this.zoomButton.textContent=this.i18n.t("reviewPalette.zoomTo"),this.deleteButton.textContent=this.i18n.t("reviewPalette.delete"),this.rebuildStatusOptions(),this.renderTable(),this.updateDetailFields({preserveDrafts:!0})}destroy(){var e;(e=this.unsubscribeStore)==null||e.call(this),this.unsubscribeStore=void 0}buildDom(){const e=document.createElement("div");e.className="ml-ex-ui-review-toolbar",this.searchInput=document.createElement("input"),this.searchInput.type="search",this.searchInput.className="ml-ex-ui-review-search",this.searchInput.addEventListener("input",()=>this.renderTable()),e.appendChild(this.searchInput),this.clearButton=document.createElement("button"),this.clearButton.type="button",this.clearButton.className="ml-ex-ui-review-btn",this.clearButton.addEventListener("click",()=>this.clearAll()),e.appendChild(this.clearButton),this.element.appendChild(e);const t=document.createElement("div");t.className="ml-ex-ui-review-table-wrap";const a=document.createElement("table");a.className="ml-ex-ui-review-table";const o=document.createElement("thead"),l=document.createElement("tr");this.typeHeaderEl=document.createElement("th"),this.statusHeaderEl=document.createElement("th"),this.authorHeaderEl=document.createElement("th"),this.summaryHeaderEl=document.createElement("th"),l.append(this.typeHeaderEl,this.statusHeaderEl,this.authorHeaderEl,this.summaryHeaderEl),o.appendChild(l),a.appendChild(o),this.tbody=document.createElement("tbody"),this.tbody.addEventListener("click",m=>{const k=this.rowMarkupId(m);k&&this.handleRowClick(k)}),this.tbody.addEventListener("dblclick",m=>{const k=this.rowMarkupId(m);if(!k)return;const P=this.markups.find(I=>I.id===k);P&&this.handleRowDblClick(P)}),a.appendChild(this.tbody),t.appendChild(a),this.element.appendChild(t),this.detailEl=document.createElement("div"),this.detailEl.className="ml-ex-ui-review-detail",this.detailEl.hidden=!0;const i=document.createElement("div");i.className="ml-ex-ui-review-detail-header",this.detailTitleEl=document.createElement("div"),this.detailTitleEl.className="ml-ex-ui-review-detail-title",this.closeDetailsButton=document.createElement("button"),this.closeDetailsButton.type="button",this.closeDetailsButton.className="ml-ex-ui-review-detail-close",this.closeDetailsButton.appendChild(j(ot)),this.closeDetailsButton.addEventListener("click",()=>this.closeDetails()),i.append(this.detailTitleEl,this.closeDetailsButton),this.detailEl.appendChild(i);const n=document.createElement("div");n.className="ml-ex-ui-review-detail-form";const s=this.createField();this.statusFieldLabelEl=s.label,this.statusSelect=document.createElement("select"),this.statusSelect.className="ml-ex-ui-review-select",this.statusSelect.addEventListener("change",()=>{const m=this.selectedMarkup();m&&this.updateMeta(m.id,{status:this.statusSelect.value})}),s.body.appendChild(this.statusSelect),n.appendChild(s.root);const c=this.createField();this.authorFieldLabelEl=c.label,this.authorInput=document.createElement("input"),this.authorInput.type="text",this.authorInput.className="ml-ex-ui-review-input",this.authorInput.disabled=!0,c.body.appendChild(this.authorInput),n.appendChild(c.root);const d=this.createField();this.textFieldLabelEl=d.label,this.textInput=document.createElement("input"),this.textInput.type="text",this.textInput.className="ml-ex-ui-review-input",this.textInput.addEventListener("blur",()=>this.commitText()),this.textInput.addEventListener("keydown",m=>{m.key!=="Enter"||m.isComposing||m.keyCode===229||(m.preventDefault(),this.commitText(),this.textInput.blur())}),d.body.appendChild(this.textInput),n.appendChild(d.root);const h=this.createField();this.commentFieldLabelEl=h.label,this.commentInput=document.createElement("textarea"),this.commentInput.className="ml-ex-ui-review-textarea",this.commentInput.rows=2,this.commentInput.addEventListener("blur",()=>this.commitComment()),h.body.appendChild(this.commentInput),n.appendChild(h.root);const b=document.createElement("div");b.className="ml-ex-ui-review-detail-actions",this.zoomButton=document.createElement("button"),this.zoomButton.type="button",this.zoomButton.className="ml-ex-ui-review-btn",this.zoomButton.addEventListener("click",()=>{const m=this.selectedMarkup();m&&this.focusMarkup(m)}),this.deleteButton=document.createElement("button"),this.deleteButton.type="button",this.deleteButton.className="ml-ex-ui-review-btn ml-ex-ui-review-btn-danger",this.deleteButton.addEventListener("click",()=>{const m=this.selectedMarkup();m&&this.removeMarkup(m.id)}),b.append(this.zoomButton,this.deleteButton),n.appendChild(b),this.detailEl.appendChild(n),this.element.appendChild(this.detailEl)}createField(){const e=document.createElement("div");e.className="ml-ex-ui-review-field";const t=document.createElement("label");t.className="ml-ex-ui-review-field-label";const a=document.createElement("div");return a.className="ml-ex-ui-review-field-body",e.append(t,a),{root:e,label:t,body:a}}rebuildStatusOptions(){const e=this.statusSelect.value;this.statusSelect.replaceChildren();for(const t of wt){const a=document.createElement("option");a.value=t,a.textContent=this.statusLabel(t),this.statusSelect.appendChild(a)}e&&(this.statusSelect.value=e)}syncFromStore(){const e=le(),t=this.lastSelectedId;this.markups=e.list(),this.selectedId=e.selectedId,t&&t!==this.selectedId&&this.commitDraftsFor(t),this.selectedId&&this.selectedId!==t&&(this.loadDrafts(),this.detailsOpen=!0),this.selectedId||(this.detailsOpen=!1),this.lastSelectedId=this.selectedId,this.clearButton.disabled=this.markups.length===0,this.refreshTable(),this.updateDetailFields({preserveDrafts:this.selectedId===t})}rowMarkupId(e){const t=e.target;if(!(t instanceof Element))return;const a=t.closest("tr[data-markup-id]");if(!(!a||!this.tbody.contains(a)))return a instanceof HTMLElement?a.dataset.markupId:void 0}refreshTable(){const e=this.markups.map(t=>`${t.id}	${t.type}	${t.status}	${t.author}	${t.text??""}	${t.comment}`).join(`
`);if(e===this.tableContentKey&&this.tbody.querySelector("tr[data-markup-id], .ml-ex-ui-review-empty-row")){this.syncRowSelection();return}this.tableContentKey=e,this.renderTable()}syncRowSelection(){this.tbody.querySelectorAll("tr[data-markup-id]").forEach(e=>{e.classList.toggle("is-selected",e.dataset.markupId===this.selectedId)})}renderTable(){const e=this.filteredMarkups();if(this.tbody.replaceChildren(),e.length===0){const t=document.createElement("tr");t.className="ml-ex-ui-review-empty-row";const a=document.createElement("td");a.colSpan=4,a.textContent=this.i18n.t("reviewPalette.empty"),t.appendChild(a),this.tbody.appendChild(t);return}for(const t of e){const a=document.createElement("tr");a.className="ml-ex-ui-review-row",a.dataset.markupId=t.id,t.id===this.selectedId&&a.classList.add("is-selected");const o=document.createElement("td");o.textContent=this.typeLabel(t.type);const l=document.createElement("td");l.textContent=this.statusLabel(t.status);const i=document.createElement("td");i.textContent=t.author,i.title=t.author;const n=document.createElement("td"),s=t.text||t.comment||"—";n.textContent=s,n.title=s,a.append(o,l,i,n),this.tbody.appendChild(a)}}updateDetailFields(e){const t=this.selectedMarkup(),a=!!(t&&this.detailsOpen);if(this.detailEl.hidden=!a,!(!t||!a)){if(this.statusSelect.value=t.status,this.authorInput.value=t.author,e.preserveDrafts){const o=document.activeElement;o!==this.textInput&&(this.textInput.value=t.text??""),o!==this.commentInput&&(this.commentInput.value=t.comment??"");return}this.loadDrafts()}}loadDrafts(){const e=this.selectedMarkup();this.textInput.value=(e==null?void 0:e.text)??"",this.commentInput.value=(e==null?void 0:e.comment)??"",this.authorInput.value=(e==null?void 0:e.author)??"",e&&(this.statusSelect.value=e.status)}filteredMarkups(){const e=this.searchInput.value.trim().toLowerCase();return e?this.markups.filter(t=>`${t.type} ${t.status} ${t.author} ${t.text??""} ${t.comment}`.toLowerCase().includes(e)):this.markups}selectedMarkup(){return this.markups.find(e=>e.id===this.selectedId)}handleRowClick(e){this.detailsOpen=!0;const t=this.editor.curView;t&&$().select(t,e),this.updateDetailFields({preserveDrafts:!0})}handleRowDblClick(e){this.handleRowClick(e.id),this.focusMarkup(e)}closeDetails(){this.commitText(),this.commitComment(),this.detailsOpen=!1,this.detailEl.hidden=!0}commitText(){const e=this.selectedId;if(!e)return;const t=this.markups.find(l=>l.id===e),a=this.textInput.value,o=(t==null?void 0:t.text)??"";a!==o&&this.updateMeta(e,{text:a})}commitComment(){const e=this.selectedId;if(!e)return;const t=this.markups.find(l=>l.id===e),a=this.commentInput.value,o=(t==null?void 0:t.comment)??"";a!==o&&this.updateMeta(e,{comment:a})}commitDraftsFor(e){const t=this.markups.find(i=>i.id===e);if(!t)return;const a=this.textInput.value,o=this.commentInput.value,l={};a!==(t.text??"")&&(l.text=a),o!==(t.comment??"")&&(l.comment=o),Object.keys(l).length!==0&&this.updateMeta(e,l)}updateMeta(e,t){const a=this.editor.curView;a&&Pt(a,"Edit Markup",()=>{const o=le().updateMeta(e,t);o&&(t.text!==void 0||t.comment!==void 0)&&$().publish(a,o)})}focusMarkup(e){const t=this.editor.curView;t&&$().focus(t,e)}removeMarkup(e){const t=this.editor.curView;t&&$().unpublish(t,e)}clearAll(){const e=this.editor.curView;e&&$().clearVisuals(e,{clearStore:!0})}statusLabel(e){return this.i18n.t(`reviewPalette.statusValues.${e}`)}typeLabel(e){const t=`reviewPalette.typeValues.${e}`,a=this.i18n.t(t);return a===t?e:a}}const z="layers",Z="review",K="measurements",G="find";class Fo{constructor(e={}){this.options=e,this.name=fo,this.version=Ra.version,this.description="Framework-agnostic toolbar, layer manager, and review palette UI",this.layerUiControllerHolder=new Ha,this.baseToolbarItems=[],this.toolbarItemsInput="default",this.toolbarItemsOverridden=!1,this.hasLayerToolbarItem=!1,this.hasMarkupPanelToolbarItem=!1,this.hasMeasurementPanelToolbarItem=!1,this.hasFindToolbarItem=!1,this.dockPanelExplicitlyEnabled=!1,this.toolbarPlacement="right",this.toolbarCollapsible=!1,this.toolbarEdgeOffset=8,this.toolbarSideOffset=0,this.toolbarInCanvasParent=!1,this.toolbarShowLabels=!1,this.toolbarShowChildrenIndicator=!0,this.toolbarShowBorder=!0,this.toolbarShowButtonBorder=!1,this.toolbarShowSeparators=!0,this.toolbarSize="auto",this.toolbarOverflow="menu",this.layoutMode="auto",this.activeLayoutKind="desktop",this.registeredCommands=[],this.handleLocaleChanged=()=>{var t,a,o,l,i,n;this.rebuildToolbarItems(this.activeLayoutKind),(t=this.toolbar)==null||t.setSelectedChild("locale",`locale-${C.currentLocale}`),(a=this.layerListView)==null||a.refreshLocale(),(o=this.reviewPaletteView)==null||o.refreshLocale(),(l=this.measurementPaletteView)==null||l.refreshLocale(),(i=this.findPaletteView)==null||i.refreshLocale(),(n=this.dockPanel)==null||n.refreshLocale(),this.toolbar&&(this.toolbar.updateItems(this.baseToolbarItems),this.toolbar.refreshLocale())},this.handleDocumentActivatedForDock=()=>{var t,a;this.hasLayerToolbarItem&&this.mountLayerDockUi(),this.hasMarkupPanelToolbarItem&&this.mountReviewDockUi(),this.hasMeasurementPanelToolbarItem&&this.mountMeasurementDockUi(),this.hasFindToolbarItem&&this.mountFindDockUi(),this.tryUpgradeDockMountTarget(),(t=this.dockPanel)==null||t.ensureMounted(),this.ensureViewerToolbar(),this.tryUpgradeToolbarMountTarget(),(a=this.toolbar)==null||a.syncInParentLayout()},this.paletteHost={show:(t,a)=>{this.ensureDockReady();const o=this.dockPanel;if(!o)return;const l=`hosted-${t.id}`,i=o.isOpen,n=o.activeTab;if(o.removeTab(l),!o.addTab({id:l,label:t.title,content:t.element}))return;o.open(l);const s=o.addCloseListener(a);return{close:()=>{s(),o.removeTab(l),i?n&&n!==l&&o.open(n):o.close()}}}}}addDockPanelTab(e){return!e.labelKey&&!e.label||(this.ensureDockReady(),!this.dockPanel)||!this.dockPanel.addTab(e)?!1:(this.dockPanel.open(e.id),!0)}isDockPanelOpen(){var e;return((e=this.dockPanel)==null?void 0:e.isOpen)??!1}hasDockPanelTab(e){var t;return((t=this.dockPanel)==null?void 0:t.hasTab(e))??!1}toggleDockPanelTab(e){var t;return!((t=this.dockPanel)!=null&&t.hasTab(e))||(this.ensureDockReady(),!this.dockPanel)?!1:(this.dockPanel.toggle(e),!0)}setDockPanelOpen(e){return e?(this.ensureDockReady(),this.dockPanel?(this.dockPanel.open(),!0):(console.warn("[SimpleUiPlugin] setDockPanelOpen skipped: dock panel is unavailable."),!1)):(this.dockPanel&&this.dockPanel.close(),!0)}getDockPanelSide(){var e;return(e=this.dockPanel)==null?void 0:e.getSide()}getDockPanelSize(){var e;return(e=this.dockPanel)==null?void 0:e.getSize()}setDockPanelSize(e){return this.ensureDockReady(),this.dockPanel?(this.dockPanel.setPanelSize(e),!0):(console.warn("[SimpleUiPlugin] setDockPanelSize skipped: dock panel is unavailable."),!1)}getToolbarItems(){return this.toolbarItemsInput}setToolbarItems(e,t){if(!this.toolbar)return;this.toolbarItemsOverridden=!0,this.toolbarLayoutSwitcher=t,this.toolbarItemsInput=e;const a=this.resolveBaseToolbarItems(e);this.baseToolbarItems=t?De(a,t):a,this.syncLayerToolbarItem(),this.syncReviewToolbarItem(),this.syncMeasurementToolbarItem(),this.syncFindToolbarItem(),this.renderToolbarItems()}getToolbarPlacement(){return this.toolbarPlacement}setToolbarPlacement(e){return this.toolbar?(this.applyToolbarPlacement(e),!0):(console.warn("[SimpleUiPlugin] setToolbarPlacement skipped: toolbar is unavailable."),!1)}isToolbarVisible(){var e;return((e=this.toolbar)==null?void 0:e.isVisible)??!1}setToolbarVisible(e){var t;return this.toolbar?(this.toolbar.setVisible(e),e||(t=this.dockPanel)==null||t.close(),!0):(console.warn("[SimpleUiPlugin] setToolbarVisible skipped: toolbar is unavailable."),!1)}isToolbarCollapsed(){var e;return((e=this.toolbar)==null?void 0:e.isCollapsed)??!1}setToolbarCollapsed(e){return this.toolbar?this.toolbarCollapsible?(this.toolbar.setCollapsed(e),!0):(console.warn("[SimpleUiPlugin] setToolbarCollapsed skipped: toolbar is not collapsible."),!1):(console.warn("[SimpleUiPlugin] setToolbarCollapsed skipped: toolbar is unavailable."),!1)}getToolbarEdgeOffset(){var e;return((e=this.toolbar)==null?void 0:e.getEdgeOffset())??this.toolbarEdgeOffset}getLayout(){return this.activeLayoutKind}setLayout(e){var t;return!this.toolbar&&e!==this.layoutMode?(this.layoutMode=e,!0):this.toolbar?(this.layoutMode=e,(t=this.unsubscribeLayout)==null||t.call(this),this.unsubscribeLayout=void 0,e==="auto"?(this.unsubscribeLayout=ft(a=>{a!==this.activeLayoutKind&&this.applyLayoutKind(a)}),this.applyLayoutKind(xe())):this.applyLayoutKind(e),!0):!1}setToolbarEdgeOffset(e){return this.toolbar?(this.toolbarEdgeOffset=Math.max(0,e),this.toolbar.setEdgeOffset(this.toolbarEdgeOffset),!0):(console.warn("[SimpleUiPlugin] setToolbarEdgeOffset skipped: toolbar is unavailable."),!1)}onLoad(e,t){var a,o,l;So(),this.commandManager=t,te.instance.set("isShowRibbon",!1,{persist:!1});const i=Wa(this.options),n=i.host??((a=g.instance.curView)==null?void 0:a.container)??document.body;this.hostEl=n,this.dockPanelMountTargetOption=(o=this.options.dockPanel)==null?void 0:o.mountTarget,this.toolbarMountTargetOption=(l=this.options.toolbar)==null?void 0:l.mountTarget,this.layoutMode=i.layout,this.dockPanelExplicitlyEnabled=i.dockPanel.enabled===!0,this.dockPanelDefaults={defaultOpen:i.dockPanel.defaultOpen??!1,defaultSide:i.dockPanel.defaultSide??"left",defaultHeight:i.dockPanel.defaultHeight??240,defaultWidth:i.dockPanel.defaultWidth??280},this.themeSync=new Ao(n,()=>{var d;return(d=this.toolbar)==null?void 0:d.refresh()}),this.themeSync.start(),ge.setHost(this.paletteHost),this.i18n=new Oo,C.events.localeChanged.addEventListener(this.handleLocaleChanged),g.instance.events.documentActivated.addEventListener(this.handleDocumentActivatedForDock);const s=this.layoutMode==="auto"?xe():this.layoutMode,c=this.isViewerToolbarEnabled();this.applyLayoutKind(s,{skipToolbarApply:!c}),i.shouldCreateDockPanel&&this.ensureDockPanel(),this.hasLayerToolbarItem&&(this.mountLayerDockUi(),this.ensureLayerCommandRegistered()),this.hasMarkupPanelToolbarItem&&(this.mountReviewDockUi(),this.ensureMarkupPanelCommandRegistered()),this.hasMeasurementPanelToolbarItem&&(this.mountMeasurementDockUi(),this.ensureMeasurementPanelCommandRegistered()),this.hasFindToolbarItem&&(this.mountFindDockUi(),this.ensureFindCommandRegistered()),this.ensureViewerToolbar(n)}isViewerToolbarEnabled(){var e;return((e=this.options.toolbar)==null?void 0:e.enabled)!==!1}ensureViewerToolbar(e){var t;if(!this.isViewerToolbarEnabled())return;if(this.toolbar){if(this.toolbar.isRootConnected())return;(t=this.toolbarDocUnbind)==null||t.call(this),this.toolbarDocUnbind=void 0,this.toolbar.destroy(),this.toolbar=void 0,this.toolbarMountEl=void 0}const a=e??this.hostEl;if(!a||!this.i18n)return;const o=this.getToolbarMountEl()??a;this.toolbarMountEl=o;const l=this.getMergedToolbarOptions(this.activeLayoutKind);try{this.toolbar=new vt({host:o,themeHost:a,placement:this.toolbarPlacement,edgeOffset:this.toolbarEdgeOffset,sideOffset:this.toolbarSideOffset,items:this.baseToolbarItems,i18n:this.i18n,collapsible:this.toolbarCollapsible,defaultCollapsed:l.defaultCollapsed,showLabels:this.toolbarShowLabels,showChildrenIndicator:this.toolbarShowChildrenIndicator,size:this.toolbarSize,overflow:this.toolbarOverflow,showBorder:this.toolbarShowBorder,showButtonBorder:this.toolbarShowButtonBorder,showSeparators:this.toolbarShowSeparators,inCanvasParent:this.toolbarInCanvasParent,subToolbar:this.toolbarSubToolbar,onCollapse:()=>{var i;(i=this.dockPanel)==null||i.close()},onExclusiveOpen:()=>this.dismissDockForExclusiveChrome(),onCommand:i=>{g.instance.sendStringToExecute(i)}}),this.toolbarDocUnbind=xt(this.toolbar)}catch(i){console.error("[SimpleUiPlugin] Failed to create viewer toolbar:",i);return}try{this.setLayout(this.layoutMode)}catch(i){console.warn("[SimpleUiPlugin] setLayout failed during toolbar setup:",i)}}getToolbarMountEl(){if(this.hostEl)return this.toolbarInCanvasParent?ie(this.hostEl,this.toolbarMountTargetOption):bo(this.hostEl,this.toolbarMountTargetOption)}tryUpgradeToolbarMountTarget(){var e;if(this.toolbarMountTargetOption||!this.hostEl||!this.toolbar)return;const t=this.getToolbarMountEl();if(!t||t===this.toolbarMountEl)return;const a=(e=g.instance.curView)==null?void 0:e.container,o=a==null?void 0:a.parentElement;this.toolbarMountEl!==this.hostEl&&this.toolbarMountEl!==a&&this.toolbarMountEl!==o||(this.toolbar.reparentTo(t),this.toolbarMountEl=t,this.toolbar.syncInParentLayout())}getMergedToolbarOptions(e){var t,a;return ja(e,this.options.toolbar,(a=(t=this.options.layouts)==null?void 0:t[e])==null?void 0:a.toolbar)}applyLayoutKind(e,t){this.activeLayoutKind=e;const a=this.getMergedToolbarOptions(e);this.toolbarPlacement=a.placement??"right",this.toolbarCollapsible=a.collapsible??!1,this.toolbarEdgeOffset=a.edgeOffset??8,this.toolbarSideOffset=a.sideOffset??0,this.toolbarShowLabels=a.showLabels??!1,this.toolbarShowChildrenIndicator=a.showChildrenIndicator??!0,this.toolbarShowBorder=a.showBorder??!0,this.toolbarShowButtonBorder=a.showButtonBorder??!1,this.toolbarShowSeparators=a.showSeparators??!0,this.toolbarSize=a.size??"auto",this.toolbarOverflow=a.overflow??"menu",this.toolbarSubToolbar=a.subToolbar;const o=a.inCanvasParent===!0,l=o!==this.toolbarInCanvasParent;if(this.toolbarInCanvasParent=o,this.rebuildToolbarItems(e,a),this.syncLayerToolbarItem(),this.syncReviewToolbarItem(),this.syncMeasurementToolbarItem(),this.syncFindToolbarItem(),!(t!=null&&t.skipToolbarApply||!this.toolbar)){if(this.toolbar.applyViewOptions({placement:this.toolbarPlacement,edgeOffset:this.toolbarEdgeOffset,sideOffset:this.toolbarSideOffset,collapsible:this.toolbarCollapsible,defaultCollapsed:a.defaultCollapsed,showLabels:this.toolbarShowLabels,showChildrenIndicator:this.toolbarShowChildrenIndicator,size:this.toolbarSize,overflow:this.toolbarOverflow,showBorder:this.toolbarShowBorder,showButtonBorder:this.toolbarShowButtonBorder,showSeparators:this.toolbarShowSeparators,subToolbar:this.toolbarSubToolbar,inCanvasParent:this.toolbarInCanvasParent,items:this.baseToolbarItems}),l||!this.toolbar.isRootConnected()){const i=this.getToolbarMountEl();i&&(this.toolbar.reparentTo(i),this.toolbarMountEl=i)}this.toolbar.syncInParentLayout()}}getToolbarContext(){return{getTheme:()=>{var e;return((e=this.themeSync)==null?void 0:e.getTheme())??"dark"},setTheme:e=>{var t;return(t=this.themeSync)==null?void 0:t.setTheme(e)},getLocale:()=>C.currentLocale,setLocale:e=>this.setLocale(e),getPlacement:()=>this.toolbarPlacement,setPlacement:e=>{this.applyToolbarPlacement(e)}}}rebuildToolbarItems(e,t){if(this.toolbarItemsOverridden){const o=this.resolveBaseToolbarItems(this.toolbarItemsInput);this.baseToolbarItems=this.toolbarLayoutSwitcher?De(o,this.toolbarLayoutSwitcher):o;return}const a=t??this.getMergedToolbarOptions(e);this.toolbarItemsInput=a.items??"default",this.baseToolbarItems=ze(a,this.getToolbarContext(),e)}resolveBaseToolbarItems(e){return ze({items:e,appendItems:void 0},this.getToolbarContext(),this.activeLayoutKind)}renderToolbarItems(){var e;(e=this.toolbar)==null||e.updateItems(this.baseToolbarItems)}syncLayerToolbarItem(){const e=this.hasLayerToolbarItem,t=Q(this.baseToolbarItems,"layer");this.hasLayerToolbarItem=t,t&&!e?(this.ensureLayerCommandRegistered(),this.mountLayerDockUi()):!t&&e&&(this.teardownLayerUi(),this.unregisterLayerCommand())}syncReviewToolbarItem(){const e=this.hasMarkupPanelToolbarItem,t=Q(this.baseToolbarItems,"markup-panel");this.hasMarkupPanelToolbarItem=t,t&&!e?(this.ensureMarkupPanelCommandRegistered(),this.mountReviewDockUi()):!t&&e&&(this.teardownReviewUi(),this.unregisterMarkupPanelCommand())}syncMeasurementToolbarItem(){const e=this.hasMeasurementPanelToolbarItem,t=Q(this.baseToolbarItems,"measurement-panel");this.hasMeasurementPanelToolbarItem=t,t&&!e?(this.ensureMeasurementPanelCommandRegistered(),this.mountMeasurementDockUi()):!t&&e&&(this.teardownMeasurementUi(),this.unregisterMeasurementPanelCommand())}syncFindToolbarItem(){const e=this.hasFindToolbarItem,t=Q(this.baseToolbarItems,"find");this.hasFindToolbarItem=t,t&&!e?(this.ensureFindCommandRegistered(),this.mountFindDockUi()):!t&&e&&(this.teardownFindUi(),this.unregisterFindCommand())}unregisterLayerCommand(){if(!this.commandManager)return;const e=O.SYSTEMT_COMMAND_GROUP_NAME,t=this.registeredCommands.findIndex(a=>a.name==="layer");t!==-1&&(this.commandManager.removeCmd(e,"layer"),this.registeredCommands.splice(t,1))}ensureLayerCommandRegistered(){this.commandManager&&(this.registeredCommands.some(e=>e.name==="layer")||this.registerLayerCommand(this.commandManager))}unregisterMarkupPanelCommand(){if(!this.commandManager)return;const e=O.SYSTEMT_COMMAND_GROUP_NAME,t=this.registeredCommands.findIndex(a=>a.name==="markuppanel");t!==-1&&(this.commandManager.removeCmd(e,"markuppanel"),this.registeredCommands.splice(t,1))}ensureMarkupPanelCommandRegistered(){this.commandManager&&(this.registeredCommands.some(e=>e.name==="markuppanel")||this.registerMarkupPanelCommand(this.commandManager))}unregisterMeasurementPanelCommand(){if(!this.commandManager)return;const e=O.SYSTEMT_COMMAND_GROUP_NAME,t=this.registeredCommands.findIndex(a=>a.name==="measurementpanel");t!==-1&&(this.commandManager.removeCmd(e,"measurementpanel"),this.registeredCommands.splice(t,1))}ensureMeasurementPanelCommandRegistered(){this.commandManager&&(this.registeredCommands.some(e=>e.name==="measurementpanel")||this.registerMeasurementPanelCommand(this.commandManager))}unregisterFindCommand(){if(!this.commandManager)return;const e=O.SYSTEMT_COMMAND_GROUP_NAME,t=this.registeredCommands.findIndex(a=>a.name==="find");t!==-1&&(this.commandManager.removeCmd(e,"find"),this.registeredCommands.splice(t,1))}ensureFindCommandRegistered(){if(!this.commandManager||this.registeredCommands.some(t=>t.name==="find"))return;const e=O.SYSTEMT_COMMAND_GROUP_NAME;this.commandManager.addCommand(e,"find","find",new Va({prepare:()=>{this.mountFindDockUi(),this.tryUpgradeDockMountTarget()},toggle:()=>{var t,a;(t=this.dockPanel)==null||t.open(G),(a=this.findPaletteView)==null||a.focus()}})),this.registeredCommands.push({group:e,name:"find"})}registerLayerCommand(e){if(this.registeredCommands.some(a=>a.name==="layer"))return;const t=O.SYSTEMT_COMMAND_GROUP_NAME;e.addCommand(t,"layer","layer",this.createLayerCommand()),this.registeredCommands.push({group:t,name:"layer"})}createLayerCommand(){return new Ua({prepare:()=>this.prepareLayerDockForCommand(),toggle:()=>this.layerUiControllerHolder.toggleFromCommand()})}prepareLayerDockForCommand(){this.mountLayerDockUi(),this.tryUpgradeDockMountTarget()}registerMarkupPanelCommand(e){if(this.registeredCommands.some(a=>a.name==="markuppanel"))return;const t=O.SYSTEMT_COMMAND_GROUP_NAME;e.addCommand(t,"markuppanel","markuppanel",this.createMarkupPanelCommand()),this.registeredCommands.push({group:t,name:"markuppanel"})}createMarkupPanelCommand(){return new _a({prepare:()=>this.prepareReviewDockForCommand(),toggle:()=>{var e;return(e=this.dockPanel)==null?void 0:e.open(Z)}})}prepareReviewDockForCommand(){this.mountReviewDockUi(),this.tryUpgradeDockMountTarget()}registerMeasurementPanelCommand(e){if(this.registeredCommands.some(a=>a.name==="measurementpanel"))return;const t=O.SYSTEMT_COMMAND_GROUP_NAME;e.addCommand(t,"measurementpanel","measurementpanel",this.createMeasurementPanelCommand()),this.registeredCommands.push({group:t,name:"measurementpanel"})}createMeasurementPanelCommand(){return new Fa({prepare:()=>this.prepareMeasurementDockForCommand(),toggle:()=>{var e;return(e=this.dockPanel)==null?void 0:e.open(K)}})}prepareMeasurementDockForCommand(){this.mountMeasurementDockUi(),this.tryUpgradeDockMountTarget()}ensureDockReady(){var e;if(!this.dockPanel){this.prepareDockPanel();return}this.hasLayerToolbarItem&&!this.dockPanel.hasTab(z)&&this.mountLayerDockUi(),this.hasMarkupPanelToolbarItem&&!this.dockPanel.hasTab(Z)&&this.mountReviewDockUi(),this.hasMeasurementPanelToolbarItem&&!this.dockPanel.hasTab(K)&&this.mountMeasurementDockUi(),this.hasFindToolbarItem&&!this.dockPanel.hasTab(G)&&this.mountFindDockUi(),this.tryUpgradeDockMountTarget(),this.dockPanel.ensureMounted(),(e=this.toolbar)==null||e.syncInParentLayout()}prepareDockPanel(){this.hasLayerToolbarItem&&this.mountLayerDockUi(),this.hasMarkupPanelToolbarItem&&this.mountReviewDockUi(),this.hasMeasurementPanelToolbarItem&&this.mountMeasurementDockUi(),this.hasFindToolbarItem&&this.mountFindDockUi(),this.dockPanel||this.ensureDockPanel(),this.tryUpgradeDockMountTarget()}dismissStripsForDockPanel(){var e;(e=this.toolbar)!=null&&e.replaceOnNested&&this.toolbar.dismissOpenChildren()}dismissDockForExclusiveChrome(){var e,t;(e=this.toolbar)!=null&&e.replaceOnNested&&((t=this.dockPanel)==null||t.close())}ensureDockPanel(){const e=this.getDockMountEl();!e||!this.i18n||!this.dockPanelDefaults||this.dockPanel||(this.dockPanel=new No({host:e,i18n:this.i18n,defaultSide:this.dockPanelDefaults.defaultSide,defaultOpen:this.dockPanelDefaults.defaultOpen,defaultHeight:this.dockPanelDefaults.defaultHeight,defaultWidth:this.dockPanelDefaults.defaultWidth,onOpen:()=>this.dismissStripsForDockPanel()}),this.syncToolbarMountAfterDockChange())}getDockMountEl(){if(this.hostEl)return ie(this.hostEl,this.dockPanelMountTargetOption)}tryUpgradeDockMountTarget(){if(this.dockPanelMountTargetOption||!this.hostEl||!this.dockPanel)return;const e=ie(this.hostEl),t=this.dockPanel.getMountHost();t!==e&&(t!==this.hostEl||e===this.hostEl||(this.dockPanel.reparentTo(e),this.refreshLayerDockController(),this.syncToolbarMountAfterDockChange()))}refreshLayerDockController(){var e,t;(e=this.dockPanel)!=null&&e.hasTab(z)&&((t=this.layerDockController)==null||t.destroy(),this.layerDockController=new Ae(this.dockPanel,z),this.layerUiControllerHolder.current=this.layerDockController)}mountLayerDockUi(){if(!(!this.hostEl||!this.i18n||(this.ensureDockPanel(),!this.dockPanel))){if(this.dockPanel.hasTab(z)){this.refreshLayerDockController();return}if(this.layerListView=new Vo({editor:g.instance,i18n:this.i18n,host:this.hostEl,showHeader:!1}),!this.dockPanel.addTab({id:z,labelKey:"dockPanel.tab.layers",content:this.layerListView.element})){this.layerListView.destroy(),this.layerListView=void 0;return}this.layerDockController=new Ae(this.dockPanel,z),this.layerUiControllerHolder.current=this.layerDockController}}teardownLayerUi(){var e,t,a;(e=this.dockPanel)==null||e.removeTab(z),(t=this.layerListView)==null||t.destroy(),this.layerListView=void 0,(a=this.layerDockController)==null||a.destroy(),this.layerDockController=void 0,this.layerUiControllerHolder.current=void 0,this.destroyDockIfUnused()}mountReviewDockUi(){!this.hostEl||!this.i18n||(this.ensureDockPanel(),!this.dockPanel)||this.dockPanel.hasTab(Z)||(this.reviewPaletteView=new _o({editor:g.instance,i18n:this.i18n}),this.dockPanel.addTab({id:Z,labelKey:"dockPanel.tab.review",content:this.reviewPaletteView.element})||(this.reviewPaletteView.destroy(),this.reviewPaletteView=void 0))}teardownReviewUi(){var e,t;(e=this.dockPanel)==null||e.removeTab(Z),(t=this.reviewPaletteView)==null||t.destroy(),this.reviewPaletteView=void 0,this.destroyDockIfUnused()}mountMeasurementDockUi(){!this.hostEl||!this.i18n||(this.ensureDockPanel(),!this.dockPanel)||this.dockPanel.hasTab(K)||(this.measurementPaletteView=new Uo({editor:g.instance,i18n:this.i18n}),this.dockPanel.addTab({id:K,labelKey:"dockPanel.tab.measurements",content:this.measurementPaletteView.element})||(this.measurementPaletteView.destroy(),this.measurementPaletteView=void 0))}teardownMeasurementUi(){var e,t;(e=this.dockPanel)==null||e.removeTab(K),(t=this.measurementPaletteView)==null||t.destroy(),this.measurementPaletteView=void 0,this.destroyDockIfUnused()}mountFindDockUi(){!this.hostEl||!this.i18n||(this.ensureDockPanel(),!this.dockPanel)||this.dockPanel.hasTab(G)||(this.findPaletteView=new Bo({editor:g.instance,i18n:this.i18n}),this.dockPanel.addTab({id:G,labelKey:"dockPanel.tab.find",content:this.findPaletteView.element})||(this.findPaletteView.destroy(),this.findPaletteView=void 0))}teardownFindUi(){var e,t;(e=this.dockPanel)==null||e.removeTab(G),(t=this.findPaletteView)==null||t.destroy(),this.findPaletteView=void 0,this.destroyDockIfUnused()}destroyDockIfUnused(){this.dockPanel&&(this.dockPanel.hasTabs||(this.dockPanel.close(),!this.dockPanelExplicitlyEnabled&&(this.dockPanel.destroy(),this.dockPanel=void 0,this.syncToolbarMountAfterDockChange())))}syncToolbarMountAfterDockChange(){if(!this.toolbar||!this.hostEl)return;const e=this.getToolbarMountEl();e&&((e!==this.toolbarMountEl||!this.toolbar.isRootConnected())&&(this.toolbar.reparentTo(e),this.toolbarMountEl=e),this.toolbar.syncInParentLayout())}applyToolbarPlacement(e){var t;this.toolbarPlacement=e,(t=this.toolbar)==null||t.setPlacement(e)}onUnload(e,t){var a,o,l,i,n;ge.setHost(void 0),(a=this.unsubscribeLayout)==null||a.call(this),this.unsubscribeLayout=void 0,C.events.localeChanged.removeEventListener(this.handleLocaleChanged),g.instance.events.documentActivated.removeEventListener(this.handleDocumentActivatedForDock);for(const s of this.registeredCommands)t.removeCmd(s.group,s.name);this.registeredCommands=[],this.teardownLayerUi(),this.teardownReviewUi(),this.teardownMeasurementUi(),this.teardownFindUi(),(o=this.toolbarDocUnbind)==null||o.call(this),this.toolbarDocUnbind=void 0,(l=this.toolbar)==null||l.destroy(),(i=this.dockPanel)==null||i.destroy(),this.toolbar=void 0,this.toolbarMountEl=void 0,this.toolbarMountTargetOption=void 0,this.dockPanel=void 0,this.hostEl=void 0,this.dockPanelMountTargetOption=void 0,this.baseToolbarItems=[],this.toolbarItemsInput="default",this.toolbarItemsOverridden=!1,this.toolbarLayoutSwitcher=void 0,this.hasLayerToolbarItem=!1,this.hasMarkupPanelToolbarItem=!1,this.hasMeasurementPanelToolbarItem=!1,this.hasFindToolbarItem=!1,this.commandManager=void 0,this.i18n=void 0,(n=this.themeSync)==null||n.stop(),this.themeSync=void 0,te.instance.clearSessionOverride("isShowRibbon"),Do()}setLocale(e){C.setCurrentLocale(e)}}function Zo(r={}){return new Fo(r)}export{jo as AcApLayerStore,Fo as AcApSimpleUiPlugin,Oo as AcUiI18n,vt as AcUiToolbar,fo as SIMPLE_UI_PLUGIN_NAME,ht as acuiCreateDefaultToolbarItems,mo as acuiCreateDefaultToolbarPresetMap,ho as acuiCreateOpenToolbarItem,mt as acuiCreatePhoneToolbarItems,ut as acuiCreateSettingsToolbarItem,Zo as acuiCreateSimpleUiPlugin,ct as acuiCreateZoomToolbarItem,ja as acuiMergeToolbarOptionsForLayout,De as acuiPrependToolbarLayoutSwitcher,So as acuiRegisterSimpleUiI18n,Wo as acuiRegisterSimpleUiPlugin,Qo as acuiResolveToolbarChrome,ze as acuiResolveToolbarItems};
