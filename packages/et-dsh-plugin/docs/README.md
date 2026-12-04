# DSH 图纸预览插件

在 DSH 聊天侧栏使用开源 MLightCAD 预览 DWG 和 DXF。查看器以 Review 模式打开图纸，提供开源编辑器的功能区、查看工具栏、图层与属性面板、状态栏，以及测量与批注工具。DWG 由 LibreDWG Worker 解析，字体随插件提供。

## 构建和安装

在仓库根目录执行以下命令，生成 `viewer/dist/`。

```sh
pnpm --filter @local/et-dsh-plugin build
```

在 DSH 使用 `plugin_manager install_bundle` 安装构建后的插件目录 `packages/et-dsh-plugin`。已经以本地目录安装时，使用该插件条目的 `set_plugin` 刷新模块，随后重载 DSH 界面。包只分发独立查看器、CAD 数据和 DSH 入口文件。

## 使用

1. 在会话中上传 DWG 或 DXF。消息发送后，点击附件卡片打开右侧预览，或者从「会话图纸」下拉列表选择附件。
2. 在画布上滚轮缩放，也可以用查看器工具栏平移、缩放至全图、查看图层和属性或测量。
3. 选择另一张图纸，再切回原图。同名附件可从下拉列表逐张打开。DSH 的消息卡片只暴露文件名，因此点击同名卡片时会按最近一次上传匹配。
4. Windows 下，消息中显式引用的本地路径，例如 `@"C:\Drawings\sheet.dwg"`，也可通过侧栏预览。

## 结构

- `index.js` 索引会话附件，提供附件列表、图纸字节和 `/et-dsh/viewer/` 静态资源。
- `client.js` 注册 DSH 侧栏，按会话给 iframe 发送附件 ID。查看器按原始文件名识别格式。
- `viewer/` 从本仓库构建 `MlCadViewer`，并复用开源查看器的 Review 工具。会话附件按顺序打开，已经打开的图纸可直接切换。

## 后续的批注和聊天交接

开源 CAD 已有 `markuprect` 矩形批注、单击选取、窗口框选与交叉框选。矩形标注记录项目坐标，图元选集的 `selectionAdded` 和 `selectionRemoved` 事件提供选中图元 ID。下一阶段可以在 DSH 中增加明确的回传操作，把图纸来源、布局与坐标或图元标识写进当前会话草稿。当前阶段交付侧栏预览和查看器工具。

## 验证

```sh
pnpm --filter @local/et-dsh-plugin test
pnpm --filter @local/et-dsh-plugin test:browser
```

浏览器测试在本地回环地址启动插件路由，检查工具栏和真实图纸的打开与切换。测试使用 Playwright Chromium，也可通过 `ET_DSH_TEST_BROWSER` 指定本机浏览器可执行文件。
