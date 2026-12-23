# DSH 图纸预览插件开发手册

本文以“在会话里打开一张总平面图，选中一段线，把它加入提问草稿”为主线。读完后，你应该能根据一个现象判断该查 DSH、浏览器侧栏还是 CAD 查看器，也能从一条草稿引用反查到它对应的原图和选区。

本文的源码和测试链接以 CAD 仓库为基准。使用预构建包时，请从[安装与使用说明](./README.md)开始。

## 1. 先跑通一次，再读代码

在仓库根目录使用 Node.js 24 或更高版本，以及仓库指定的 pnpm 10.33.4。这个包复用相邻工作区包的源码，构建需要完整仓库。第一次使用时先安装依赖。

```sh
pnpm install
pnpm --filter @local/et-dsh-plugin test
pnpm --filter @local/et-dsh-plugin typecheck
pnpm --filter @local/et-dsh-plugin test:browser
```

`--filter` 通过包名选择工作区项目。第一组测试可直接运行。浏览器测试会先构建，再通过临时 HTTP 服务加载页面。未配置离线字体时，可将 `ET_DSH_TEST_FONT` 设为本机 TTF 文件的绝对路径，测试资源仅写入 `dist/browser-test`。测试使用 Playwright 的 Chromium，如果使用本机 Chrome 或 Edge，可将环境变量 `ET_DSH_TEST_BROWSER` 设为浏览器可执行文件的完整路径。

首次安装时，在 DSH 中让助手使用 `plugin_manager` 的 `install_bundle` 操作安装 `packages/et-dsh-plugin/dist/package` 的绝对路径。安装过源码根目录的本地插件需更新到这个构建目录。

**已从本地目录安装，修改代码后如何生效？**

1. 如果改了 `viewer/` 下的源码，先在仓库根目录执行 `pnpm --filter @local/et-dsh-plugin build`。
2. 打开 DSH 的 Creator（创作者）模式，在聊天框发送：“请用 plugin_manager 列出当前 profile 的插件条目，找到 @local/et-dsh-plugin 对应的条目 ID。用 set_plugin 先禁用它，成功后再启用它，并告诉我是否已生效。”出现审批提示时确认。开关作用于当前 profile 中的所有会话。
3. `set_plugin` 是 DSH 插件管理工具的操作名。两次调用使用列表返回的同一个条目 ID 作为 `target`，第一次传 `enabled: false`，第二次传 `enabled: true`。这样宿主会卸载并重新加载该条目。如果工具返回尚未生效，按返回的 `nextStep` 操作。
4. 启用成功后，刷新 DSH 网页，再点击会话中的 DWG/DXF 附件，重新打开 CAD 侧栏。这样浏览器也会重新加载侧栏和查看器。

工具参数和权限说明见 [DSH 官方工具目录](https://deepseek-harness.github.io/deepseek-harness/en/reference/tool-catalog)。

**动手观察**。在输入框选择一个 DXF，发送前点击附件，点选一段线，再点「加入聊天」。移除待发送文件，检查引用和手写文字仍在。重新附上该文件并发送，再点击消息中的附件，可以分别验证本地预览和会话索引读取。

### 第一次读工程源码时，从这几个词开始

**DWG 和 DXF** 都能表达图层、线段和文字等绘图数据。DWG 使用二进制格式；DXF 是交换格式，仓库中的最小 DXF 样例可以用文本编辑器阅读。打开 `packages/cad-editor-demo/e2e/fixtures/minimal-line.dxf` 搜索 `LINE`，可以看到一段线的记录。浏览器测试在画布中点选的就是这类数据库对象。位图中的一个像素没有这种对象身份。

**包、入口和构建产物**。仓库包含许多可复用的包，pnpm workspace 让它们在同一份源码树中开发。包的入口是加载该包时最先执行的文件。这里 Host 和 Client 的入口由宿主直接加载。查看器含 Vue 单文件组件、CSS 和多个包的引用，需要 Vite 先解析依赖、编译组件，再输出浏览器能直接加载的 HTML 和 JS。若改完 Vue 代码却仍看到原界面，先核对加载的构建产物。

**事件与请求**。用户点击或会话收到消息时，宿主通知已订阅的函数，这叫事件。反过来，侧栏主动索取图纸列表并等待响应，是请求。两者可以先后独立完成，所以单击卡片与附件进入列表之间可能有短暂间隔。

**Promise、await 与中止**。读取文件和网络数据需要时间。Promise 表示尚待完成的操作，await 让当前异步函数在操作完成后继续，浏览器仍能响应用户点击。AbortController 可以通知支持取消的读取停止。用户快速切图时，取消下载和忽略过期回复分别负责节省资源、维持画面状态，两处都能在代码中找到。

## 2. 三个运行环境，各自能拿到什么

| 环境                      | 入口                                                                   | 持有的数据与能力                                                |
| ------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| DSH Host（Node.js）       | [index.ts](../index.ts)、[host/attachments.ts](../host/attachments.ts) | 能访问磁盘、接收会话事件、调用附件服务，并通过 HTTP 返回资源    |
| DSH Client（侧栏，React） | [client.ts](../client.ts)、[DrawingPanel.ts](../client/DrawingPanel.ts)                                              | 知道当前会话、用户点击的附件或文件地址，以及当前草稿的插入接口  |
| Viewer（iframe 内，Vue）  | [viewer/main.ts](../viewer/main.ts)                                    | 持有 CAD 文档、画布、选择集和批注，能把用户的选择转换为图纸坐标 |

iframe 是嵌在侧栏里的独立网页，有自己的窗口、DOM 和样式。侧栏用 React 渲染图纸列表和 AI 任务面板，子页面用 Vue 挂载 `MlCadViewer`。两端通过 `postMessage` 发送普通数据。两端分别核对消息来源的窗口和 origin（协议、主机、端口），同一 DSH 页面里其他 iframe 的消息也会被过滤。

**插件如何挂到宿主**：[package.json](../package.json) 的 `dsh.bundle.patch` 指向 [cordis.patch.yml](../cordis.patch.yml)，后者声明 Host 插件实例。Cordis 把插件所需的服务放在上下文对象 `ctx` 上，再调用 `apply(ctx)`。例如 `inject` 声明需要 `attachments` 和 `webServer`，代码就可以通过 `ctx.attachments`、`ctx.webServer` 使用对应能力。

浏览器端通过 `window.__ModuleLoader__.load` 注册自己的模块，工厂里的 `require('react')` 使用宿主提供的 React。Tab 注册说明“哪些资源可用这个侧栏打开”，slot（插槽）注册说明“标题和正文画在哪里”。`ctx.effect` 把注册函数返回的清理动作交给宿主。卸载后才能用相同的标识重新注册。React 中的 `useEffect` 则管理组件自己的订阅、定时器和请求，两者的生命周期不同。

## 3. 从一条消息追踪到原图

假设会话 ID 是 `s1`，用户发送名为 `site.dxf` 的附件。DSH 按文件内容生成 `sha256:<64 位十六进制摘要>`。文件名用于展示和识别格式，会话与附件 ID 用于定位已登记的原图。

1. `observeAttachments` 订阅 `session/event`。当事件类型为 `user/message` 且来源是用户时，`drawingRefs` 遍历内容块。文件块提取 `attachmentId`、`name` 和 `bytes`（字节数）。文本块也可登记形如 `@"C:\图纸\site.dxf"` 的路径。
2. Host 将引用合并进 `$DSH_HOME/et-cad/attachments/s1.json`。未设置 `DSH_HOME` 时使用用户主目录下的 `.dsh`。这个 JSON 是索引，只记录查找原图需要的字段。相同 ID 首次出现的位置保留。聊天引用的整行 JSON 在扫描路径前跳过，避免再次登记其中转义过的路径。
3. 一次“读取索引、追加、写回”涉及多次异步操作。如果两条消息同时读到空列表，各自写回就会覆盖对方。同一会话的任务接在同一条 Promise 链后执行；不同会话分别排队。最后完成的任务释放该会话的队列记录。
4. 侧栏挂载后立即读取列表，每次请求结束约 1.5 秒后再读。点击**已发送消息**的附件时按卡片名称匹配索引。零个匹配就等待，有唯一匹配才打开；多个匹配由用户在图纸列表按路径提示或 ID 后缀选择。离开会话时组件中止读取并清理定时器。

| 原图来源                        | 如何识别                                                 | 图纸字节从哪里来                                               | 草稿中如何表示                        |
| ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------- |
| 已发送的上传附件                | 会话索引中的附件 ID                                      | Viewer 请求 Host，Host 读取 DSH 附件流                         | 会话、附件 ID、文件名、格式           |
| 输入框里的待发送上传附件 | 按当前会话的卡片位置和草稿 ID 找到所选 `File` | 本地 Worker 读取字节，由侧栏传给 Viewer | 会话、`sha256:<原始字节摘要>`、文件名、格式 |
| 消息中带引号的 Windows 绝对路径 | 索引中 `local:` 加路径字符串的 SHA-256                   | Host 先在会话索引找到记录，再读取该路径                        | 同上，并附路径                        |
| 草稿里的工作区文件引用          | 解析 `dsh-resource://file/session/…`，核对会话并解码路径 | 已命中索引时沿用索引，否则侧栏通过会话工作区服务读取并发送字节 | 直接读取工作区时携带路径，省略临时 ID |

上传附件的 `sha256:` 标识由**文件字节**计算。同名文件只要内容不同，就能得到不同的标识；同一内容随消息提交后，DSH 可以按相同 ID 读取原图。本地路径条目的 `local:` 标识则按**路径字符串**计算，原地替换文件不会改变这个索引键。工作区直读另用 `workspace:` 加绝对路径和文件版本区分预览文档。

### 用开发者工具验证三个 HTTP 入口

| 请求                             | 预期结果                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /et-dsh/attachments/s1`     | 已登记的图纸列表。仅选择了待发送图纸时可为 `[]` |
| `GET /et-dsh/attachment/s1/<编码后的附件ID>` | 返回原图字节。用 `encodeURIComponent(attachmentId)` 构造 URL；ID 未在该会话登记时返回 404。 |
| `GET /et-dsh/viewer/?session=s1` | 查看器 HTML。其相对资源来自 `viewer/dist/`；`/et-dsh/viewer/cad-data/` 下的请求映射到 `static/cad-data/` |

示例中的 ID 需要换成当前会话的真实值。单数 `attachment` 取一张图，复数 `attachments` 列图。静态资源与单个附件也接受 HEAD，只返回响应头。Viewer 根路径缺少末尾斜杠时返回 308，让浏览器以正确的目录解析 `./assets/…`。HTTP 面板能看到资源和字节请求；iframe 消息可在对应窗口的 message 事件断点查看。

仅有待发送附件时，列表可以为空。已发送图纸仍未进入列表时，可临时给 Host 设置 `ET_DSH_DEBUG=1` 并重启，复现后查看 `$DSH_HOME/et-cad/debug.log` 中的图纸消息及索引写入记录。排查后移除该变量，默认不记录会话事件。自动归档在读取附件前及发布副本前检查发送人的工作区写权限。只读用户可通过会话索引预览附件，不会自动生成工作区副本。

## 4. 字节怎样变成可以切换的 CAD 文档

**工作区读取**。浏览器通过 `readWorkspaceFile` 调用 `ctx.remote.workspaceFiles.readBytes`。大文件可能分多次返回：`offset` 表示这块从文件的第几个字节开始，`version` 标识读取的文件版本，`eof` 表示最后一块。有总长度时预分配 `Uint8Array`，没有时先保存各块，读完再合并。比如已收到 4096 字节，下一块就必须从 4096 开始且版本一致；中途变更、空块无进展或最终长度错误都会使打开失败。

**待发送上传附件**。[client.ts](../client.ts) 在 `conversation.input.left` 插槽内监听当前输入框，按卡片位置和当前草稿的附件顺序定位文件，点击移除或重试按钮仍由宿主处理。[draft-file.js](../viewer/draft-file.ts) 在工作线程里读取原始字节并计算 SHA-256。支持 Web Crypto 时使用浏览器实现，普通 HTTP 环境可使用包内的 `fast-sha256.js`。引用写入内容 ID，浏览器的草稿 ID 只在定位本次添加的文件时使用。

**传递与解析**。待发送上传附件和工作区直读都通过 `postMessage` 将 `ArrayBuffer` 转给 iframe。已发送的索引附件只传 ID 和原文件名，由 iframe 按需读取字节。三种入口均保留原文件名，供查看器按扩展名识别格式。

`AcApDocManager` 管理文档及其当前视图。DWG 使用 LibreDWG 转换器；Worker 是浏览器的后台执行环境，WASM 是解析器可在该环境里执行的二进制模块。查看器以 Review 模式提供浏览、测量、批注等工具。文档保存图元数据，视图控制当前布局、缩放和选择。相同文档可以在用户切换后再次激活。

**连续点击 A、B、C 会怎样**？`openPending` 同时只允许一个打开操作。尚在下载的图可以取消，已经开始的 CAD 解析要等它结束；等待位置只保存最近一次请求，因此 B 可能被 C 替代。Viewer 用 Map 从附件 ID 找已打开文档，用 WeakMap 从当前文档反查附件 ID。关闭文档时移除映射。Client 依据 `requestId` 更新打开状态，较早请求的完成通知不会覆盖新状态。

## 5. 怎样把画布上的选择说清楚

先区分四个概念，再阅读 [viewer/context.ts](../viewer/context.ts)。

- **图元**是 DWG/DXF 数据库里的对象，例如一段线。选择集包含对象 ID，这些 ID 必须结合原图解释。**批注**是审阅时加的标记，例如云线框、图章；查看器通过批注存储读取其几何形状。
- **布局**决定当前显示哪组对象。模型空间承载绘图几何，图纸空间用于出图排版。块表记录（BTR）是数据库中容纳一组对象的记录。这里比较当前布局的 BTR ID 与模型空间 BTR ID，并通过图元的 `ownerId` 验证归属。
- **WCS** 是图纸的世界坐标系。缩放、平移和调整侧栏宽度会改变屏幕像素位置，原图坐标保持稳定。浮条定位用屏幕坐标，引用正文用 WCS。数值沿用原图单位。
- **包围盒**是能包住几何的轴对齐矩形。反向拖拽时，两个角可能是 `(30, -50)` 和 `(-21, 10)`。取各轴最小、最大值后得到 `[-21, -50, 30, 10]`。两个维度都要有正跨度。完全水平的一条批注线没有可发送的面积，但选中原图中的水平线仍可通过图元 ID 引用。

| 选中内容             | 字段        | 计算规则                                                                           |
| -------------------- | ----------- | ---------------------------------------------------------------------------------- |
| 有面积的批注         | `bboxWcs`   | 按角点、端点或圆心与半径计算范围；附随引线的 tip、anchor 也计入相应批注的范围      |
| 文字、图章、符号批注 | `pointWcs`  | 取插入点的两个有限坐标，零和负数均有效                                             |
| 模型空间图元         | `objectIds` | 原始选择超过 200 个时提示缩小范围；限额内再过滤临时 ID、无法解析的 ID 和布局外对象 |

[viewer/pick.ts](../viewer/pick.ts) 管理画布确认条。可用批注优先于图元。活动命令期间隐藏确认条，防止测量或绘制过程中的临时选择进入草稿。点取消时记住当前选区并保留 CAD 选择；改变选择后可再次确认。点确认时先请求快照，Viewer 发出有效快照后才清理相应选择。

## 6. 从“加入聊天”到草稿，逐条读协议

```mermaid
sequenceDiagram
    participant C as DSH 侧栏
    participant V as CAD 查看器
    V->>C: cad.ready
    C->>V: cad.open（ID、名称，可带字节）
    V->>C: cad.opened、cad.open-cancelled 或 cad.open-failed
    V->>C: cad.context-state（选区摘要与 revision）
    V->>C: cad.pick-confirm（用户确认的 kind）
    C->>V: cad.context-request（请求号、原图、版本、kind）
    V->>C: cad.context-snapshot 或 cad.context-stale
    C->>C: 校验有效快照，调用 insertQuote
```

`cad.ready` 表示 CAD 初始化完成，已经安装消息监听器。侧栏等待这个信号再导航。打开结果使用 `requestId` 配对。`cad.context-state` 是持续发布的摘要：告诉侧栏当前原图、布局是否可分享、有无范围或点、选中图元数和超限状态。选择、批注、布局或活动文档变化都会触发相应更新。摘要不携带完整选区。

**为什么请求号和版本号都要有**？想象用户在版本 8 点了确认，然后立刻切到另一张图。即使迟到的回复确实对应刚才的请求，里面的内容也可能已过期。`requestId` 回答“在回复哪一次操作”，`revision` 回答“当时看到的是哪次状态”。Viewer 收到请求后重新读取选择，核对原图、版本、类型以及命令是否空闲。Client 再核对待处理请求、附件身份、最新版本和同名歧义。一次快照最多等待 3 秒。React 的 state 用来刷新屏幕，ref 用来让异步回调取得最新请求和版本。

校验通过后，`insertSnapshotQuote` 组装 JSON 并调用 `inputActions.insertQuote`。以本地路径打开并已在索引登记的区域为例，下面的附件 ID 为示意值。

```json
{
  "type": "cad-context/v1",
  "source": {
    "sessionId": "s1",
    "attachmentId": "local:示意摘要",
    "name": "site.dxf",
    "format": "dxf",
    "path": "C:\\图纸\\site.dxf"
  },
  "space": "model",
  "bboxWcs": [-21, -50, 30, 10]
}
```

引用包括一组几何字段（范围、点或 ID 列表三选一）。JSON 字符串里的双反斜杠解码后是 Windows 路径的单反斜杠。侧栏还传入文件名、路径或标识以及选区摘要，供草稿展示。用户发送消息后，下游才会收到引用。比如要按此范围切 DXF，下游还需要同一份可读原图；上传附件的 ID 需要结合会话解析。可以用文件路径加四个范围数值复核切出的子图。

## 7. 构建、安装与维护入口

[viewer/build.mjs](../viewer/build.mjs) 调用 Vite，从 [viewer/index.html](../viewer/index.html) 打包浏览器页面。读构建脚本时重点看这四处。

1. `alias` 将指定包名映射到本仓库源码，因此修改核心命令、编辑器语言或渲染层后，重新构建即可验证。Vue 与 SVG 加载插件从编辑器 demo 的依赖位置解析。
2. `dedupe` 让 Vue、Three.js 和 CAD 数据模型等依赖解析到同一份实例。核心词库靠导入时执行注册，构建插件标记这个副作用以保留注册代码。
3. `base: './'` 生成相对资源 URL。可选的云盘、导出、OCR 和 Agent 等插件由构建配置排除。字体等 CAD 数据按查看器的 `baseUrl` 从 jsDelivr 加载；Host 另提供包内样例图纸与模板。
4. 构建脚本将解析器 Worker 和 WASM 复制到 `viewer/dist/assets/`，将草稿读取 Worker 和 SHA-256 备用实现复制到 `viewer/dist/`。修改查看器或 Worker 后重新构建。交付三端时执行 `pnpm --filter @local/et-dsh-plugin pack:universal`，它会构建并生成包含上述资源的归档。源码目录和预构建包的安装方法见[插件说明](./README.md)。

| 想修改的行为           | 从哪里开始                                                                    | 如何验证                                                          |
| ---------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 识别新消息中的图纸引用 | `host/attachments.ts` 的 `drawingRefs`                                        | 在本地路径测试中增加真实形状的消息块，查列表与读取结果            |
| 改变选区的几何规则     | `viewer/context.ts`，同时检查 `pickState`、`readContext` 和 Client 的快照校验 | 先用纯函数测试写出预期，再用浏览器实际选择                        |
| 修改侧栏状态或草稿文案 | `client/DrawingPanel.ts` 和 `client/messages.ts` | 在 DSH 中分别切换中文和英文，检查状态与提示 |
| 修改画布确认条         | `viewer/pick.ts`、`viewer/viewer.css`、`viewer/locale.ts`                     | 重建后测试确认、取消、切图和活动命令                              |
| 修改安装信息           | `package.json`、`cordis.patch.yml`、`locale/*.json`                           | 检查分发文件清单，在 DSH 重载后检查插件、Tab 和插槽是否各出现一次 |

## 8. 用测试和可观察的现象排查

| 测试                                                | 使用什么环境                              | 它可以回答什么问题                                       |
| --------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------- |
| [context.test.mjs](../tests/context.test.mjs)       | Node，直接传入记录和模拟块表              | 反向角点、非法坐标和布局过滤是否正确？                   |
| [local-path.test.mjs](../tests/local-path.test.mjs) | 临时 DSH 主目录、真实文件和 Host 路由     | 连续用户消息能否合并？本地引用能否读回原图？             |
| [lifecycle.test.mjs](../tests/lifecycle.test.mjs)   | 模拟 Cordis 注册与卸载                    | 三条预期路由能否完整注销并重新挂载？                     |
| [draft.test.mjs](../tests/draft.test.mjs)           | Node VM，模拟 React hooks 和宿主插槽      | 同名歧义、工作区直读、迟到消息和草稿插入是否按约定处理？ |
| [preview.browser.mjs](../tests/preview.browser.mjs) | 临时 HTTP Host、真实 Chromium 与 CAD 页面 | DXF/DWG、文档切换、真实选区、确认和取消能否串起来？      |

**画布出现但没有图纸**。先检查 `cad.ready`。待发送上传卡片检查 `/et-dsh/viewer/draft-file.js` 加载和本地文件读取；桌面工作区路径引用检查会话权限和分块读取；已发送附件检查索引匹配和单图字节请求。图纸打开成功时 Viewer 发出 `cad.opened`。

**DXF 可以打开，DWG 失败**。在 iframe 的 Network 中检查 `libredwg-parser-worker.js` 与 `libredwg-web.wasm` 的实际 URL、状态码与响应类型。构建或安装遗漏其中一项时，入口 HTML 仍可能正常展示。

**有选区却没有引用**。先确认所在布局是模型空间，CAD 命令已结束，点或包围盒有效，图元数在限额内。若已点确认，沿 `pick-confirm → context-request → context-snapshot` 观察消息。收到 stale 时重新选择；若收到有效快照但输入框未更新，检查宿主是否提供 `insertQuote` 以及返回值。

**练习**：在同一会话发两张同名图，从列表明确选择第二张；手动框选后按取消，检查选中状态是否保留；再加入聊天，核对引用标识属于第二张图。最后切回第一张图查看原图。这一个练习同时验证了文件身份、文档切换、浮条生命周期和草稿边界。

## 9. 改图任务与版本管理

第八节之前的交互把“图纸身份”交给会话附件与工作区路径。从这节开始，插件还维护一条版本化的改图链路：**工作区图纸 → 不可变版本 → 聊天引用（保存版本或会话快照）→ 审核候选 → 编辑会话 → 主动保存**。

### 9.1 存储布局与不变式

宿主按工作区隔离版本数据。下表中的路径相对于 `$DSH_HOME/et-cad/workspaces/<工作区 ID 的 SHA-256>/`，未设置 DSH_HOME 时使用 `~/.dsh`：

| 路径 | 内容 |
| --- | --- |
| `drawings/<drawingId>.json` | 图纸登记与版本历史（一个文件原子读写） |
| `files/<drawingId>/<version>.<ext>` | 已采用版本的不可变内容 |
| `files/<drawingId>/candidate-<id>.<ext>` | 整图候选的不可变内容（不占版本号） |
| `tasks/<taskId>.json` | 聊天改图任务（要求、底稿、带用途引用、轮次候选） |

不变的规则：

- 图纸身份 = 附件 ID 或归一化绝对路径；同名上传（不同附件 ID）是不同图纸。
- 有工作区写权限时，上传附件会自动归档并登记 V1。本地路径图纸首次登记时创建 V1。重复登记保留历史，原路径随后被覆盖也不影响按版本重开。
- 版本号从 1 递增；候选和失败的交付不占用版本号。版本文件写入后一次性登记版本并推进当前指针。
- 旧版交付 API 的采用是条件更新：候选的 `baseVersion` 必须等于图纸当前版本，否则返回 409 `conflict`，调用方可以基于新版本重做；同一候选重复提交返回已经生成的版本（幂等）。
- 任务记录按来源会话可见（`sessionId` 鉴权）；已采用版本与恢复属于工作区层面。采用结构化改动时，宿主会核对操作声明的图元 ID 与保留、锁定 ID。整图 DXF 需要人工审阅，当前没有几何等价性校验。

`host/limits.ts` 将原图及手工存档限制为 128 MiB，将 AI 快照限制为 64 MiB。DXF 先检查首段是否包含 `SECTION` 或 `ENTITIES`，DWG 先检查 `AC1` 魔数。深度校验由查看器重新打开完成。几何计算最多处理 100,000 个模型空间对象。

**编辑与保存**

`ManualEditor.state.editing` 控制读写模式，`draft` 保留同一张图纸的文档和版本基线。「完成编辑」切回 Review，继续保留历史位置与撤销、重做记录。恢复旧版时读取对应版本的字节，按整图替换记录一步修改。保存成功后才重置历史。另存为成功后用写入的 DXF 创建独立文档，在预览模式打开 V1。

切换图纸前调用 `leave()`。有未保存修改时等待保存、放弃或取消。取消和保存失败均回复 `cad.open-cancelled`，客户端保留当前图纸。浏览器支持时，`AcApDraftRecovery` 将草稿 DXF 写入本机 IndexedDB，按会话、图纸和基线版本隔离。恢复前再次核对图纸与版本。保存、放弃或撤销至基线时清理草稿。

### 9.2 HTTP API（`host/api.ts`）

读取请求通过 `?session=<sessionId>` 指定会话，写入请求在 JSON 中提供 `sessionId`。宿主结合已认证的调用方核对会话和工作区权限。

从插件 1.9.6 起，提供 `source` 时只指定一个来源，侧栏使用 `attachmentId` 或 `path`。创建任务返回的 `task.drawing` 只含摘要，历史使用图纸详情接口查询。候选的 `fileRef` 为空，采用和恢复操作的 HTTP 响应省略 `deliveryPath`。请按下表中的 ID 下载文件。图纸和任务接口统一禁止缓存。静态资源的缓存策略独立。

| 路由 | 说明 |
| --- | --- |
| `GET /et-dsh/drawings` | 工作区图纸列表（当前版本与摘要） |
| `GET /et-dsh/drawings/<id>` | 图纸详情 + 版本历史 |
| `GET /et-dsh/drawings/<id>/versions/<n>` | 流式返回不可变版本内容，HEAD 只取元数据 |
| `GET /et-dsh/tasks/<id>/candidates/<candidateId>/file` | 来源会话下载整图候选 |
| `GET /et-dsh/drawings/<id>/compare?from=n&to=m` | 两版对比；有结构化变更才有对象级 diff |
| `POST /et-dsh/drawings/manual-start` | 登记或查询图纸，取得当前版本基线 |
| `POST /et-dsh/drawings/source-state` | 读取图纸身份、最新已保存版本和会话可见的锁状态。未登记时没有版本号。读取本身不创建 V1 |
| `POST /et-dsh/drawings/<id>/manual-save` | 校验基线并保存下一版。携带 `copyName` 时新建独立图纸 |
| `POST /et-dsh/drawings/<id>/restore` | 直接发布历史内容时，`version` 为来源版本，`baseVersion` 为操作时所见的最新版本。后者缺失或类型错误返回 400，过期返回 409。常规查看器先恢复到草稿，明确保存后才升版 |
| `GET/POST /et-dsh/tasks` | 会话任务列表 / 创建任务（未登记图纸自动登记 V1） |
| `GET /et-dsh/tasks/<id>?session=…` | 任务详情（仅来源会话） |
| `GET /et-dsh/tasks/<id>/brief?session=…` | 扩展任务简报（任务与轮次、底稿、要求、带用途引用） |
| `POST /et-dsh/tasks/<id>/refs` | 追加带用途引用（target/reference/preserve） |
| `POST /et-dsh/tasks/<id>/rebase` | 基于新版本重做（更新底稿） |
| `POST /et-dsh/tasks/<id>/rounds/<n>/candidates` | 保存候选：结构化改动 / 整图 DXF（base64）/ 建议 |
| `GET /et-dsh/tasks/<id>/snapshot?session=…` | 仅来源会话可读的未保存 DXF。简报有 `target.snapshotUrl` 时以此为准，版本号仅表示保存基线 |
| `POST /et-dsh/tasks/<id>/review` | 确认时检查候选与保留对象，返回操作组、版本和快照身份。查看器核对当前文档后执行 |
| `POST /et-dsh/tasks/<id>/adopt` | 兼容旧交付客户端。快照任务禁止直接升版 |
| `POST /et-dsh/tasks/<id>/ext/generate` | 仅设置 `ET_DSH_ENABLE_TEST_EXTENSION=1` 时开放测试扩展（`cover-replace` / `light-placement`） |

扩展（Skill/MCP 或测试占位）统一把结果走三条路径：**结构化改动**（在查看器工作副本上预览、逐组取舍、合为一次原生事务）、**整图修订 DXF**（验证可读并绑定底稿，整版采用或重新生成）、**建议或检查意见**（只登记不采用）。`host/test-extension.ts` 是两个示例任务的替身：盖板替换按“目标图元删除 + 参考框插入新盖板”成组执行，布灯按等距网格在区域内新增 LIGHT 圆并跳过保留区域。

### 9.3 Viewer 协议扩展

预览时选中图元会显示确认条，编辑时结束命令后右键单击画布可打开确认条。任务绑定后可选择「修改目标 / 参考 / 保留」。

| 消息 | 方向 | 说明 |
| --- | --- | --- |
| `cad.task-state` | 侧栏 → 查看器 | 绑定任务底稿与目标文档身份；`taskId: null` 解绑 |
| `cad.pick-purpose` | 查看器 → 侧栏 | 用户点用途按钮（kind + purpose） |
| `cad.locate-ref` / `cad.ref-located` | 双侧 | 把引用选区缩放到画布并选中图元 |
| `cad.preview-open` / `cad.preview-ready` | 双侧 | 打开底稿的隔离审阅副本并应用全部改动组 |
| `cad.preview-apply` / `cad.preview-applied` | 双侧 | 发送 `candidateId` 和 `acceptedGroupIds`，用打开时的方案重算工作副本 |
| `cad.replace` | 侧栏 → 查看器 | 核对整图候选，切换 CAD 文档并保留原文档以便撤销 |
| `cad.preview-export` / `cad.preview-adopted` | 双侧 | 复核所选组并写入活动文档，不生成版本 |
| `cad.preview-close` / `cad.preview-closed` | 双侧 | 关闭工作副本 |

结构化改动的执行引擎在 `viewer/changes.ts`，通过 `host/change-schema.ts` 与宿主共用几何校验，可在 Node 中直接单测。浏览器会话由 `viewer/preview.ts` 与 `viewer/main.ts` 管理。导出走 `database.dxfOut`，与脚本运行时 `cad.file.saveDxf` 同一条序列化链路。

### 9.4 三阶段交付与验证

| 阶段 | 交付 | 验证 |
| --- | --- | --- |
| 任务与版本主链路 | 登记 V1、聊天引用、带用途引用、修订文件保存、历史重开 | `tests/vault.test.mjs`（条件采用 / 冲突 / 幂等 / 候选不占版本号 / 恢复 / 对比 / 会话权限）、`tests/task.test.mjs`（客户端建任务 → 引用 → 采用 → 版本重开） |
| 预览与多轮修改 | 结构化改动 + 工作副本预览 + 逐组取舍 + 写入当前会话；整图候选路径 | `tests/changes.test.mjs`（add/erase/move/rotate/setLayer + 导出）、`tests/ext.test.mjs`（盖板 / 布灯两个示例任务） |
| 跨聊天协作与故障恢复 | 并行候选、旧底稿提示、版本对比、历史恢复 | `tests/vault.test.mjs`（并发采用至多一个成功）、浏览器测试 `tests/preview.browser.mjs`（发起 → 候选 → 预览 → 逐组调整 → 采用 → 对比 → 恢复重开） |

从 API 建任务到历史重开的浏览器链路由 `tests/preview.browser.mjs` 覆盖：它先打开图纸，再通过 API 建任务并提交布灯候选，验证 `cad.preview-*` 消息、撤销重做和主动保存，再验证恢复旧版、撤销和重做、主动保存、切图确认及本地草稿恢复。真实行业 Skill/MCP 可以读取任务简报，按同一接口提交候选。盖板替换和布灯目前使用确定性测试扩展；仍需用业务样图验证真实扩展生成的对象、位置与尺寸。

新增内置技能、构建校验与回归步骤见[内置技能指南](./skills.md)。
