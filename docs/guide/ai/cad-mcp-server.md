---
title: CAD MCP Server
---

# CAD MCP Server

`@mlightcad/cad-mcp-server` is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server. It lets the AI client you already use—Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy, and others—open, query, edit, and export local CAD drawings directly.

Unlike the [CAD Agent](./agent), the model does not run inside the viewer, and you do not configure a model or API key in the viewer. cad-mcp-server does only two things: open drawings in a local Chromium instance and run scripts against them. Thinking, writing scripts, and checking results are handled by your MCP client.

## Why only two tools

MCP is a good fit for connecting agents, but a poor place to wrap every drawing command as its own tool. A catalog of `draw_line`, `draw_circle`, `set_entity_layer`, and so on never ends, costs a lot of tokens on every request, and still cannot cover one-off needs such as "find outliers among the bolt holes by layer and report them".

cad-mcp-server therefore uses a **script-first** design:

- **Tools** handle lifecycle only: open a drawing, run a script.
- **Scripts** combine the CAD API into queries, edits, and verification.

Scripts use the same `cad.*` API as the Script panel and the CAD Agent inside the viewer (see [Script API](../script/api)), so a script written for one of them works unchanged in the other two.

## How it works

```mermaid
flowchart LR
  A["MCP client<br/>Claude Code / Cursor / WorkBuddy …"] -->|stdio| B["cad-mcp-server<br/>(Node)"]
  B -->|Playwright| C["Chromium<br/>headless or visible window"]
  C --> D["cad-simple-viewer<br/>opens and renders drawings"]
  C --> E["cad-script-core<br/>runs cad.* scripts"]
```

Chromium starts on the first tool call and is reused by later calls. Headless sessions close automatically after an idle period; a visible window stays open until the MCP server process exits.

## Requirements

- Node.js ≥ 20.
- An MCP-capable client (Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy, Windsurf, Cline, and others).
- The Chromium used by Playwright.

cad-mcp-server starts this Chromium locally to render drawings and run `cad.*` scripts. It is unrelated to the web browsing tools built into AI clients—a client cannot use its own browser to open your drawing and call the CAD kernel. It is usually downloaded automatically on first run; if you see an error that no browser is found, install it once:

```bash
npx playwright install chromium
```

::: tip
The browser only needs to be installed once. All MCP clients share the same Chromium afterward.
:::

## Installation

Nothing needs to be installed locally; npx downloads and caches the package on first run:

```bash
npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

You normally do not run this command manually—just point your client configuration below at it. To pin a version, write `@mlightcad/cad-mcp-server@1.8.6`.

## Configure your MCP client

All MCP clients that support stdio use the same JSON structure.

### Claude Code

```bash
claude mcp add cad -- npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

You can also write it in the project's `.mcp.json`:

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
    }
  }
}
```

### Claude Desktop

Add the same configuration to `claude_desktop_config.json`:

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

### Codex

Add this to `~/.codex/config.toml` (on Windows, `%USERPROFILE%\.codex\config.toml`):

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

To show the browser window by default:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
env = { CAD_MCP_VISIBLE = "1" }
```

### Cursor

Write it to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` in the project:

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
    }
  }
}
```

### WorkBuddy

Add a **stdio** server in WorkBuddy's MCP settings:

1. Open the MCP settings and choose to add a custom server (stdio / local command).
2. Set the name to `cad` and the command to `npx`.
3. Enter the arguments on separate lines: `-y`, `--package=@mlightcad/cad-mcp-server`, `cad-mcp-server`.
4. Save and enable the server, then start a new session so the tool list refreshes.

If the interface accepts JSON directly, you can also use:

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
    }
  }
}
```

### Other clients

Trae, Windsurf, Cline, and other clients use the same `mcpServers` configuration. Just make sure the client supports **stdio** servers and fill in `command` and `args`.

### Windows note

If your client cannot start `npx` (on Windows, `npx` is actually a `.cmd` script), change the command to:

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

The equivalent in Codex's `config.toml`:

```toml
[mcp_servers.cad]
command = "cmd"
args = ["/c", "npx", "-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

### Environment variables

| Variable | Description |
| --- | --- |
| `CAD_MCP_VISIBLE=1` | Show a visible window by default when a tool omits `visible` |
| `CAD_MCP_IDLE_CLOSE_MS` | How long a headless session stays idle before closing the browser, in milliseconds; default `30000` |

For example, to show the browser window for all calls:

```json
{
  "mcpServers": {
    "cad": {
      "command": "npx",
      "args": ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"],
      "env": {
        "CAD_MCP_VISIBLE": "1"
      }
    }
  }
}
```

## Tools

### `open_drawing`

Opens a drawing in the session, or creates a blank drawing.

| Parameter | Type | Description |
| --- | --- | --- |
| `path` | `string` (optional) | Local `.dxf` / `.dwg` path or `http(s)` URL. Omit it to create a blank ISO template drawing |
| `mode` | `read` / `write` | Open mode. Default: `read` when `path` is set, `write` when it is omitted |
| `visible` | `boolean` (optional) | Whether to show the browser window; see below |

- The path can be absolute or relative to the working directory of the MCP server process. The actual location of a relative path depends on the client, so **absolute paths are recommended**.
- Use `write` to modify and save the drawing; in `read` mode scripts can only query.
- Opening a large DWG waits for parsing and rendering to finish, so the first open can be slow.

### `execute_cad_script`

Runs a JavaScript function body that accesses the drawing through `cad.*`.

| Parameter | Type | Description |
| --- | --- | --- |
| `code` | `string` | Required. Function body that uses `cad` directly, just like in the Script panel |
| `intent` | `string` (optional) | Short label of up to 200 characters used as the tool result title |
| `visible` | `boolean` (optional) | Whether to show the browser window; see below |

Script rules match [Script Overview](../script/overview): scripts run in a strict-mode sandbox, cannot access browser APIs such as `window`, `document`, or `fetch`, write output with `cad.log()`, and must return JSON-serializable values.

- If no drawing is open yet, running a script creates a blank drawing automatically.
- MCP sessions give scripts a larger budget than the viewer: about 600 seconds and 10 million ticks, which helps with large drawings.
- `cad.entities.where` / `inBlock` snapshot at most 500 entities per call; exceeding that raises `too_many_matches`. Use `cad.entities.count` or `cad.blocks.typeCounts` for counts.
- Tool results include `success`, `message`, `data` (the script return value), `log`, `savedFiles`, and more. Screenshots from `cad.view.capturePreview` are returned as image content.

### The `visible` parameter

| Value | Behavior |
| --- | --- |
| `false` or omitted | Headless Chromium; later calls reuse the same session, which closes after 30 seconds idle |
| `true` | Visible Chromium window; stays open so you can watch the work |

Changing `visible` after a session has started rebuilds the browser and **resets drawing state**; call `open_drawing` again.

::: warning
Headless sessions close after the idle timeout and the drawing is lost with them. If two operations may be more than 30 seconds apart, raise `CAD_MCP_IDLE_CLOSE_MS` or call `open_drawing` again at the start of each task.
:::

## Typical flow

1. `open_drawing` opens a drawing (or creates a blank one). Add `visible: true` when the user should see it.
2. `execute_cad_script` queries or edits the drawing, optionally confirming with a `cad.view.capturePreview` screenshot.
3. To deliver files, call `cad.file.saveDxf` / `cad.file.savePdf` / `cad.file.saveHtml` in the script.

The MCP server writes files to disk at a location relative to the server process working directory, so **pass absolute paths**. `savedFiles` in the tool result gives the absolute path and byte size; file contents are never sent to the model.

## Examples

The examples below show how a user states a request in natural language, and which tools and scripts the client calls next. You do not need to write these scripts yourself, but understanding them helps you judge whether the result matches your expectations.

### Example 1: Survey a drawing

> Open `D:\drawings\plan.dwg`, count entities of each type, list the layers, and do not modify the drawing.

`open_drawing`:

```json
{ "path": "D:/drawings/plan.dwg", "mode": "read" }
```

`execute_cad_script`:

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

Counts use `typeCounts` instead of snapshotting every entity, so even large drawings return quickly.

### Example 2: Create a drawing, draw, and self-check

> Create a new drawing, draw a 120×80 plate with a radius-10 hole in the middle, dimension the plate width, and send me a screenshot of the result.

`open_drawing` (omit `path` to create a blank drawing):

```json
{ "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
let plateId
let holeId
cad.edit.transaction('Create plate', tx => {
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

`cad.measure.report` reports whether each check passed, and `capturePreview` gives the client a rendered PNG to review.

### Example 3: Batch edit by layer and save a copy

> Open `plan.dxf`, move all multiline text on layer "DIM" 1000 units to the right, then save a copy as DXF.

`open_drawing`:

```json
{ "path": "D:/drawings/plan.dxf", "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
const ids = cad.entities
  .where(e => e.layer === 'DIM' && e.type === 'MText')
  .map(e => e.id)
cad.edit.transaction('Move dimensions', tx => {
  tx.move(ids, 1000, 0)
})
cad.file.saveDxf('D:/output/plan-out.dxf')
return { moved: ids.length }
```

`savedFiles` in the tool result tells the client that the file was written to `D:/output/plan-out.dxf` and its size. If more than 500 entities may match, narrow the filter first to avoid `too_many_matches`.

### Example 4: Export PDF and offline HTML

> Export the current drawing as PDF and offline HTML, then take a full-view screenshot.

`execute_cad_script`:

```javascript
cad.file.savePdf('D:/output/plan.pdf')
cad.file.saveHtml('D:/output/plan.html')
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return { exported: ['pdf', 'html'] }
```

`savePdf` exports all non-empty layouts by default; options such as `{ path, colorMode: 'monochrome' }` switch to black and white or export only model space. `saveHtml` relies on the viewer runtime bundled with the runner to produce a single-file HTML that opens offline; if a session has no HTML export capability, the script log notes that it was skipped.

## Differences from the in-viewer AI features

| Item | CAD Agent | Script panel | CAD MCP Server |
| --- | --- | --- | --- |
| Where the model runs | The model configured in the viewer | No model used | Your MCP client |
| API key required | Yes | No | No (managed by the client) |
| Interaction | Chat inside the viewer | Write and run scripts manually | Chat in the client; tools are called automatically |
| Best for | Working on the open drawing inside the app | Debugging and repeating fixed scripts | Batch-processing drawing files from an existing AI client |

All three share the same `cad.*` script API and the same drawing kernel, so scripts and habits transfer between them.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "No browser found" at startup | Chromium is not installed. Run `npx playwright install chromium`; you can also use the system Chrome via `PLAYWRIGHT_BROWSER_CHANNEL=chrome` |
| The `cad` server does not appear in the client | The configuration is not active or the JSON is invalid. Restart the client and check its MCP logs; on Windows, try changing the command to `cmd /c npx …` |
| The first call is slow | Chromium is downloaded and started and the drawing is parsed for the first time. Later calls reuse the session and are much faster |
| The drawing is lost after being idle | The headless session closed and cleared its state. Call `open_drawing` again, or increase `CAD_MCP_IDLE_CLOSE_MS` |
| The script reports `read_only` / cannot modify | The drawing was opened in `read` mode. Reopen it with `open_drawing` and `mode: "write"` |
| The script reports `script_timeout` | The query or loop is too heavy. Use summary APIs such as `cad.entities.count` and `cad.blocks.typeCounts`, and narrow the filter |
| The script reports `too_many_matches` | A single snapshot matched more than 500 entities. Add type, layer, or area conditions to the predicate |
| No screenshot is visible | The client must support image content in tool results. Some clients collapse or ignore images |
| Saved files are not where expected | Relative paths are resolved against the MCP server process working directory. Use absolute paths |
| The drawing is reset after switching `visible` | The session rebuilds the browser. Reopen the drawing before continuing |

See [Script Examples](../script/examples) for more script patterns, and [Write Scripts with AI](../script/write-with-ai) for tips on authoring scripts with AI.
