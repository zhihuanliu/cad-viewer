# DSH 图纸预览插件

在 DSH 聊天侧栏使用开源 MLightCAD 预览 DWG 和 DXF。查看器以 Review 模式打开图纸，提供开源编辑器的功能区、查看工具栏、图层与属性面板、状态栏，以及测量与批注工具。DWG 由 LibreDWG Worker 解析。

从零开始开发请阅读[开发手册](./developer-manual.md)，其中有按操作顺序的源码走读、协议示例和排查步骤。

## 构建和安装

生成供 DSH 桌面版、网页版和万悟 Flash 使用的预构建归档，在仓库根目录执行：

```sh
pnpm --filter @local/et-dsh-plugin pack:universal
```

归档输出到 `packages/et-dsh-plugin/local-et-dsh-plugin-<版本>-universal.tgz`，重复执行会更新同名文件。用 `tar -xzf <归档> --strip-components=1 -C <目标目录>` 解包后，目标目录下直接包含 `package.json`。

同一个归档适用于三个入口。安装目录是直接包含 `package.json`、`client.js` 和 `viewer/dist/` 的目录。

| 入口 | 安装时使用的位置 |
| --- | --- |
| DSH 桌面版 | 使用本机解包后的插件目录，也可以引用本地构建生成的 `dist/package`。 |
| DSH 网页版 | 在运行 DSH Host 的机器上解包，在「插件 → 添加插件」的安装输入框填写该目录的绝对路径。容器部署填写容器内可见的路径。默认解包会产生 `package/`，此时路径写到 `package/`；使用上面的去首层命令则填写目标目录。 |
| 万悟 Flash | 解包到版本目录，核对 `plugins.business`，重新构建开发环境。详见[Flash 集成与验收](./flash-integration.md)。 |

本地源码开发时，运行构建生成完整的安装目录：

```sh
pnpm --filter @local/et-dsh-plugin build
```

在 DSH 使用 `plugin_manager` 的 `install_bundle` 操作安装 `packages/et-dsh-plugin/dist/package`。如果此插件此前直接从 `packages/et-dsh-plugin` 安装，请将安装位置更新为构建目录。此后重新构建时，可禁用再启用插件使 DSH 重载构建产物。启用后刷新 DSH 网页，再点击图纸附件。

## 使用

1. 在会话输入框选择 DWG 或 DXF，点击待发送图纸卡片即可打开右侧预览并引用选区。插件从本地读取文件，上传可以同时进行。桌面版若显示为工作区路径引用，点击该引用即可通过会话的工作区权限预览。
2. 在画布上滚轮缩放，也可以用查看器工具栏平移、缩放至全图、查看图层和属性或测量。
3. 发送后也可以从消息附件卡片或「会话图纸」下拉列表打开原图。待发送卡片按本次选择的文件区分同名图纸；已发送消息若有多个同名匹配，请从下拉列表按路径或附件 ID 后缀选择。

## 结构

- `host/attachments.ts` 按会话登记图纸。
- `index.ts` 提供附件列表、图纸字节和 `/et-dsh/viewer/` 静态资源。
- `client.ts` 注册侧栏和输入框点击处理。待发送附件由 `viewer/draft-file.ts` 在本地读取并生成内容 ID；侧栏把上传草稿或工作区文件的字节传给 iframe。已发送附件可按会话索引读取。
- `viewer/` 从本仓库构建 `MlCadViewer`，并复用开源查看器的 Review 工具。查看器串行打开文档，连续切换时优先处理最新请求，已经打开的图纸可直接切换。

## 将选区加入聊天草稿

1. 打开会话图纸，在模型空间中直接点选批注、点选图元或框选多个图元。
2. 空闲时，选区旁会显示「加入聊天」。测量、绘制批注等命令运行期间，浮条会隐藏。
3. 点击「加入聊天」后，DSH 草稿会出现一条可删除的引用。点击「取消」会收起浮条并保留当前 CAD 选择，可继续查看属性。
4. 从输入框移除待发送图纸会保留已经插入的引用，用户可以分别删除。如果原图没有随消息提交，也未在会话中登记，引用中仍有坐标或图元编号，但后续按附件 ID 读取原图需要重新附上相同文件。
5. 确认摘要中的原图和范围、点坐标或图元数量，补充你的问题，再正常发送。有面积的批注发送 WCS 包围盒，文字、图章和符号发送插入点，图元发送 ID 列表。
6. 用 `dxf-subdrawing-splitter` 调试时，选择执行环境可访问的本地 DXF，添加矩形后发送「请用 dxf-subdrawing-splitter 切分框中的子图」。让模型沿用 Skill 的分析与确认流程，并核对 `split_manifest.json`、输出 DXF 和渲染预览。

引用正文为 `cad-context/v1` JSON，含会话附件身份、模型空间标记和选区数据。区域使用 `bboxWcs`，图元使用 `objectIds`，文字、图章和符号批注使用插入点 `pointWcs: [x, y]`。切图 Skill 接受 DXF 文件路径和 `--bbox="xmin,ymin,xmax,ymax"`，需要矩形坐标。图元 ID 用于在同一份原图中查找。通过本地路径打开时，引用会带上原路径，调试期间请使用固定版本的文件。上传附件只携带附件引用，Skill 需要另行取得可读文件。DWG 可添加聊天引用，切图 Skill 的调试入口为 DXF。

## 验证

```sh
pnpm --filter @local/et-dsh-plugin typecheck
pnpm --filter @local/et-dsh-plugin test
pnpm --filter @local/et-dsh-plugin build
pnpm --filter @local/et-dsh-plugin test:browser
```

浏览器测试在本地回环地址启动插件路由，检查真实图纸打开、切换、CAD 快照和画布确认条。草稿测试模拟 DSH 的插槽和 `insertQuote` 接口，检查直接选择、确认消息、同名文件、草稿内容和过期响应。浏览器测试使用 Playwright Chromium，也可通过 `ET_DSH_TEST_BROWSER` 指定本机浏览器可执行文件。
