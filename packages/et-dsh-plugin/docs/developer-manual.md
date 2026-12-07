# ET DSH 插件开发手册（初学者版）

面向第一次接触本插件的开发者。目标是让你在读完本文后能：

1. 说清楚这个插件是什么、分哪几层、数据怎么流动；
2. 对照代码走读完 `index.js`、`client.js`、`viewer/*` 四个核心文件；
3. 会构建、安装、调试、加一条文案、新增一条路由；
4. 遇到常见现象能自己定位（FAQ 部分）。

> 阅读前提：本仓库是 `pnpm + nx` 的 TypeScript monorepo（见根目录 `AGENTS.md`），
> 插件目录是 `packages/et-dsh-plugin`。本文涉及的行号均以当前仓库 `et-dsh` 分支为准。

---

## 1. 这是什么

一个 **DeepSeek Harness（DSH）插件**：在 DSH 对话的 **右侧栏** 内嵌一个开源 CAD
查看器（MLightCAD），让你直接预览会话里上传或引用的 **DWG / DXF** 图纸，并且可以把
画布上选中的 **矩形批注 / 图元 / 点状批注** 作为结构化引用 “加入聊天”，交给模型或下游 Skill 处理。

从 DSH 的角度看，它同时是两类东西（这是理解本仓库的关键）：

| 形态 | 运行位置 | 代码 | 职责 |
|---|---|---|---|
| **Host 插件（bundle）** | DSH 的 Node 进程（服务端） | `index.js`、`cordis.patch.yml` | 监听会话事件落盘附件索引；注册 `/et-dsh/*` HTTP 路由（静态资源、附件字节流、JSON 存取） |
| **Client 插件（UI）** | 浏览器（DSH Web 页面） | `client.js` | 注册右侧栏 Tab；渲染工具栏 + iframe；与 iframe 内查看器通过 `postMessage` 通信；把选区写入聊天草稿 |

中间还有一块 **查看器页面本身**（`viewer/`）：它是一个独立的 Vite 构建产物，用 Vue 3
挂在 `@mlightcad/cad-editor` 的 `MlCadViewer` 组件上，跑在 iframe 里，它不认识 DSH，
只认识一个简单的 `postMessage` 协议——这一层是把“CAD 世界”和“DSH 世界”隔开的边界。

```
┌────────────────────────── DSH Web 页面（浏览器） ──────────────────────────┐
│  client.js：右侧栏 Tab + 工具栏（React）                                    │
│     │ postMessage 协议（cad.* 消息）                                       │
│     ▼                                                                    │
│  <iframe src="/et-dsh/viewer/?session=...">                              │
│     viewer/main.js：Vue + MLightCAD（MlCadViewer）                        │
│     viewer/context.js、pick.js：选区读取、“加入聊天”确认条                  │
└───────────────────────────────────────────────────────────────────────────┘
     ▲ 附件/索引/结果均通过 DSH 内置 web 服务器上的 /et-dsh/* 路由
┌────────────────────────── DSH Host（Node 进程） ──────────────────────────┐
│  index.js：                                                               │
│    · session/event → $DSH_HOME/et-cad/attachments/<session>.json          │
│    · /et-dsh/viewer/*       静态资源（viewer/dist + static/cad-data）      │
│    · /et-dsh/attachment/…   附件字节流（校验会话归属）                      │
│    · /et-dsh/attachments/…  附件引用列表                                   │
│    · /et-dsh/results/…      测试定位结果 JSON（GET/POST）                  │
└───────────────────────────────────────────────────────────────────────────┘
```

关键结论先记住：

- **Host 只做“存索引 + 发字节”，不碰 CAD 逻辑**；CAD 逻辑全在 iframe 里。
- **Client 只做“React 壳 + 消息转发”**，它不解析图纸，只把 `attachmentId` 告诉 iframe。
- **iframe 里的查看器是唯一懂 CAD 的部分**，它通过 `cad-context/v1` JSON 把选区回传给对话。

---

## 2. 前置知识（快速补齐）

### 2.1 DSH / Cordis 插件模型

DSH 底层使用 **Cordis**（Koishi 的插件框架）。插件是一个 ESM 模块，默认导出（或具名导出）一个
`apply(ctx, config)` 函数：

```js
export const inject = ['attachments', 'webServer']   // 声明需要的依赖服务
export function apply(ctx) {                          // ctx 是插件上下文
  ctx.on('event/name', handler)                       // 监听事件
  ctx.effect(() => {                                  // 注册资源并随 ctx 释放
    const dispose = ctx.webServer.register(route)
    return dispose                                     // 返回清理函数
  })
}
```

- `ctx.on`：订阅宿主事件；返回的 `dispose` 会在插件卸载时调用。
- `ctx.effect`：声明式注册，卸载/HMR 时自动执行清理。**这是本插件所有路由和 UI 注册的统一写法**。
- `inject`：依赖注入。`attachments`、`webServer` 是 DSH 宿主能力；`session/event` 是会话事件流。
- 插件装载通过 `cordis.patch.yml`（Loader 补丁）把「插件名」插入宿主配置，见 4.1。

### 2.2 MLightCAD 一句话解释

MLightCAD 是一个**纯浏览器端** DWG/DXF 查看编辑器（本仓库的其余部分）。核心对象：

- `AcApDocManager`：文档管理单例，`openDocument(name, bytes, options)` 打开图纸。
- `AcEdOpenMode`：`Read=0 / Review=4 / Write=8`，大值兼容小值。本插件用 **Review**（可看、可批注，不落盘修改）。
- `AcTrView2d`：当前 2D 视图，`worldToScreen()` 把世界坐标（WCS）转成屏幕像素。
- **DWG 解析**：`@mlightcad/libredwg-converter`（LibreDWG，GPL）在 **Web Worker + WASM** 里解析二进制 DWG（见 `viewer/main.js:37-47`）。

### 2.3 “引用 / 附件 / 工作区文件”三个概念

代码里反复出现三种“图纸来源”，务必分清：

| 来源 | 标识（attachmentId） | 数据怎么拿 |
|---|---|---|
| 会话上传的附件 | 宿主给的 `attachmentId` | 存索引后经 `/et-dsh/attachment/<session>/<id>` 下载，或 `ctx.attachments.readFileStream` |
| 用户在消息里提到的本地路径 | `local:<sha256(path)>` | 直接 `readFile(path)`（`index.js:218, 311`） |
| 草稿/输入框里的文件引用（未上传） | `workspace:<JSON(absolutePath,version)>` | 走 DSH 会话文件读取权限，分块读（`client.js:806-853`） |

---

## 3. 目录结构

```
packages/et-dsh-plugin/
├── package.json            # 包元数据 + dsh.bundle / dsh.client 声明（见 4.1）
├── cordis.patch.yml        # Loader 补丁：把插件实例插入宿主配置
├── icon.svg                # 插件图标（DSH 设置/插件页展示用）
├── index.js                # ★ Host 插件：事件落盘 + 4 条 HTTP 路由
├── client.js               # ★ Client 插件：右侧栏 Tab + iframe + 入聊天
├── locale/{en,zh}.json     # 插件元信息（名称/描述，DSH 插件市场页用）
├── viewer/                 # ★ 独立 CAD 查看器（分开构建，产物进 dist/）
│   ├── index.html          #   查看器页面骨架
│   ├── main.js             #   Vue 挂载 + 消息协议 + 打开队列（核心）
│   ├── context.js          #   纯函数：从选区提取 bbox/图元ID/点（可单测）
│   ├── pick.js             #   画布内“加入聊天”确认条（CadPickConfirmation）
│   ├── locale.js           #   确认条文案（7 种语言，注册进 AcApI18n）
│   ├── viewer.css          #   确认条样式（跟随宿主主题变量）
│   ├── build.mjs           #   Vite 构建脚本（含 worker/wasm 拷贝）
│   └── dist/               #   构建产物（勿手改，build 生成）
├── static/
│   ├── cad-data/           # 本地样例图纸 + DXF 模板（经 /et-dsh/viewer/cad-data/ 服务）
│   └── (其他)              # 旧 ET Engine Web 构建残留，本插件不服务它们（见 FAQ）
├── tests/                  # 测试（node:test 单测 + Playwright 浏览器测试）
│   ├── lifecycle.test.mjs
│   ├── context.test.mjs
│   ├── local-path.test.mjs
│   ├── draft.test.mjs
│   └── preview.browser.mjs
└── docs/README.md          # 用户向使用说明（本文件是开发者向手册）
```

`viewer/dist/` 是构建产物，**永远不要手改**；改了源码要跑 `pnpm --filter @local/et-dsh-plugin build`（见 7.1）。

---

## 4. 代码走读

### 4.1 装配层：package.json + cordis.patch.yml

`package.json`（`packages/et-dsh-plugin/package.json`）三块关键内容：

```jsonc
"dsh": {
  "bundle": { "patch": "./cordis.patch.yml" },        // 声明这是 Host bundle，用补丁装载
  "client": {
    "platform": "web",                                 // 浏览器端加载
    "immediately": true,                               // 跟随主包立即注入（不懒加载）
    "inject": [                                        // 声明依赖的宿主 Client API 包
      "@deepseek-ai/dsh-client-ui-sidebar-right",      //   右侧栏 UI
      "@deepseek-ai/dsh-client-ui-conversation",       //   会话 UI
      "@deepseek-ai/dsh-api-workspace-files"           //   会话工作区文件读取
    ]
  }
}
```

`cordis.patch.yml`（1-5 行）用 Loader 的 `insert` 方言注册一个 Host 插件实例：

```yaml
- insert:
    - id: et-dsh-plugin
      name: '@local/et-dsh-plugin'
```

`package.json` 的 `files`（17-26 行）列出随包分发的文件：`index.js`、`client.js`、
`cordis.patch.yml`、`viewer/dist/**`、`static/cad-data/**`、`locale/*.json`、`docs/*.md`、`icon.svg`。
注意 **`static/` 里除 `cad-data` 之外的东西不进包**，`viewer/` 源码也不进包（只进构建产物）。

### 4.2 Host 侧：index.js（412 行）

整体结构：

```
头部：inject 声明、debugLog、DSH_HOME 解析、MIME 表、工具函数
apply(ctx)：
  1. ctx.on('session/event')   → 附件索引落盘（串行合并）
  2. registerRoute × 4         → /et-dsh/viewer、/attachment、/results、/attachments
```

#### (a) 基础设施

- `export const inject = ['attachments', 'webServer']`（19 行）：声明依赖。`attachments` 提供
  `readFileStream(ref)`（313 行）读取附件字节；`webServer` 提供 `register(route)` 注册路由。
- `debugLog(...)`（22-36 行）：把调试日志追加到 `$DSH_HOME/et-cad/debug.log`。刻意**不打断主流程**
  （`.catch(() => {})`），用于不重启进程排查“事件到底有没有触发”。
- `DSH_HOME`（53 行）：优先取 `process.env.DSH_HOME`，否则 `~/.dsh`。注释解释了为什么不 import
  DSH 私有包 `@deepseek-ai/dsh-home-paths`：插件装进 profile 后运行在 **profile 的 node_modules 上下文**，
  解析不了 asar 里的私有包，所以要自己算。
- `MIME` 表（70-92 行）：`contentTypeFor()` 按扩展名给响应 `Content-Type`（`.dwg`/`.dxf` 也有）。

#### (b) 附件索引：`ctx.on('session/event', ...)`（177-262 行）

这是插件能工作的前提：把“用户发消息里带的附件”转成磁盘上的索引 JSON，供 Client 轮询。

流程（针对每个 `user/message` 事件）：

1. 只看 `event.type === 'user/message'` 且 `message.source.kind === 'user'`（185-187 行）。
2. 遍历内容块（192-224 行），收集两种引用：
   - `type === 'file'` 且文件名匹配 `/\.(dwg|dxf)$/i` 的附件 → `{ attachmentId, name, bytes }`（199-203 行）；
   - 文本块里形如 `@"C:\xxx.dwg"` 的**本地路径引用** → 先剔除 `cad-context/v1` 的 Markdown 引用行
     （205-211 行，防止把模型回显的引用行再登记成新图纸），再用正则
     `/@?"([A-Za-z]:[\\/][^"\r\n]+\.(?:dwg|dxf))"/gi` 抓路径（212-214 行），
     `attachmentId = 'local:' + sha256(path)`（218 行）。
3. **串行合并写盘**（227-261 行）：`attachmentWrites` Map 按 session 保存上一个写 Promise，
   新写入 `.then()` 排在它后面——避免“连续上传时后一次写入抹掉前一次”（228 行注释）。合并逻辑：
   读旧索引 → 按 `attachmentId` 去重 → 追加新引用 → `writeJson`（`$DSH_HOME/et-cad/attachments/<sessionId>.json`）。

#### (c) 路由注册与生命周期：`registerRoute`（165-172 行）

```js
function registerRoute(ctx, route) {
  ctx.effect(
    () => ctx.webServer.register(route),
    `et-dsh-plugin: ${route.path}`
  )
}
```

注释（166-167 行）解释了原因：**Cordis 的 disposer 由 `ctx.effect` 拥有**，`apply()` 的返回值不是
生命周期清理钩子，直接注册会在 HMR（热更新）后留下旧路由。所以一律包 `ctx.effect`。

#### (d) 路由 1：`/et-dsh/viewer/*` 静态资源（269-279 行 → `serveStatic` 122-163 行）

- `VIEWER_PREFIX = '/et-dsh/viewer'`，根路径 308 重定向加尾斜杠（127-132 行）。
- `rel` 解码后做安全校验：**拒绝 `..` 与反斜杠**（140-142 行），防目录穿越。
- `cad-data/` 前缀转发到 `static/cad-data/`，其余落到 `viewer/dist/`（143-146 行）。
- 支持 `HEAD`；`Cache-Control: no-cache`（160 行）让重启后的宿主立刻拿到新版本。

#### (e) 路由 2：`/et-dsh/attachment/<sessionId>/<attachmentId>` 附件字节（282-332 行）

- 只允许 GET/HEAD（287-289 行）。路径段 `['et-dsh','attachment',sid,aid]`（294-302 行）。
- **会话归属校验**（303-307 行）：先在 `attachments/<sessionId>.json` 索引里找 `attachmentId`，
  找不到就 404 —— 防止把 A 会话的附件 ID 用到 B 会话（跨会话引用）。
- 取字节分两种（309-316 行）：`ref.path`（本地路径引用）直接 `readFile`；否则
  `for await (const chunk of ctx.attachments.readFileStream(ref))` 流式读。
- 响应带 `Content-Disposition: inline; filename*=UTF-8''<name>`（324 行），注意格式识别靠原始文件名。

#### (f) 路由 3/4：结果存取与附件列表（335-411 行）

- `/et-dsh/results/<sessionId>`（335-388 行）：GET 返回数组；POST 追加一条，按 `resultId` 去重
  （371-374 行）。校验 `resultId`、`sessionId`（必须等于路径段）、`bboxWcs` 是数组（361-368 行）。
  这个路由被 `packages/et-engine-web/src/bridge/etDshBridge.ts` 的 `et.create-result` 使用
  （存“测试定位结果”），本插件自身侧栏并不调用。
- `/et-dsh/attachments/<sessionId>`（391-411 行）：GET 返回附件引用列表，**Client 每 1.5s 轮询它**。

### 4.3 Client 侧：client.js（936 行）

#### (a) 模块装入与 i18n

- 用 `window.__ModuleLoader__.load({ id, factory })` 注册懒加载工厂（2-4 行）——这是 DSH Client
  插件的标准入口。React 从宿主模块表拿：`const { createElement: h, ... } = require('react')`（5 行）。
- 文案有两种字典，用 **位置数组 + keys** 的方式组织，保证 7 种语言键一致：
  - `statusKeys`（61-72 行）：侧栏状态条文案（title/attachments/empty/loadingViewer/…）。
  - `contextKeys`（165-183 行）：加入聊天相关文案（duplicateName/addToChat/…）。
  - 随后 `Object.fromEntries` 把 `[locale, [values]]` 摊成 `messages[locale][key]`（159-164、319-323 行），
    最后 `ctx.locale.register('etDsh', messages)` 注册、`ctx.locale.bind('etDsh')` 取 `t`（800-804 行）。
- `resourcePath(address, sessionId)`（333-346 行）：解析 `dsh-resource://file/session/<sessionId>/<path>`
  格式的导航地址，返回图纸相对路径（带解 URI 和会话校验）。

#### (b) DrawingPanel 状态机（352-788 行）

这是 Client 的核心组件。先把状态字段梳理一遍：

| 字段 | 含义 |
|---|---|
| `attachments` / `indexedAttachments` | 从 `/et-dsh/attachments/<session>` 拉到的索引（state / ref 两份） |
| `status` | 查看器侧状态：`loadingViewer → (opening/ready) → openFailed/listFailed/duplicateName/waitingForAttachment/viewerFailed` |
| `ready` | iframe 是否发了 `cad.ready` |
| `cadContext` | iframe 最近一次 `cad.context-state`（含 revision/attachmentId/选区和数） |
| `intent` | 当前要打开的图纸标识（地址或 requestId/名字），用于重入判断 |
| `automaticName` | 从聊天卡片点开时的文件名 |
| `ambiguous` | 同名图纸 > 1，需要用户从下拉列表选 |
| `pendingContext` | 正在等待 `cad.context-snapshot` 的请求（带 3s 超时） |

三条打开路径（sourceReady 判定 394-400 行）：

1. **路径路径**（628-668 行）：`path` 存在（来自输入框/聊天卡片的文件引用）。若 `indexedId`
   命中（附件已在会话索引中）→ 用索引里的 `attachmentId` 打开原图（631-635 行）；否则
   `readWorkspaceFile` 按路径读字节（641-665 行），attachmentId 记为 `workspace:...`。
2. **名字路径**（670-685 行）：只有 `name`（用户点了消息里的附件卡片）。按名字匹配索引：
   恰 1 个 → 打开；多个 → `duplicateName` 让用户选；0 个 → `waitingForAttachment`（等索引落盘）。
3. **下拉列表**（700-737 行）：用户手动从 `<select>` 选附件。

`readWorkspaceFile`（806-853 行）值得一提：用 `ctx.remote.workspaceFiles.readBytes(sessionId, path, { range: { offset } })`
**分块**读大文件，并严格校验每一块的 `version`/`offset`/长度否则抛 “Incomplete or changed CAD file”——
彻底避免整文件加载上限和“读到一半文件被改”的错乱。

#### (c) iframe 消息通道（408-428、509-626 行）

`sendFrame(message, transfer)` 两次机会发送：iframe 未就绪时 `postMessage` 会抛异常，于是**挂起进队列**
（426 行），等 `cad.ready` 后再补发（521-527 行）。唯一例外是 `cad.open`：它可能带二进制（`ArrayBuffer`），
未就绪时无法可靠补发，直接放弃（422-424 行）——状态机会转成 `openFailed`。

消息监听（`window.addEventListener('message')`，514-619 行）只认 `event.source === frame.contentWindow`
且同源（515-518 行），消息类型见 4.5。

`cad.context-snapshot / cad.context-stale` 的处理（531-609 行）最复杂，是“防止把过时的选区写进聊天”的
防线：必须同时满足请求 `requestId` 匹配、`attachmentId` 一致、`revision` 与最近 `context-state` 一致、
且当前索引里没有同名歧义（541-550 行），否则 `contextStale`。通过后才按
`kind` 组 `cad-context/v1` payload 并 `inputActions.insertQuote(JSON.stringify(payload), summary)`（604-609 行）。

#### (d) 注册侧栏 Tab（870-932 行）

- `sidebarRightTabs.register({ id: TAB_ID, kind: 'et-cad', priority: 'extension', patterns: ['*.dwg','*.dxf'], canOpen: … })`
  （870-892 行）：让 DWG/DXF 文件引用能唤起这个 Tab。
- 三个 `ctx.slots.inject(...)`（894-914 行）：把 Tab 的 body、title 注册进
  `sidebar.right.pane.tab` 插槽。
- 全局点击监听（916-932 行）：用户点消息附件卡片里的 `span[title]`，若名字是图纸则
  `sidebarRight.openTab(TAB_KIND, { params: { name, requestId } })` 打开侧栏。

### 4.4 查看器：viewer/main.js（258 行）

#### (a) 单例与装配

```js
AcApSettingManager.configure({ storageKey: 'mlightcad.settings.et-dsh' })  // 36 行，隔离 localStorage
AcDbDatabaseConverterManager.instance.register(                           // 37-47 行
  AcDbFileType.DWG,
  new AcDbLibreDwgConverter({ convertByEntityType: false, useWorker: true,
    parserWorkerUrl: new URL('./assets/libredwg-parser-worker.js', location.href).href })
)
```

然后是 Vue 应用（247-256 行）：

```js
createApp({ render: () => h(MlCadViewer, {
  baseUrl: 'https://cdn.jsdelivr.net/gh/mlightcad/cad-data@main/',  // 字体/模板 CDN
  mode,                       // AcEdOpenMode.Review（33 行）
  useMainThreadDraw: false,   // 渲染放 worker
  onCreate                    // 在 CAD 初始化完成后挂消息监听
})})
  .use(ElementPlus)
  .use(i18n)   // @mlightcad/cad-editor/locale（6-7 行）
  .mount('#app')
```

`onCreate`（219-245 行）里做三件事：`window.addEventlistener('message')` 收 `cad.open` /
`cad.context-request`；回复 `cad.ready`（242 行）；`observeContext()` + `createPickConfirmation()`。

#### (b) 打开队列：openPending（171-217 行）

`cad.open` 消息体 = `{ requestId, attachmentId, name, bytes? }`（230-240 行校验字段与文件名后缀）。
打开逻辑：

1. `opening` 防重入（172 行）；同一时刻只处理一个。
2. `while (pending)`（177 行）：按到来的顺序一个一个开（`pending` 被下次请求覆盖，所以只保留最新）。
3. 已在 `documents` Map 里的附件直接 `activateDocument`（182 行）；否则：
   a. 若没带 `bytes`，用 AbortController 从 `/et-dsh/attachment/<session>/<id>` 下载（185-192 行）；
   b. `manager.resolveOpenDocumentDefaults()` + `manager.openDocument(name, bytes, options)`（196-199 行）；
   c. 成功后 `documents.set(attachmentId, curDocument)`、`attachmentIds.set(curDocument, attachmentId）`（200-201 行）。
4. 每条消息统一回 `cad.opened {requestId}`，异常回 `cad.open-failed {requestId}`（203-208 行）。

注释（167-170 行）解释了为什么“切换图纸时取消旧下载，但已经在解析的 CAD 只等它结束”：
同一个 `AcApDocManager` 在解析期间会切换当前视图，不能并发开两个文档。

#### (c) 上下文读取与发布（56-124 行）

`readContext(manager)`（56-75 行）——从“当前文档 + 当前视图 + 选中批注/选集”读取可发送内容：

- 不在模型空间 → 只回 `{ attachmentId, paperSpace: true }`（61-64 行），侧栏显示“请切换到模型空间”。
- 否则取选中批注（`getMarkupStore().selectedId`）、算 `bboxWcs` / `pointWcs`、取 `selectionSet.ids`
  并过滤出模型空间对象 `objectIds`（超过 `MAX_OBJECT_IDS=200` 则 `tooMany`）。

`publishContext()`（77-91 行）把以上包装成 `cad.context-state`（带自增 `revision`）发给父窗。
`observeContext()`（94-124 行）把发布挂到三个信号：`documentActivated`、选中集 changes、
markup store 订阅、布局切换（`layoutSwitched`）；`documentToBeDestroyed` 时清理 `documents`/`attachmentIds`。

#### (d) 快照响应：sendSnapshot（138-165 行）

收到 `cad.context-request { requestId, kind, revision, attachmentId }` 后`**重新读取当前状态**`，
不信任侧栏缓存的选区。判定“可用”：

```js
request.revision === revision &&            // 版本没变
request.attachmentId === attachmentId &&    // 文档没切
!manager.commandManager.activeCommand &&    // 没有命令在跑（防止拾取被命令劫持）
selection                              // kind 对应内容存在（bbox/point/objectIds）
```

通过 → `cad.context-snapshot { requestId, revision, attachmentId, ...selection }`；
否则 → `cad.context-stale { requestId }`。成功且确认条正等该 kind 时 `clearSelection()`（163-164 行）。

### 4.5 上下文协议汇总（Client ↔ Viewer postMessage）

| 方向 | 消息类型 | 关键字段 | 含义 |
|---|---|---|---|
| C→V | `cad.open` | `requestId, attachmentId, name, bytes?` | 打开图纸（bytes 可选：未索引的工作区文件） |
| C→V | `cad.context-request` | `requestId, attachmentId, revision, kind` | 请求当前选区快照（kind: rectangle/entities/point） |
| V→C | `cad.ready` | — | 查看器就绪；触发队列补发 |
| V→C | `cad.opened` / `cad.open-failed` | `requestId` | 打开结果 |
| V→C | `cad.context-state` | `revision, attachmentId, paperSpace, hasBounds, hasPoint, entityCount, tooMany` | 选区/视图变化后的状态广播 |
| V→C | `cad.context-snapshot` | `requestId, revision, attachmentId, bboxWcs?/pointWcs?/objectIds?` | 快照成功 |
| V→C | `cad.context-stale` | `requestId` | 快照过期（版本/文档/命令状态不符） |
| V→C | `cad.pick-confirm` | `kind` | 用户在画布确认条点了“加入聊天” |

### 4.6 viewer/context.js（117 行）——可单测的纯函数

- `MAX_OBJECT_IDS = 200`（3 行）。
- `markupBounds(geometry)`（14-73 行）：把批注几何统一成 `{min,max}` 包围盒——line/arrow 取两端点；
  rect/cloud/highlight 取两角点 + 引线 tip/anchor；circle 取对角点；callout 取 tip/anchor；点状批注无面积。
  注释（7-9 行）说明它只**镜像** `cad-simple-viewer` 里 `markupGeometryBounds` 的“扩点成盒”语义，
  以便 context.js 能在 Node 测试里直接加载（不依赖浏览器/CAD 运行时）。
- `selectedBounds(record, layoutId)`（83-88 行）：仅当批注属于当前布局才返回归一化
  `[minX, minY, maxX, maxY]`（自动修正反向角点顺序，见测试）。
- `selectedObjectIds(ids, blockTable, layoutId)`（99-105 行）：过滤掉 `TEMP_` 前缀的临时图元和
  `ownerId !== layoutId` 的布局外对象。
- `selectedPoint(record, layoutId)`（108-117 行）：点状批注（stamp/text/symbol）取 `position`。

### 4.7 viewer/pick.js（281 行）——画布“加入聊天”确认条

`CadPickConfirmation` 是在 CAD 画布上叠加的一个小型确认浮条，实现“**先选取 → 悬浮确认 → 加入聊天**”闭环：

- 构造（58-105 行）：监听画布 `pointerdown/up` 记录最近指针位置（`trackPointer`，用于浮条定位）；
  创建 `role="dialog"` 的 DOM；对浮条自身的事件 `stopPropagation`（85-94 行），避免浮条点击穿透成画布点选；
  订阅 `commandWillStart`（命令开始→隐藏）与 `commandEnded`（命令结束→rAF 后 `sync`）、`viewChanged`。
- `sync()`（133-163 行）：空闲且可选时刷新文案（数量/超限警告）并 `position()`；`dismissedKey` 记忆
  “本次选区已取消”，选区变化后自动解除。
- `pickState()`（169-207 行）：优先级 **批注 > 图元选集**。批注分 `point`（点状）与 `rectangle`（有面积）；
  图元过滤后超过 200 → `tooMany` 且确认按钮禁用。
- `position()`（254-280 行）：批注有屏幕框时放在框上方居中；纯图元选区退化为画布底部（避免遍历实体几何）。
- `confirm()`（217-231 行）：`cancel()` 先清掉当前提示（记忆 dismissedKey），然后
  `onConfirm(kind)` → `reply({ type: 'cad.pick-confirm', kind })`，宿主再发 `cad.context-request`。

### 4.8 入聊天数据协议：cad-context/v1

侧栏把快照组织成一个 JSON 字符串，通过 `inputActions.insertQuote` 插入草稿。完整例子（摘自测试
`tests/draft.test.mjs:250-261`）：

```json
{
  "type": "cad-context/v1",
  "source": {
    "sessionId": "s",
    "attachmentId": "chosen",
    "name": "same.dxf",
    "format": "dxf",
    "path": "C:\\drawings\\same.dxf"
  },
  "space": "model",
  "bboxWcs": [-20, -10, 50, 40]
}
```

- `space: 'model'` 恒定——只允许模型空间的引用（`index.js:205-211` 会把模型回显的这行 Markdown 剔除）。
- `rectangle` → `bboxWcs [xmin,ymin,xmax,ymax]`；`entities` → `objectIds`（≤200 个字符串）；
- `point`（文字/图章/符号批注）→ `pointWcs [x,y]`。
- workspace 来源不写 `attachmentId` 而写 `path`（`client.js:556-568`：`...(!source.workspace ? { attachmentId } : {})`）。
- 下游 Skill（如 `dxf-subdrawing-splitter`）按 `path` + `bboxWcs` 或 `objectIds` 在**同一份原图**上定位（见 `docs/README.md:36`）。

### 4.9 viewer/build.mjs（94 行）——构建装配

```
1. 用 cad-editor-demo 的 node_modules 解析 @vitejs/plugin-vue、vite-svg-loader（16-22 行）
2. alias：本仓库源码直代 @mlightcad/*（25-39 行）
   · @mlightcad/cad-simple-viewer/file-open-panel → 源码
   · @mlightcad/cad-editor/locale                  → 源码 i18n
   · cad-simple-viewer / cad-svg-converter / three-renderer → 源码入口
3. vite build（41-77 行）
   · base: './'（相对路径，可挂在任意前缀下）
   · external: 把所有可选 @mlightcad/cad-*-plugin 动态导入排除（71-76 行）
   · et-dsh-core-locale 插件：保留 coreLocale 模块的副作用（注册 i18n 词典）
4. 拷 worker/wasm 到 dist/assets（79-94 行）
   · libredwg-parser-worker.js + libredwg-web.wasm（从 @mlightcad/libredwg-converter 的 dist）
   · mtext-renderer-worker.js（从 @mlightcad/mtext-renderer）
```

文件名常量统一在仓库根 `tools/worker-assets.mjs`（改动它是一个文件的事，运行时侧镜像在
`packages/cad-simple-viewer/src/app/AcApWorkerAssets.ts`）。

---

## 5. 消息时序（两段关键流程）

### 5.1 上传附件 → 打开预览

```
用户发送含 dwg/dxf 的消息
 └→ Host session/event (user/message) → 写 attachments/<session>.json [index.js:177]
用户点击消息里的附件卡片
 └→ document click 监听 → sidebarRight.openTab('et-cad', {name}) [client.js:916-932]
 └→ DrawingPanel 挂载，status=loadingViewer
     ├─ 每 1.5s GET /et-dsh/attachments/<session>（轮询直到 index 落盘）[client.js:479-507]
     └─ iframe src=/et-dsh/viewer/?session=<sid> 加载
         ├─ viewer onCreate → reply cad.ready [main.js:242]
         └─ host 收到 cad.ready → 补发队列消息 [client.js:521-527]
 name 匹配唯一附件 → sendFrame cad.open {attachmentId,name} [client.js:670-685]
 viewer openPending：下载字节 → openDocument → cad.opened [main.js:171-217]
 host 收到 cad.opened → setStatus(null)，显示查看器
 viewer observeContext → cad.context-state（当前选区状态） [main.js:94-124]
```

### 5.2 画布选图 → 加入聊天

```
用户在画布拖一个矩形批注（或在图元上单击）
 └→ markup store / selectionSet 变化 → publishContext → cad.context-state(revision=3,…) [main.js:77-91]
pick.js sync()：空闲且可选 → 显示确认条「加入聊天」 [pick.js:133-163]
用户点「加入聊天」
 └→ CadPickConfirmation.confirm → cad.pick-confirm {kind} [pick.js:217-231]
host 收到 cad.pick-confirm → addToChat(kind) → cad.context-request {requestId, revision:3, kind} [client.js:449-469]
viewer sendSnapshot：重新读取当前选区，校验 revision==3 && 文档一致 && 无活动命令
 └→ cad.context-snapshot {requestId, bboxWcs/objectIds/pointWcs} （或 stale） [main.js:138-165]
host 校验 snapshot 的 attachmentId/revision 与当前一致（3s 超时）[client.js:531-609]
 └→ 组 cad-context/v1 JSON → inputActions.insertQuote(text, summary) → 草稿出现可发送引用
 └→ 发送后模型看到 JSON，可在同一原图上按 bbox/objectIds/path 定位
```

---

## 6. 测试

运行方式（仓库根目录）：

```sh
pnpm --filter @local/et-dsh-plugin test          # 全部 node:test 单测
pnpm --filter @local/et-dsh-plugin test:browser  # Playwright 浏览器端到端
```

| 文件 | 级别 | 测什么 |
|---|---|---|
| `tests/context.test.mjs` | 单测（node） | `context.js` 纯函数：点状批注 WCS、矩形容差归一并防 NaN、图元过滤（TEMP_/布局外） |
| `tests/lifecycle.test.mjs` | 单测（node） | `apply()` 正好注册 4 条路由、unmount 后全部清理、可重复注册（防 HMR 残留） |
| `tests/local-path.test.mjs` | 单测（node） | 消息里的 `@"C:\…\x.dwg"` 被登记为 local: 引用，`/et-dsh/attachment` 能按 path 读出字节 |
| `tests/draft.test.mjs` | 单测（node，vm） | 用 `runInNewContext` + 迷你 React（hook 实现）**在 Node 里跑 client.js**：侧栏打开、快照校验（跨源消息被拒/重复消息只入一次）、同名文件、工作区分块读取、旧 revision 不落草稿 |
| `tests/preview.browser.mjs` | 浏览器（Playwright） | 起本地 HTTP 服务 + 真实 `apply()` → 打开 DXF/DWG/未索引工作区图纸、缩放全图、画矩形批注、确认条“Add to chat”/“Cancel”、快照与 stale 语义 |

`draft.test.mjs` 是最值得模仿的：它**不装浏览器**，用最小 React 与 DSH 插槽 mock 把 client.js
的整条“选区→草稿”路径在 Node 里跑通（自己实现了 `useState/useEffect/useRef`，见 48-78 行），
是新逻辑加测试的首选模板。

---

## 7. 常见开发任务

### 7.1 构建与安装到 DSH

```sh
pnpm --filter @local/et-dsh-plugin build       # 生成 viewer/dist（约 40s，产物 8MB+，见 viewer-build.log）
```

产物只含 `viewer/dist` 独立查看器；`index.js` 在安装时由 DSH 直接运行（不用打包，插件本身无构建步骤；
`client.js` 由 DSH Client 的 `__ModuleLoader__` 在浏览器加载）。

安装/更新：在 DSH 里用 `plugin_manager install_bundle` 安装 `packages/et-dsh-plugin` 目录；
本地目录安装后改代码用该插件条目的 `set_plugin` 刷新模块，然后**重载 DSH 界面**。
注意：**替换已安装包需要重启**才能加载新的 JS 模块代次（本插件是“装饰型 UI”时 HMR 可能不生效，以实测为准）。

### 7.2 加一条 UI 文案

1. 在 `client.js` 的 `statusKeys`/`contextCopy` **两处数组**里按位置补（或新建一组）；
2. **7 种语言同时补**：`zh/en/ja/ko/tr/cs/ar`（仓库 AGENTS.md 强制：不得只改英文、不得复制英文、不得用 clone）；
3. 若文案在查看器侧（确认条），去 `viewer/locale.js` 的 `pickMessages` 同样 7 语言补；
4. 跑 `pnpm test`（`localeCompleteness.spec.ts` 会校验所有语言键齐全且不等于英文）。

### 7.3 新增一条 Host 路由

在 `index.js` 的 `apply()` 里加：

```js
registerRoute(ctx, {
  kind: 'prefix',
  path: '/et-dsh/my-thing',
  resource: async request => { /* 解析 pathname → 返回 Response */ }
})
```

然后立刻更新 `tests/lifecycle.test.mjs` 的路由数量断言（现在断言 `routes.size === 4`）。

### 7.4 调试

- 会话事件：看 `$DSH_HOME/et-cad/debug.log`（`debugLog` 落盘，含 session/event 触发记录与捕获到的引用）。
- 附件索引：`$DSH_HOME/et-cad/attachments/<sessionId>.json`。
- iframe 协议：浏览器 DevTools 打开两个窗口的 console，观察 `postMessage` 消息。
- 打开失败：viewer 里 `console.error('[et-dsh]', error)`（`main.js:206`）会打到 iframe console。

---

## 8. 基础解答（FAQ）

**Q1 为什么用 iframe 而不是直接在 React 里渲染查看器？**
MLightCAD 是 Vue 3 + ElementPlus + WebGL canvas 的整套独立应用，直接嵌入 React 侧栏既会与宿主
主题/样式冲突，又会因为大 bundle 拖慢主页面。iframe 隔离了两套运行时、两套 CSS 与各自的加载失败面；
消息通道只暴露一个极小的协议（两个方向共 8 种消息，见 4.5）。

**Q2 为什么打开要两条消息（cad.open → cad.ready/opened），选区要三条（state → request → snapshot）？**
`cad.open`/`opened` 是“开图握手”；`state` 是持续广播（供侧栏显示状态），`request`/`snapshot` 是
“按请求取值”。后者多一跳是因为：**选区是易变状态**——用户可能先看到确认条、命令启动、或切换图纸，
只有收到明确请求时 viewer 才重新读当前文档，并核对 revision/attachmentId/命令状态（4.4(d)），才能保证
写进聊天草稿的内容与侧栏看到的一致，避免“旧选区污染对话”。

**Q3 revision 是什么？**
viewer 每次 `cad.context-state` 自增的版本号（`main.js:77-91`）。host 用它校验快照请求与当前状态同步；
过期请求返回 `cad.context-stale`，不落草稿。

**Q4 为什么有两种 attachmentId（`local:` / `workspace:` 前缀）？**
- `local:`：消息正文里出现的本地路径引用，Host 直接 `readFile` 就能提供字节（不依赖会话附件索引）。
- `workspace:`：草稿/输入框里、尚未发送的文件引用，走 DSH 的会话文件读取权限分块读（`client.js:806-853`）。
它们都不在 `/et-dsh/attachments` 索引里，但都能在 iframe 里打开——前者靠索引带 `path`，后者靠 `bytes` 直传。

**Q5 为什么 200 个图元上限？**
`MAX_OBJECT_IDS = 200`（`context.js:3`）。防止把整个图纸几千个实体塞进一条聊天引用把对话撑爆；
超限时确认条禁用并提示缩小选区（`pick.js:153-158`）。

**Q6 同名图纸怎么办？**
`client.js:391-393` 检测 `ambiguous`（同名 > 1），打开改为 `duplicateName` 状态并让用户从下拉列表按
路径或 attachmentId 后缀选择（`client.js:700-737`）。

**Q7 cad-context/v1 是什么？下游 Skill 怎么消费？**
它是“图纸选区引用”的 JSON 信封（见 4.8）：标注了原图身份（sessionId/attachmentId 或 path）、
空间（model）、数据（bboxWcs / objectIds / pointWcs）。Skill 读取后在**同一份原图**上按坐标框选或按
ID 查找实体，例如 `dxf-subdrawing-splitter` 用 `path` + `--bbox` 切子图（`docs/README.md:36`）。

**Q8 为什么 client.js 不直接 `require('@deepseek-ai/...')`？**
DSH Client 的宿主包（如 `dsh-client-ui-primitives`）是运行时注入的，浏览器端的编译产物里没有真实
node_modules 可解析；`dsh.client.inject` 只影响激活顺序，模块从宿主表拿（React 同理，`require('react')`
来自宿主模块表，不是 npm 安装）。插件应只写自己的控件并复用 `--dsw-alias-*` 主题变量。

**Q9 为什么 Host 侧不 import DSH 私有包？**
`index.js:50-53`：插件装进 profile 后运行在 **profile 的 node_modules 上下文**，DSH 私有包在 asar 里，
解析不到。所以 DSH_HOME 用 `process.env.DSH_HOME || ~/.dsh` 自己算。

**Q10 构建时为什么用 alias 指到工作区源码而不是发布包？**
`build.mjs:25-39`：让查看器基于**当前仓库的源码**构建（含未发布的改动），并确保
vue/vue-i18n/three/data-model 等 dedupe 成单份（60-66 行），避免双实例。同理 `et-dsh-core-locale`
插件（48-56 行）保留核心 i18n 注册的副作用。

**Q11 static/ 里那些 index.html/assets/… 是干什么的？**
是旧 “ET Engine Web”（`packages/et-engine-web`）的 **Vite 构建残留产物**，本插件既不引用也不服务它们
（`serveStatic` 只服务 `viewer/dist` 与 `static/cad-data`；`package.json` files 也只打包 `cad-data`）。
`static/cad-data` 才是真正在用的（样例图纸 + DXF 模板，见 `static/cad-data/README.md`）。

**Q12 DSH_HOME 在哪、里面有什么？**
默认 `~/.dsh`（环境变量 `DSH_HOME` 可覆盖）。本插件用它存：
`et-cad/attachments/<sessionId>.json`（附件索引）、`et-cad/results/<sessionId>.json`（定位结果）、
`et-cad/debug.log`。

**Q13 为什么附件读取要校验会话归属？**
`index.js:303-307`：`/et-dsh/attachment/<sid>/<aid>` 必须先在 `<sid>` 的索引里找到 `aid`，防止跨会话
引用他人附件（信息泄漏）。返回 404 而非 403 是为避免探测。

**Q14 为什么 “GET /et-dsh/viewer” 会 308 跳转？**
`serveStatic`（127-132 行）把无尾斜杠根路径 308 到带斜杠的 `viewer/`，保证相对资源路径（`./assets/...`）
正确解析。

**Q15 打开文件时 “Incomplete or changed CAD file” 是什么？**
`client.js:822-830` 的分块读取机：某一块的 `version`/`offset`/长度与首块不一致（文件在读取中被修改或
被替换）就直接失败，宁可重试也不在草稿里写坏数据。

**Q16 模型回显的 cad-context/v1 会被重复登记吗？**
不会。Host 会把用户消息文本里的 `> {"type":"cad-context/v1",…}` 整行剔除后再匹配本地路径
（`index.js:205-211`），同时按 `attachmentId` 去重（233-240 行）。

**Q17 viewer 的字体/模板从哪来？**
运行时从 `baseUrl`（`https://cdn.jsdelivr.net/gh/mlightcad/cad-data@main/`）加载字体（`main.js:250`）。
离线/受限环境需要自托管该 CDN 的 `fonts/` 目录；浏览器测试里用路由 mock 掉
`fonts.json`（`preview.browser.mjs:95-102`）。

**Q18 为什么路由注册必须包 `ctx.effect`？**
见 `index.js:165-172` 注释：`apply()` 的返回值不是清理钩子，Cordis 的 disposer 由 `ctx.effect` 拥有；
不包的话 HMR 重载会残留旧路由（这正是 `lifecycle.test.mjs` 断言 4 条路由可装可卸的原因）。

**Q19 怎么让一个下游 Skill 拿到可读文件？**
上传附件只带引用；Skill 需要**自行取得可读文件**（`docs/README.md:36`）：草稿引用里有 `path` 的走
DSH 工作区读取，只有 attachmentId 的按会话索引取字节。DWG 可加聊天引用，但 `dxf-subdrawing-splitter`
的调试入口是 DXF。

**Q20 为什么活跃命令运行时确认条会消失？**
`pick.js:96-102`：`commandWillStart → hide()`，`commandEnded → rAF 后 sync()`。避免测量/绘制命令
运行期间浮条抢焦点，也防止把命令产生的中途选区误当成最终选区。

---

## 9. 术语表

| 术语 | 含义 |
|---|---|
| Host / Client | DSH 插件两个运行时：Node 服务端 / 浏览器 Web |
| bundle / patch | 带 `dsh.bundle.patch` 的包；`cordis.patch.yml` 用 Loader 方言插入插件实例 |
| slot | DSH 页面可注入 UI 的插槽（`sidebar.right.pane.tab` 等） |
| ctx.effect / ctx.on | Cordis 生命周期的注册与清理原语 |
| `AcAp` / `AcDb` / `AcEd` / `AcTr` | 核心前缀：App 应用层 / Database 数据模型层 / Editor 命令层 / THREE 渲染层（见仓库 AGENTS.md） |
| 模型空间 / 图纸空间 | Model space（真实坐标绘图区）/ Paper space（出图排版区）；引用只允许模型空间 |
| WCS | 世界坐标系（图纸的绝对坐标），`bboxWcs`/`pointWcs` 都是 WCS 值 |
| BTR / BlockTableRecord | 块表记录：一个布局（layout）对应一条记录；`modelSpaceBtrId` 是模型空间那条 |
| markup | 批注（矩形、云线、文字、图章等），由 `getMarkupStore()` 管理 |
| `ownerId` | 实体所属块表记录 ID，用于过滤“布局外对象” |
| `insertQuote` | DSH 输入框插入引用（草稿）的接口，插件用它放 cad-context/v1 |
| `dsh-resource://file/session/…` | DSH 会话文件引用的地址格式 |

---

## 10. 约定与踩坑清单（来自代码注释与提交历史）

- **注册必须可清理**：路由/UI/事件一律 `ctx.effect`，并保持 `lifecycle.test.mjs` 通过（HMR 安全）。
- **附件索引串行写**：同会话多次上传用 Promise 链合并，防止互相覆盖（`index.js:227-261`）。
- **二进制消息不排队补发**：`cad.open` 带 ArrayBuffer 时未就绪直接放弃，靠状态机转 `openFailed`
  （`client.js:422-424`）。
- **不要在 React 里渲染 CAD**：它属于 iframe 世界；跨两界通信只走协议。
- **主题统一用宿主变量**：`--dsw-alias-*`（client.js 顶部注释解释了为什么不用大面积品牌色——
  宿主右侧栏本身是浅蓝渐变，满宽亮蓝按钮观感突兀）。
- **7 语言同步**：改文案 = 改 7 份；仓库 `localeCompleteness.spec.ts` 会卡不齐/照抄英文。
- **file 引用行要剔除**：解析本地路径前先删 `cad-context/v1` Markdown 引用行，否则模型回显会被误登记。
- **静态文件防穿越**：解码路径后拒绝 `..` 与反斜杠（`index.js:140-142`）。
- 插件版本统一走 `package.json`，随仓库 monorepo 一起发布（本包 `private: true`、版本 1.8.2）。

---

## 附：插件演进简史（git log -- packages/et-dsh-plugin）

- `09dfedc0` feat: 新增 Koishi CAD 查看插件（初始搭建：Host 索引 + 路由 + iframe 查看器）
- `19bbda20` feat: 修改 MLightCAD 字体加载方式（切到 CDN cad-data）
- `d28a3dbe` feat: 支持聊天图纸引用预览和选区分享（path 引用、workdir 读取、cad-context 雏形）
- `4f4f0486` feat: 合并矩形选框和图元选框按钮
- `b8d33fa0` feat: 画布内选取确认条，先选取后确认再加入聊天（pick.js 登场）
- `ce97d936` fix: 布局改用宿主主题变量并加固 iframe 消息通道
- `6b36b707` feat: 点选批注引用加入聊天，确认条随指针定位
