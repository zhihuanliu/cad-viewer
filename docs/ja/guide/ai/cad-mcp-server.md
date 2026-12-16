---
title: CAD MCP サーバー
---

# CAD MCP サーバー

`@mlightcad/cad-mcp-server` は [MCP](https://modelcontextprotocol.io)（Model Context Protocol）サーバーです。普段使用している AI クライアント——Claude Code、Claude Desktop、Codex、Cursor、Trae、WorkBuddy など——から、ローカルの CAD 図面を直接開き、照会、修正、エクスポートできます。

[CAD エージェント](./agent)とは異なり、モデルはビューア内で動作せず、ビューアでモデルや API キーを設定する必要もありません。cad-mcp-server が行うことは 2 つだけです。ローカルの Chromium で図面を開くこと、そして図面に対してスクリプトを実行することです。思考、スクリプトの作成、結果の確認はすべて MCP クライアント側で行われます。

## ツールが 2 つだけの理由

MCP はエージェントとの接続に適していますが、すべての作図コマンドを個別のツールとしてラップするのには向いていません。`draw_line`、`draw_circle`、`set_entity_layer` のようなツール一覧は際限なく増え、リクエストのたびに大量のトークンを消費し、「画層ごとにボルト穴の中の外れ値を見つけて報告する」といった一度限りの要件にも対応できません。

そこで cad-mcp-server は**スクリプト優先**の設計を採用しています。

- **ツール**はライフサイクルのみを担当します。図面を開く、スクリプトを実行する。
- **スクリプト**は CAD API を組み合わせて照会、修正、検証を行います。

スクリプトは、ビューア内のスクリプト パネルや CAD エージェントと同じ `cad.*` API を使用します（[スクリプト API](../script/api)を参照）。そのため、いずれかで書いたスクリプトをそのまま他の 2 つでも使用できます。

## 動作の仕組み

```mermaid
flowchart LR
  A["MCP クライアント<br/>Claude Code / Cursor / WorkBuddy …"] -->|stdio| B["cad-mcp-server<br/>(Node)"]
  B -->|Playwright| C["Chromium<br/>ヘッドレスまたは可視ウィンドウ"]
  C --> D["cad-simple-viewer<br/>図面を開いてレンダリング"]
  C --> E["cad-script-core<br/>cad.* スクリプトを実行"]
```

Chromium が起動するのは初回のツール呼び出し時で、以降の呼び出しは同じセッションを再利用します。ヘッドレス セッションはしばらくアイドル状態が続くと自動的に終了します。可視ウィンドウは MCP サーバー プロセスが終了するまで保持されます。

## 前提条件

- Node.js ≥ 20。
- MCP に対応したクライアント（Claude Code、Claude Desktop、Codex、Cursor、Trae、WorkBuddy、Windsurf、Cline など）。
- Playwright が使用する Chromium。

Chromium は cad-mcp-server 自身がローカルで起動し、図面のレンダリングと `cad.*` スクリプトの実行に使用します。AI クライアントが備えている Web ブラウザー ツールとは無関係です。クライアントは自身のブラウザーで図面を開いて CAD カーネルを呼び出すことはできません。初回実行時は通常自動でダウンロードされます。ブラウザーが見つからないと表示された場合は、一度手動でインストールしてください：

```bash
npx playwright install chromium
```

::: tip
ブラウザーは一度インストールするだけで済み、以降はすべての MCP クライアントが同じ Chromium を共有します。
:::

## インストール

ローカルにプロジェクトをインストールする必要はありません。npx が初回実行時に取得してキャッシュします：

```bash
npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

通常、このコマンドを手動で実行する必要はありません。以下のクライアント設定をこのコマンドに向けるだけです。バージョンを固定する場合は `@mlightcad/cad-mcp-server@1.8.6` と記述します。

## MCP クライアントの設定

stdio に対応したすべての MCP クライアントは同じ JSON 構造を使用します。

### Claude Code

```bash
claude mcp add cad -- npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

プロジェクトの `.mcp.json` に記述することもできます：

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

`claude_desktop_config.json` に同じ設定を追加します：

- Windows：`%APPDATA%\Claude\claude_desktop_config.json`
- macOS：`~/Library/Application Support/Claude/claude_desktop_config.json`

### Codex

`~/.codex/config.toml`（Windows では `%USERPROFILE%\.codex\config.toml`）に追加します：

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

既定でブラウザー ウィンドウを表示する場合：

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
env = { CAD_MCP_VISIBLE = "1" }
```

### Cursor

`~/.cursor/mcp.json`（グローバル）またはプロジェクト配下の `.cursor/mcp.json` に書き込みます：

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

WorkBuddy の MCP 設定で **stdio** サーバーを追加します：

1. MCP 設定を開き、カスタム サーバーの追加（stdio / ローカル コマンド）を選択します。
2. 名前を `cad`、コマンドを `npx` と入力します。
3. 引数を 1 行ずつ `-y`、`--package=@mlightcad/cad-mcp-server`、`cad-mcp-server` と入力します。
4. 保存してサーバーを有効化し、その後新しいセッションを開いてツール一覧を更新します。

画面から JSON を直接貼り付けられる場合は、次も使用できます：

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

### その他のクライアント

Trae、Windsurf、Cline などのクライアントも同じ `mcpServers` 設定を使用します。クライアントが **stdio** タイプのサーバーに対応していることを確認し、`command` と `args` を入力するだけです。

### Windows でのヒント

クライアントが `npx` を起動できない場合（Windows の `npx` は実際には `.cmd` スクリプトです）、コマンドを次のように変更します：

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

Codex の `config.toml` では次のようになります：

```toml
[mcp_servers.cad]
command = "cmd"
args = ["/c", "npx", "-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

### 環境変数

| 変数                    | 説明                                                                     |
| ----------------------- | ------------------------------------------------------------------------ |
| `CAD_MCP_VISIBLE=1`     | ツールで `visible` を指定していない場合、既定で可視ウィンドウを開きます |
| `CAD_MCP_IDLE_CLOSE_MS` | ヘッドレス セッションがアイドル状態になってからブラウザーを閉じるまでの時間。単位はミリ秒、既定値は `30000` |

たとえば、すべての呼び出しで既定でブラウザー ウィンドウを表示する場合：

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

## ツール

### `open_drawing`

セッションで図面を開くか、空の図面を新規作成します。

| パラメータ | 種類              | 説明                                                                              |
| ---------- | ----------------- | --------------------------------------------------------------------------------- |
| `path`     | `string`（省略可） | ローカルの `.dxf` / `.dwg` パス、または `http(s)` アドレス。省略すると空の ISO テンプレート図面を新規作成 |
| `mode`     | `read` / `write`  | 開くモード。省略時は `path` があれば `read`、なければ `write`                     |
| `visible`  | `boolean`（省略可） | ブラウザー ウィンドウを表示するかどうか。後述                                     |

- パスは絶対パス、または MCP サーバー プロセスの作業ディレクトリからの相対パスで指定できます。相対パスの実際の位置はクライアントによって決まるため、**絶対パスの使用を推奨します**。
- 図面を修正して保存できるのは `write` モードの場合のみです。`read` モードではスクリプトは照会のみ行えます。
- 大きな DWG を開く場合は解析とレンダリングの完了を待つ必要があり、初回は遅くなることがあります。

### `execute_cad_script`

`cad.*` で図面にアクセスする JavaScript の関数本体を実行します。

| パラメータ | 種類              | 説明                                                          |
| ---------- | ----------------- | ------------------------------------------------------------- |
| `code`     | `string`          | 必須。関数本体。スクリプト パネルと同じように `cad` を直接使用 |
| `intent`   | `string`（省略可） | 200 文字以内の短い説明。ツール結果のタイトルに使用           |
| `visible`  | `boolean`（省略可） | ブラウザー ウィンドウを表示するかどうか。後述                |

スクリプトのルールは[スクリプト機能の説明](../script/overview)と同じです。strict モードのサンドボックスで実行され、`window`、`document`、`fetch` などのブラウザー API にはアクセスできません。出力には `cad.log()` を使用し、戻り値は JSON シリアライズ可能である必要があります。

- まだ図面を開いていない場合、スクリプトを実行すると空の図面が自動的に作成されます。
- MCP セッションでは、ビューア内よりもスクリプトに割り当てられる予算が大きくなります：約 600 秒と 1000 万 tick で、大きな図面を処理しやすくなっています。
- `cad.entities.where` / `inBlock` は 1 回のスナップショットで最大 500 エンティティまでです。超えると `too_many_matches` を返します。件数の集計には `cad.entities.count` または `cad.blocks.typeCounts` を使用してください。
- ツール結果には `success`、`message`、`data`（スクリプトの戻り値）、`log`、`savedFiles` などのフィールドが含まれます。`cad.view.capturePreview` のスクリーンショットは画像コンテンツとして一緒に返されます。

### `visible` パラメータ

| 値               | 動作                                                                 |
| ---------------- | -------------------------------------------------------------------- |
| `false` または省略 | ヘッドレス Chromium。複数回の呼び出しで同じセッションを再利用し、アイドル状態が 30 秒続くと自動的に終了 |
| `true`           | 可視の Chromium ウィンドウ。操作過程を確認できるよう開いたままにする |

セッション開始後に `visible` を変更すると、サーバーはブラウザーを再作成し、**図面の状態をリセット**します。`open_drawing` を再度実行する必要があります。

::: warning
ヘッドレス セッションはアイドル タイムアウト後に終了し、図面も失われます。2 つの操作の間隔が 30 秒を超える可能性がある場合は、`CAD_MCP_IDLE_CLOSE_MS` を大きくするか、タスクの開始時に毎回 `open_drawing` を呼び出してください。
:::

## 典型的な流れ

1. `open_drawing` で図面を開きます（または空の図面を新規作成します）。ユーザーに表示する必要がある場合は `visible: true` を追加します。
2. `execute_cad_script` で図面を照会または修正します。必要に応じて `cad.view.capturePreview` でスクリーンショットを撮って確認します。
3. ファイルを納品する必要がある場合は、スクリプト内で `cad.file.saveDxf` / `cad.file.savePdf` / `cad.file.saveHtml` を呼び出します。

ファイルは MCP サーバーがディスクに書き込み、書き込み位置はサーバー プロセスの作業ディレクトリからの相対になります。**絶対パスを渡すことを推奨します**。ツール結果の `savedFiles` には絶対パスとバイト数が含まれ、ファイルの内容がモデルに送信されることはありません。

## 例

以下の例は、ユーザーが自然言語で要件を伝え、その後クライアントが呼び出すツールとスクリプトを示します。これらのスクリプトを自分で書く必要はありませんが、内容を理解しておくと結果が期待どおりか判断しやすくなります。

### 例 1：図面の概要を把握する

> `D:\drawings\plan.dwg` を開いて、種類別にエンティティ数を集計し、画層を一覧してください。図面は変更しないでください。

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

統計にはエンティティを 1 つずつスナップショットするのではなく `typeCounts` を使用するため、大きな図面でもすぐに結果が返ります。

### 例 2：図面を新規作成して作図・自己チェック

> 新しい図面を作成し、120×80 の板を描き、中央に半径 10 の丸穴を開け、板の幅に寸法を記入してください。その後、結果のスクリーンショットを送ってください。

`open_drawing`（`path` を省略すると空の図面を新規作成します）：

```json
{ "mode": "write", "visible": true }
```

`execute_cad_script`：

```javascript
let plateId
let holeId
cad.edit.transaction('板を作成', tx => {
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

`cad.measure.report` は各チェックが合格したかどうかを返し、`capturePreview` によりクライアントはレンダリングされた PNG を受け取って確認できます。

### 例 3：画層ごとに一括変更して別名保存

> `plan.dxf` を開き、「寸法」画層のマルチテキストを右へ 1000 移動してから、DXF として別名保存してください。

`open_drawing`：

```json
{ "path": "D:/drawings/plan.dxf", "mode": "write", "visible": true }
```

`execute_cad_script`：

```javascript
const ids = cad.entities
  .where(e => e.layer === '寸法' && e.type === 'MText')
  .map(e => e.id)
cad.edit.transaction('寸法を移動', tx => {
  tx.move(ids, 1000, 0)
})
cad.file.saveDxf('D:/output/plan-out.dxf')
return { moved: ids.length }
```

ツール結果の `savedFiles` により、クライアントはファイルが `D:/output/plan-out.dxf` に書き込まれたこととファイル サイズを認識できます。一致件数が 500 を超える可能性がある場合は、先に絞り込み条件を狭めて `too_many_matches` を避けてください。

### 例 4：PDF とオフライン HTML のエクスポート

> 現在の図面を PDF とオフライン HTML にエクスポートし、全体のプレビューを 1 枚撮ってください。

`execute_cad_script`：

```javascript
cad.file.savePdf('D:/output/plan.pdf')
cad.file.saveHtml('D:/output/plan.html')
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return { exported: ['pdf', 'html'] }
```

`savePdf` は既定ですべての非空のレイアウトをエクスポートします。`{ path, colorMode: 'monochrome' }` のようなオプションで白黒にしたり、モデル空間のみをエクスポートしたりできます。`saveHtml` は runner が備えているビューア ランタイムを利用して、オフラインで開ける単一ファイルの HTML を生成します。セッションが HTML エクスポートに対応していない場合、スクリプトのログにスキップした旨が表示されます。

## ビューア内の AI 機能との違い

| 項目           | CAD エージェント             | スクリプト パネル            | CAD MCP サーバー                       |
| -------------- | ---------------------------- | ---------------------------- | -------------------------------------- |
| モデルの場所   | ビューア内で設定したモデル   | モデルを使用しない           | 使用している MCP クライアント          |
| API キーが必要 | はい                         | いいえ                       | いいえ（クライアントが管理）           |
| 操作方法       | ビューア内での会話           | スクリプトを書いて実行       | クライアントとの会話でツールを自動呼び出し |
| 適した用途     | アプリ内で現在の図面を直接処理 | 固定スクリプトのデバッグと繰り返し実行 | 既存の AI クライアントで図面ファイルを一括処理 |

3 つは同じ `cad.*` スクリプト API と同じ図面カーネルを共有しているため、スクリプトと操作の習慣を相互に利用できます。

## よくある質問

| 現象                                             | 原因と対処                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 起動時にブラウザーが見つからないと表示される     | Chromium がインストールされていません。`npx playwright install chromium` を実行してください。`PLAYWRIGHT_BROWSER_CHANNEL=chrome` でシステムの Chrome を使用することもできます |
| クライアントに `cad` サーバーが表示されない      | 設定が反映されていないか、JSON に誤りがあります。クライアントを再起動し、クライアントの MCP ログを確認してください。Windows ではコマンドを `cmd /c npx …` に変更してみてください |
| 最初の呼び出しにとても時間がかかる               | 初回は Chromium のダウンロードと起動、図面の解析が必要です。以降の呼び出しはセッションを再利用するため、明らかに速くなります |
| しばらくすると図面が失われる                     | ヘッドレス セッションが自動的に終了して状態がクリアされました。`open_drawing` を再度呼び出すか、`CAD_MCP_IDLE_CLOSE_MS` を大きくしてください |
| スクリプトが `read_only` / 変更できないと報告する | 図面が `read` モードで開かれています。`open_drawing` で `mode: "write"` を指定して開き直してください           |
| スクリプトが `script_timeout` を報告する         | 照会やループが重すぎます。`cad.entities.count`、`cad.blocks.typeCounts` などの集計 API に変更し、絞り込み条件を狭めてください |
| スクリプトが `too_many_matches` を報告する       | 1 回のスナップショットが 500 エンティティを超えています。述語に種類、画層、領域の条件を追加してください         |
| スクリーンショットが表示されない                 | クライアントがツール結果の画像コンテンツに対応している必要があります。一部のクライアントは画像を折りたたんだり無視したりします |
| 保存したファイルが想定した場所にない             | 相対パスは MCP サーバー プロセスの作業ディレクトリが基準です。絶対パスに変更してください                       |
| `visible` を切り替えると図面がリセットされる     | セッションがブラウザーを再作成します。図面を開き直してから操作を続けてください                                   |

スクリプトの書き方については[スクリプト例](../script/examples)を、AI でスクリプトを書くコツについては[AI でスクリプトを作成](../script/write-with-ai)を参照してください。
