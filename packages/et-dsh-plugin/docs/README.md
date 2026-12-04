# DSH 图纸预览插件

在 DSH 聊天侧栏使用开源 MLightCAD 预览 DWG 和 DXF。查看器以 Review 模式打开图纸，提供开源编辑器的功能区、查看工具栏、图层与属性面板、状态栏，以及测量与批注工具。DWG 由 LibreDWG Worker 解析。

## 构建和安装

在仓库根目录执行以下命令，生成 `viewer/dist/`。

```sh
pnpm --filter @local/et-dsh-plugin build
```

在 DSH 使用 `plugin_manager install_bundle` 安装构建后的插件目录 `packages/et-dsh-plugin`。已经以本地目录安装时，使用该插件条目的 `set_plugin` 刷新模块，随后重载 DSH 界面。包只分发独立查看器、CAD 数据和 DSH 入口文件。

## 使用

1. 在会话中上传 DWG 或 DXF。消息发送后，点击附件卡片打开右侧预览，或者从「会话图纸」下拉列表选择附件。
2. 在画布上滚轮缩放，也可以用查看器工具栏平移、缩放至全图、查看图层和属性或测量。
3. 选择另一张图纸，再切回原图。消息卡片遇到同名附件时，请按下拉列表中的路径或附件 ID 后缀选择原图。
4. 点击输入框中的 DWG/DXF 文件引用，可以在发送前直接预览。插件使用 DSH 的会话文件读取权限按路径打开原图。通过网页上传、仍以待发送附件卡片显示的文件，发送后可从聊天记录打开。

## 结构

- `index.js` 索引会话附件，提供附件列表、图纸字节和 `/et-dsh/viewer/` 静态资源。
- `client.js` 注册 DSH 侧栏，按会话给 iframe 发送附件 ID。查看器按原始文件名识别格式。
- `viewer/` 从本仓库构建 `MlCadViewer`，并复用开源查看器的 Review 工具。会话附件按顺序打开，已经打开的图纸可直接切换。

## 将矩形或图元加入聊天草稿

1. 从会话图纸列表打开附件并切换到模型空间。点击侧栏工具栏中的「添加到聊天」开启选取态，按钮变为「关闭选取」。
2. 在画布中选中要引用的内容：点选矩形、圆形、线等任意批注，或框选一个或多个图元。选取态下画布上会浮出确认条，显示已选数量或超限提示。
3. 点击「加入聊天」后，画布清空选择并退出选取态，DSH 草稿出现一条可删除的引用；「取消」或按 Esc 仅清空选择，不加入聊天。
4. 确认摘要中的原图和矩形范围或图元数量，补充你的问题，再正常发送。批注引用发送其 WCS 包围盒，图元引用发送图元 ID 列表，不区分矩形与其他批注类型。
3. 用 `dxf-subdrawing-splitter` 调试时，选择执行环境可访问的本地 DXF，添加矩形后发送「请用 dxf-subdrawing-splitter 切分框中的子图」。让模型沿用 Skill 的分析与确认流程，并核对 `split_manifest.json`、输出 DXF 和渲染预览。

引用正文为 `cad-context/v1` JSON，含会话附件身份、模型空间标记和 `bboxWcs` 或 `objectIds`。切图 Skill 接受 DXF 文件路径和 `--bbox="xmin,ymin,xmax,ymax"`，需要矩形坐标。点选非矩形批注（圆形、线、引线等）时发送其包围盒，与矩形保持一致。图元 ID 用于在同一份原图中查找。通过本地路径打开时，引用会带上原路径，调试期间请使用固定版本的文件。上传附件只携带附件引用，Skill 需要另行取得可读文件。DWG 可添加聊天引用，切图 Skill 的调试入口为 DXF。

## 验证

```sh
pnpm --filter @local/et-dsh-plugin test
pnpm --filter @local/et-dsh-plugin test:browser
```

浏览器测试在本地回环地址启动插件路由，检查真实图纸打开、切换、CAD 快照和画布确认条。草稿测试模拟 DSH 的插槽和 `insertQuote` 接口，检查选取态切换、确认消息、同名文件、草稿内容和过期响应。浏览器测试使用 Playwright Chromium，也可通过 `ET_DSH_TEST_BROWSER` 指定本机浏览器可执行文件。
