/// <reference path="../../cad-editor/src/svg/svg.d.ts" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<
    Record<string, never>,
    Record<string, never>,
    unknown
  >
  export default component
}

declare module '*.css'

// cad-simple-viewer 源码里引用的 three 示例模块,只做类型占位。
declare module 'three/examples/jsm/libs/stats.module' {
  class Stats {
    dom: HTMLElement
    update(): void
  }
  export default Stats
}
