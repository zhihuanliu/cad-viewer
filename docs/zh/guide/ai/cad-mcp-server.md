---
title: CAD MCP 服务器
---

# CAD MCP 服务器

`@mlightcad/cad-mcp-server` 是一个 [MCP](https://modelcontextprotocol.io)（Model Context Protocol）服务器。它让你已经在使用的 AI 客户端——Claude Code、Claude Desktop、Codex、Cursor、Trae、WorkBuddy 等——直接打开、查询、修改和导出本地 CAD 图纸。

与[CAD 智能助手](./agent)不同，模型不在查看器里运行，也不需要在查看器中配置模型或 API Key。cad-mcp-server 只做两件事：在本地 Chromium 中打开图纸，以及在图纸上执行脚本。思考、写脚本、检查结果都由你的 MCP 客户端完成。

## 为什么只有两个工具

MCP 适合连接智能体，但不适合把每个绘图命令都包装成一个工具。`draw_line`、`draw_circle`、`set_entity_layer` 这样的工具清单永远列不完，每次请求都要占用大量 token，也无法覆盖“按图层找出螺栓孔中的离群点并报告”这类一次性需求。

因此 cad-mcp-server 采用**脚本优先**的设计：

- **工具**只负责生命周期：打开图纸、执行脚本。
- **脚本**负责把 CAD API 组合成查询、修改和验证。

脚本使用与查看器内脚本面板、CAD 智能助手相同的 `cad.*` API（见[脚本 API](../script/api)），因此为其中一处写的脚本可以原样用在另外两处。

## 工作原理

```mermaid
flowchart LR
  A["MCP 客户端<br/>Claude Code / Cursor / WorkBuddy …"] -->|stdio| B["cad-mcp-server<br/>(Node)"]
  B -->|Playwright| C["Chromium<br/>无界面或可见窗口"]
  C --> D["cad-simple-viewer<br/>打开并渲染图纸"]
  C --> E["cad-script-core<br/>执行 cad.* 脚本"]
```

首次调用工具时才启动 Chromium，之后的调用复用同一个会话。无界面会话在空闲一段时间后自动关闭；可见窗口会一直保留，直到 MCP 服务器进程退出。

## 前提条件

- Node.js ≥ 20。
- 支持 MCP 的客户端（Claude Code、Claude Desktop、Codex、Cursor、Trae、WorkBuddy、Windsurf、Cline 等）。
- Playwright 使用的 Chromium。

Chromium 由 cad-mcp-server 自己在本地启动，用来渲染图纸和执行 `cad.*` 脚本，与 AI 客户端自带的网页浏览工具无关——客户端无法用自己的浏览器打开你的图纸并调用 CAD 内核。首次运行时通常会自动下载；如果提示找不到浏览器，手动安装一次：

```bash
npx playwright install chromium
```

::: tip
浏览器只需安装一次，之后所有 MCP 客户端共用这份 Chromium。
:::

## 安装

不需要在本地安装项目，npx 会在首次运行时拉取并缓存：

```bash
npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

通常不需要手动运行这条命令——把下面的客户端配置指向它即可。如需固定版本，写成 `@mlightcad/cad-mcp-server@1.8.6`。

## 配置 MCP 客户端

所有支持 stdio 的 MCP 客户端都使用同样的 JSON 结构。

### Claude Code

```bash
claude mcp add cad -- npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

也可以写在项目的 `.mcp.json` 中：

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": [
        "-y",
        "--package=@mlightcad/cad-mcp-server",
        "cad-mcp-server"
      ]
    }
  }
}
```

### Claude Desktop

在 `claude_desktop_config.json` 中加入同样的配置：

- Windows：`%APPDATA%\Claude\claude_desktop_config.json`
- macOS：`~/Library/Application Support/Claude/claude_desktop_config.json`

### Codex

在 `~/.codex/config.toml`（Windows 为 `%USERPROFILE%\.codex\config.toml`）中加入：

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

需要默认显示浏览器窗口时：

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
env = { CAD_MCP_VISIBLE = "1" }
```

### Cursor

写入 `~/.cursor/mcp.json`（全局）或项目下的 `.cursor/mcp.json`：

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": [
        "-y",
        "--package=@mlightcad/cad-mcp-server",
        "cad-mcp-server"
      ]
    }
  }
}
```

### WorkBuddy

WorkBuddy 中文界面把这类 MCP 服务器称为**连接器**，通过连接器管理页接入：

1. 打开连接器管理页，在右上角选择**自定义连接器**（stdio / 本地命令）。
2. 名称填 `cad`，命令填 `npx`。
3. 参数按行填入 `-y`、`--package=@mlightcad/cad-mcp-server`、`cad-mcp-server`。
4. 保存后，在列表中找到 `cad` 并点击**信任**启用；新开一个会话让工具列表刷新。

如果界面支持直接粘贴 JSON，也可以使用：

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": [
        "-y",
        "--package=@mlightcad/cad-mcp-server",
        "cad-mcp-server"
      ]
    }
  }
}
```

### 其他客户端

Trae、Windsurf、Cline 等客户端使用相同的 `mcpServers` 配置，只需确认客户端支持 **stdio** 类型的服务器，把 `command` 和 `args` 填进去即可。

### Windows 提示

如果客户端无法启动 `npx`（Windows 上 `npx` 实际是 `.cmd` 脚本），把命令改为：

```json
{
  "mcpServers": {
    "cad": {
      "command": "cmd",
      "args": [
        "/c",
        "npx",
        "-y",
        "--package=@mlightcad/cad-mcp-server",
        "cad-mcp-server"
      ]
    }
  }
}
```

Codex 的 `config.toml` 对应写法：

```toml
[mcp_servers.cad]
command = "cmd"
args = ["/c", "npx", "-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

### 环境变量

| 变量                  | 说明                                                     |
| --------------------- | -------------------------------------------------------- |
| `CAD_MCP_VISIBLE=1`   | 工具未指定 `visible` 时默认打开可见窗口                  |
| `CAD_MCP_IDLE_CLOSE_MS` | 无界面会话空闲多久后关闭浏览器，单位毫秒，默认 `30000` |

例如，让所有调用默认显示浏览器窗口：

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": [
        "-y",
        "--package=@mlightcad/cad-mcp-server",
        "cad-mcp-server"
      ],
      "env": {
        "CAD_MCP_VISIBLE": "1"
      }
    }
  }
}
```

## 工具

### `open_drawing`

在会话中打开一张图纸，或新建空白图纸。

| 参数      | 类型              | 说明                                                                     |
| --------- | ----------------- | ------------------------------------------------------------------------ |
| `path`    | `string`（可选）  | 本地 `.dxf` / `.dwg` 路径，或 `http(s)` 地址。省略时新建空白 ISO 模板图纸 |
| `mode`    | `read` / `write`  | 打开方式。省略时：有 `path` 为 `read`，无 `path` 为 `write`              |
| `visible` | `boolean`（可选） | 是否显示浏览器窗口，见下文                                               |

- 路径可以是绝对路径，也可以是相对于 MCP 服务器进程工作目录的相对路径。相对路径的实际位置由客户端决定，**建议使用绝对路径**。
- 使用 `write` 才能修改并保存图纸；`read` 模式下脚本只能查询。
- 打开大型 DWG 需要等待解析和渲染完成，首次打开可能较慢。

### `execute_cad_script`

执行一段以 `cad.*` 访问图纸的 JavaScript 函数体。

| 参数      | 类型              | 说明                                                       |
| --------- | ----------------- | ---------------------------------------------------------- |
| `code`    | `string`          | 必填。函数体，像在脚本面板里一样直接使用 `cad`             |
| `intent`  | `string`（可选）  | 不超过 200 字符的简短说明，用于工具结果标题                |
| `visible` | `boolean`（可选） | 是否显示浏览器窗口，见下文                                 |

脚本规则与[脚本功能说明](../script/overview)一致：在严格模式沙箱中运行，不能访问 `window`、`document`、`fetch` 等浏览器 API，输出使用 `cad.log()`，返回值必须可 JSON 序列化。

- 如果还没有打开任何图纸，执行脚本会自动新建一张空白图纸。
- MCP 会话给脚本的预算比查看器内更宽：约 600 秒和 1000 万次 tick，便于处理大图。
- `cad.entities.where` / `inBlock` 单次最多快照 500 个实体，超出会报 `too_many_matches`。统计数量请用 `cad.entities.count` 或 `cad.blocks.typeCounts`。
- 工具结果包含 `success`、`message`、`data`（脚本返回值）、`log`、`savedFiles` 等字段。`cad.view.capturePreview` 的截图会作为图片内容一并返回。

### `visible` 参数

| 取值            | 行为                                                       |
| --------------- | ---------------------------------------------------------- |
| `false` 或省略  | 无界面 Chromium；多次调用复用同一会话，空闲 30 秒后自动关闭 |
| `true`          | 可见的 Chromium 窗口；保持打开，便于观察操作过程            |

在会话启动后再改变 `visible`，服务器会重建浏览器并**重置图纸状态**，需要重新执行 `open_drawing`。

::: warning
无界面会话在空闲超时后关闭，图纸也会随之丢失。如果两次操作间隔可能超过 30 秒，可以调大 `CAD_MCP_IDLE_CLOSE_MS`，或在每次任务开始时重新调用 `open_drawing`。
:::

## 典型流程

1. `open_drawing` 打开图纸（或新建空白图）。需要用户看到时加 `visible: true`。
2. `execute_cad_script` 查询或修改图纸，必要时用 `cad.view.capturePreview` 截图确认。
3. 需要交付文件时，在脚本中调用 `cad.file.saveDxf` / `cad.file.savePdf` / `cad.file.saveHtml`。

文件由 MCP 服务器写入磁盘，写入位置相对于服务器进程的工作目录，**建议传绝对路径**。工具结果中的 `savedFiles` 会给出绝对路径和字节数，文件内容不会发送给模型。

## 示例

下面的示例展示用户如何用自然语言提出需求，以及客户端随后调用的工具和脚本。你不需要自己写这些脚本，但了解它们有助于判断结果是否符合预期。

### 示例 1：概览一张图纸

> 打开 `D:\drawings\plan.dwg`，统计每类实体的数量，列出图层，不要修改图纸。

`open_drawing`：

```json
{ "path": "D:/drawings/plan.dwg", "mode": "read" }
```

`execute_cad_script`：

```javascript
const counts = {}
for (const block of cad.blocks) {
  if (!block.isModelSpace && !block.isPaperSpace) continue
  for (const [type, n] of Object.entries(block.typeCounts)) {
    counts[type] = (counts[type] || 0) + n
  }
}
return {
  title: cad.drawing.title,
  counts,
  layers: cad.drawing.layers.map(layer => layer.name)
}
```

统计使用 `typeCounts` 而不是逐个快照实体，大图也能很快返回。

### 示例 2：新建图纸并绘制、自检

> 新建一张图，画一块 120×80 的板，中间开一个半径 10 的圆孔，标出板宽，然后把结果截图给我。

`open_drawing`（省略 `path` 即新建空白图）：

```json
{ "mode": "write", "visible": true }
```

`execute_cad_script`：

```javascript
let plateId
let holeId
cad.edit.transaction('新建板件', tx => {
  plateId = tx.drawRectangle({
    corner1: { x: 0, y: 0 },
    corner2: { x: 120, y: 80 }
  })
  holeId = tx.drawCircle({ center: { x: 60, y: 40 }, radius: 10 })
  tx.drawDimLinear({
    xLine1Point: { x: 0, y: 0 },
    xLine2Point: { x: 120, y: 0 },
    dimLinePoint: { x: 60, y: -12 }
  })
})
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return {
  ...cad.measure.report([
    cad.measure.check('hole r', 10, cad.measure.radius(holeId)),
    cad.measure.check(
      'plate w',
      120,
      cad.measure.distance({ x: 0, y: 0 }, { x: 120, y: 0 })
    )
  ]),
  entityIds: [plateId, holeId]
}
```

`cad.measure.report` 返回每项检查是否通过，`capturePreview` 让客户端拿到一张渲染后的 PNG 用于核对。

### 示例 3：按图层批量修改并另存

> 打开 `plan.dxf`，把“标注”图层上的多行文字向右移动 1000，然后另存为 DXF 给我。

`open_drawing`：

```json
{ "path": "D:/drawings/plan.dxf", "mode": "write", "visible": true }
```

`execute_cad_script`：

```javascript
const ids = cad.entities
  .where(e => e.layer === '标注' && e.type === 'MText')
  .map(e => e.id)
cad.edit.transaction('移动标注', tx => {
  tx.move(ids, 1000, 0)
})
cad.file.saveDxf('D:/output/plan-out.dxf')
return { moved: ids.length }
```

工具结果中的 `savedFiles` 会告诉客户端文件已经写到 `D:/output/plan-out.dxf` 及文件大小。若匹配数量可能超过 500 个，请先缩小筛选条件，避免 `too_many_matches`。

### 示例 4：导出 PDF 和离线 HTML

> 把当前图纸导出为 PDF 和离线 HTML，再截一张全图预览。

`execute_cad_script`：

```javascript
cad.file.savePdf('D:/output/plan.pdf')
cad.file.saveHtml('D:/output/plan.html')
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return { exported: ['pdf', 'html'] }
```

`savePdf` 默认导出所有非空布局，可以用 `{ path, colorMode: 'monochrome' }` 之类的选项调整为黑白或只导出模型空间。`saveHtml` 依赖 runner 自带的查看器运行时生成可离线打开的单文件 HTML；如果某个会话没有 HTML 导出能力，脚本日志会说明已跳过。

## 与查看器内 AI 功能的区别

| 项目         | CAD 智能助手                 | 脚本面板                 | CAD MCP 服务器                     |
| ------------ | ---------------------------- | ------------------------ | ---------------------------------- |
| 模型位置     | 查看器内配置的模型           | 不使用模型               | 你的 MCP 客户端                    |
| 需要 API Key | 是                           | 否                       | 否（由客户端管理）                 |
| 交互方式     | 查看器内对话                 | 手写并运行脚本           | 客户端对话，自动调用工具           |
| 适用场景     | 在应用内直接处理当前图纸     | 调试和重复执行固定脚本   | 在已有 AI 客户端中批量处理图纸文件 |

三者共用同一套 `cad.*` 脚本 API 和同一套图纸内核，因此脚本和操作习惯都可以互通。

## 常见问题

| 现象                                             | 原因与处理                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 启动时报找不到浏览器                             | 未安装 Chromium。运行 `npx playwright install chromium`；也可通过 `PLAYWRIGHT_BROWSER_CHANNEL=chrome` 使用系统 Chrome |
| 客户端里看不到 `cad` 服务器                      | 配置未生效或 JSON 有误。重启客户端，并查看客户端的 MCP 日志；Windows 上尝试把命令改为 `cmd /c npx …`             |
| 客户端报 `initialize timed out`                  | npx 首次下载包及依赖未完成。先在终端手动运行一次安装命令预热缓存，或配置 npm 镜像/代理；确认 Node.js ≥ 20        |
| 第一次调用很慢                                   | 需要首次下载并启动 Chromium、解析图纸。后续调用复用会话，会明显变快                                               |
| 空闲一段时间后图纸丢失                           | 无界面会话已自动关闭并清空状态。重新调用 `open_drawing`，或调大 `CAD_MCP_IDLE_CLOSE_MS`                          |
| 脚本报 `read_only` / 无法修改                    | 图纸以 `read` 模式打开。用 `open_drawing` 以 `mode: "write"` 重新打开                                             |
| 脚本报 `script_timeout`                          | 查询或循环过重。改用 `cad.entities.count`、`cad.blocks.typeCounts` 等汇总接口，并缩小筛选条件                    |
| 脚本报 `too_many_matches`                        | 单次快照超过 500 个实体。在谓词中加入类型、图层或区域条件                                                        |
| 看不到截图                                       | 客户端需要支持工具结果中的图片内容。部分客户端会把图片折叠或忽略                                                |
| 保存的文件不在预期位置                           | 相对路径以 MCP 服务器进程的工作目录为准。改用绝对路径                                                            |
| 切换 `visible` 后图纸被重置                      | 会话会重建浏览器。重新打开图纸后再继续操作                                                                       |

更多脚本写法见[脚本示例](../script/examples)，用 AI 编写脚本的技巧见[用 AI 编写脚本](../script/write-with-ai)。
