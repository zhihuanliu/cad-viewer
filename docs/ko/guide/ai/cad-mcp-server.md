---
title: CAD MCP 서버
---

# CAD MCP 서버

`@mlightcad/cad-mcp-server`는 [MCP](https://modelcontextprotocol.io)(Model Context Protocol) 서버입니다. 이미 사용하고 있는 AI 클라이언트(Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy 등)에서 로컬 CAD 도면을 직접 열고, 조회하고, 수정하고, 내보낼 수 있게 해 줍니다.

[CAD 에이전트](./agent)와 달리 모델이 뷰어 안에서 실행되지 않으며, 뷰어에서 모델이나 API Key를 구성할 필요도 없습니다. cad-mcp-server는 두 가지 일만 합니다. 로컬 Chromium에서 도면을 여는 일과, 도면에서 스크립트를 실행하는 일입니다. 사고, 스크립트 작성, 결과 확인은 모두 사용자의 MCP 클라이언트가 담당합니다.

## 왜 도구가 두 개뿐인가

MCP는 에이전트를 연결하는 데는 적합하지만 모든 그리기 명령을 하나씩 도구로 감싸는 데는 적합하지 않습니다. `draw_line`, `draw_circle`, `set_entity_layer` 같은 도구 목록은 끝이 없고, 요청마다 많은 토큰을 차지하며, "도면층별로 볼트 구멍 가운데 이상치를 찾아 보고" 같은 일회성 요구도 처리할 수 없습니다.

그래서 cad-mcp-server는 **스크립트 우선** 설계를 채택합니다:

- **도구**는 수명 주기만 담당합니다: 도면 열기, 스크립트 실행.
- **스크립트**는 CAD API를 조회, 수정, 검증으로 조합합니다.

스크립트는 뷰어의 스크립트 패널, CAD 에이전트와 동일한 `cad.*` API를 사용하므로([스크립트 API](../script/api) 참고) 한 곳에서 작성한 스크립트를 나머지 두 곳에서도 그대로 쓸 수 있습니다.

## 작동 방식

```mermaid
flowchart LR
  A["MCP 클라이언트<br/>Claude Code / Cursor / WorkBuddy …"] -->|stdio| B["cad-mcp-server<br/>(Node)"]
  B -->|Playwright| C["Chromium<br/>헤드리스 또는 표시 창"]
  C --> D["cad-simple-viewer<br/>도면 열기 및 렌더링"]
  C --> E["cad-script-core<br/>cad.* 스크립트 실행"]
```

Chromium은 도구를 처음 호출할 때 비로소 시작되며, 이후 호출은 같은 세션을 재사용합니다. 헤드리스 세션은 일정 시간 유휴 상태가 되면 자동으로 닫히고, 표시 창은 MCP 서버 프로세스가 종료될 때까지 유지됩니다.

## 사전 요구 사항

- Node.js ≥ 20.
- MCP를 지원하는 클라이언트(Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy, Windsurf, Cline 등).
- Playwright가 사용하는 Chromium.

Chromium은 cad-mcp-server가 도면을 렌더링하고 `cad.*` 스크립트를 실행하기 위해 로컬에서 직접 시작하는 것으로, AI 클라이언트에 내장된 웹 브라우징 도구와는 무관합니다. 클라이언트는 자신의 브라우저로 도면을 열어 CAD 커널을 호출할 수 없습니다. 처음 실행할 때 보통 자동으로 다운로드되며, 브라우저를 찾을 수 없다는 안내가 나오면 한 번 직접 설치하십시오:

```bash
npx playwright install chromium
```

::: tip
브라우저는 한 번만 설치하면 되며, 이후 모든 MCP 클라이언트가 이 Chromium을 함께 사용합니다.
:::

## 설치

로컬에 프로젝트를 설치할 필요가 없으며, npx가 처음 실행할 때 가져와 캐시합니다:

```bash
npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

보통은 이 명령을 직접 실행할 필요가 없습니다. 아래 클라이언트 구성이 이 명령을 가리키게 하면 됩니다. 버전을 고정하려면 `@mlightcad/cad-mcp-server@1.8.6`처럼 작성하십시오.

## MCP 클라이언트 구성

stdio를 지원하는 모든 MCP 클라이언트는 동일한 JSON 구조를 사용합니다.

### Claude Code

```bash
claude mcp add cad -- npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

프로젝트의 `.mcp.json`에 작성할 수도 있습니다:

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

`claude_desktop_config.json`에 같은 구성을 추가합니다:

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

### Codex

`~/.codex/config.toml`(Windows는 `%USERPROFILE%\.codex\config.toml`)에 추가합니다:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

기본으로 브라우저 창을 표시하려면:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
env = { CAD_MCP_VISIBLE = "1" }
```

### Cursor

`~/.cursor/mcp.json`(전역) 또는 프로젝트 아래의 `.cursor/mcp.json`에 작성합니다:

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

WorkBuddy의 MCP 설정에서 **stdio** 서버를 추가합니다:

1. MCP 설정을 열고 사용자 정의 서버 추가(stdio / 로컬 명령)를 선택합니다.
2. 이름에 `cad`, 명령에 `npx`를 입력합니다.
3. 매개변수를 한 줄씩 `-y`, `--package=@mlightcad/cad-mcp-server`, `cad-mcp-server`로 입력합니다.
4. 서버를 저장하고 활성화한 다음 새 세션을 열어 도구 목록을 새로 고칩니다.

인터페이스에서 JSON을 직접 붙여넣을 수 있다면 다음을 사용해도 됩니다:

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

### 기타 클라이언트

Trae, Windsurf, Cline 등의 클라이언트도 같은 `mcpServers` 구성을 사용합니다. 클라이언트가 **stdio** 유형 서버를 지원하는지 확인하고 `command`와 `args`를 채워 넣으면 됩니다.

### Windows 참고 사항

클라이언트가 `npx`를 시작하지 못한다면(Windows에서 `npx`는 실제로 `.cmd` 스크립트입니다) 명령을 다음과 같이 바꾸십시오:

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

Codex의 `config.toml`에 해당하는 표기:

```toml
[mcp_servers.cad]
command = "cmd"
args = ["/c", "npx", "-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

### 환경 변수

| 변수                    | 설명                                                              |
| ----------------------- | ----------------------------------------------------------------- |
| `CAD_MCP_VISIBLE=1`     | 도구에서 `visible`을 지정하지 않았을 때 기본으로 표시 창을 엽니다 |
| `CAD_MCP_IDLE_CLOSE_MS` | 헤드리스 세션이 유휴 상태로 얼마나 지난 뒤 브라우저를 닫을지(밀리초), 기본값 `30000` |

예를 들어 모든 호출에서 기본으로 브라우저 창을 표시하려면:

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

## 도구

### `open_drawing`

세션에서 도면을 열거나 빈 도면을 새로 만듭니다.

| 매개변수  | 유형              | 설명                                                                        |
| --------- | ----------------- | --------------------------------------------------------------------------- |
| `path`    | `string`(선택)    | 로컬 `.dxf` / `.dwg` 경로 또는 `http(s)` 주소. 생략하면 빈 ISO 템플릿 도면을 새로 만듭니다 |
| `mode`    | `read` / `write`  | 열기 방식. 생략 시: `path`가 있으면 `read`, 없으면 `write`                  |
| `visible` | `boolean`(선택)   | 브라우저 창 표시 여부, 아래 참조                                            |

- 경로는 절대 경로일 수도 있고 MCP 서버 프로세스의 작업 디렉터리에 대한 상대 경로일 수도 있습니다. 상대 경로의 실제 위치는 클라이언트가 결정하므로 **절대 경로를 사용하는 것이 좋습니다**.
- `write`여야 도면을 수정하고 저장할 수 있으며, `read` 모드에서는 스크립트로 조회만 할 수 있습니다.
- 대형 DWG는 파싱과 렌더링이 끝날 때까지 기다려야 하므로 처음 열 때는 느릴 수 있습니다.

### `execute_cad_script`

`cad.*`로 도면에 접근하는 JavaScript 함수 본문을 실행합니다.

| 매개변수  | 유형              | 설명                                                          |
| --------- | ----------------- | ------------------------------------------------------------- |
| `code`    | `string`          | 필수. 함수 본문이며 스크립트 패널에서처럼 `cad`를 바로 사용합니다 |
| `intent`  | `string`(선택)    | 200자 이내의 간단한 설명으로, 도구 결과 제목에 사용됩니다     |
| `visible` | `boolean`(선택)   | 브라우저 창 표시 여부, 아래 참조                              |

스크립트 규칙은 [스크립트 기능 설명](../script/overview)과 동일합니다: 엄격 모드 샌드박스에서 실행되며 `window`, `document`, `fetch` 등 브라우저 API에 접근할 수 없고, 출력은 `cad.log()`를 사용하며 반환 값은 JSON으로 직렬화할 수 있어야 합니다.

- 아직 도면을 열지 않았다면 스크립트를 실행할 때 빈 도면이 자동으로 만들어집니다.
- MCP 세션은 뷰어 내부보다 스크립트 예산이 넉넉합니다: 약 600초와 1,000만 tick으로 대형 도면을 처리하기에 적합합니다.
- `cad.entities.where` / `inBlock`은 한 번에 최대 500개 엔티티를 스냅샷하며, 이를 넘으면 `too_many_matches` 오류가 발생합니다. 개수를 셀 때는 `cad.entities.count` 또는 `cad.blocks.typeCounts`를 사용하십시오.
- 도구 결과에는 `success`, `message`, `data`(스크립트 반환 값), `log`, `savedFiles` 등의 필드가 포함됩니다. `cad.view.capturePreview`의 스크린샷은 이미지 콘텐츠로 함께 반환됩니다.

### `visible` 매개변수

| 값              | 동작                                                              |
| --------------- | ----------------------------------------------------------------- |
| `false` 또는 생략 | 헤드리스 Chromium; 여러 번 호출해도 같은 세션을 재사용하며 30초 유휴 후 자동으로 닫힙니다 |
| `true`          | 표시되는 Chromium 창; 작업 과정을 지켜볼 수 있도록 열린 상태를 유지합니다 |

세션이 시작된 뒤에 `visible`을 바꾸면 서버가 브라우저를 다시 만들고 **도면 상태를 초기화**하므로 `open_drawing`을 다시 실행해야 합니다.

::: warning
헤드리스 세션은 유휴 시간이 초과되면 닫히고 도면도 함께 사라집니다. 두 작업 사이의 간격이 30초를 넘을 수 있다면 `CAD_MCP_IDLE_CLOSE_MS`를 늘리거나, 작업을 시작할 때마다 `open_drawing`을 다시 호출하십시오.
:::

## 일반적인 흐름

1. `open_drawing`으로 도면을 엽니다(또는 빈 도면을 새로 만듭니다). 사용자가 보아야 한다면 `visible: true`를 추가합니다.
2. `execute_cad_script`로 도면을 조회하거나 수정하고, 필요하면 `cad.view.capturePreview`로 스크린샷을 찍어 확인합니다.
3. 파일을 전달해야 할 때는 스크립트에서 `cad.file.saveDxf` / `cad.file.savePdf` / `cad.file.saveHtml`을 호출합니다.

파일은 MCP 서버가 디스크에 기록하며, 기록 위치는 서버 프로세스의 작업 디렉터리를 기준으로 합니다. **절대 경로를 전달하는 것이 좋습니다**. 도구 결과의 `savedFiles`에 절대 경로와 바이트 수가 표시되며, 파일 내용은 모델로 전송되지 않습니다.

## 예제

아래 예제는 사용자가 자연어로 요구 사항을 제시할 때 클라이언트가 이어서 호출하는 도구와 스크립트를 보여 줍니다. 이 스크립트를 직접 작성할 필요는 없지만, 알아 두면 결과가 기대에 맞는지 판단하는 데 도움이 됩니다.

### 예제 1: 도면 개요 파악

> `D:\drawings\plan.dwg`를 열고 유형별 엔티티 수를 세고 도면층을 나열해 주십시오. 도면은 수정하지 마십시오.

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

집계에는 엔티티를 하나씩 스냅샷하는 대신 `typeCounts`를 사용하므로 대형 도면에서도 빠르게 결과를 돌려받습니다.

### 예제 2: 새 도면 작성, 그리기, 자체 검사

> 새 도면을 만들고 120×80 판을 그린 다음 가운데에 반지름 10의 원형 구멍을 만들고, 판 폭을 표시한 뒤 결과를 스크린샷으로 보여 주십시오.

`open_drawing`(`path`를 생략하면 빈 도면을 새로 만듭니다):

```json
{ "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
let plateId
let holeId
cad.edit.transaction('판 생성', tx => {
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

`cad.measure.report`는 각 검사 항목의 통과 여부를 반환하고, `capturePreview`는 클라이언트가 결과를 대조할 수 있도록 렌더링된 PNG 한 장을 제공합니다.

### 예제 3: 도면층별 일괄 수정 후 다른 이름으로 저장

> `plan.dxf`를 열고 "치수" 도면층의 여러 줄 문자를 오른쪽으로 1000만큼 이동한 다음 DXF로 다른 이름으로 저장해 주십시오.

`open_drawing`:

```json
{ "path": "D:/drawings/plan.dxf", "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
const ids = cad.entities
  .where(e => e.layer === '치수' && e.type === 'MText')
  .map(e => e.id)
cad.edit.transaction('치수 이동', tx => {
  tx.move(ids, 1000, 0)
})
cad.file.saveDxf('D:/output/plan-out.dxf')
return { moved: ids.length }
```

도구 결과의 `savedFiles`는 파일이 `D:/output/plan-out.dxf`에 기록되었는지와 파일 크기를 클라이언트에 알려 줍니다. 일치하는 수가 500개를 넘을 수 있다면 먼저 필터 조건을 좁혀 `too_many_matches`를 피하십시오.

### 예제 4: PDF와 오프라인 HTML 내보내기

> 현재 도면을 PDF와 오프라인 HTML로 내보내고, 전체 도면 미리보기를 한 장 캡처해 주십시오.

`execute_cad_script`:

```javascript
cad.file.savePdf('D:/output/plan.pdf')
cad.file.saveHtml('D:/output/plan.html')
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return { exported: ['pdf', 'html'] }
```

`savePdf`는 기본으로 비어 있지 않은 모든 배치를 내보내며, `{ path, colorMode: 'monochrome' }` 같은 옵션으로 흑백으로 바꾸거나 모형 공간만 내보낼 수 있습니다. `saveHtml`은 runner에 내장된 뷰어 런타임을 사용해 오프라인에서 열 수 있는 단일 파일 HTML을 생성합니다. HTML 내보내기를 지원하지 않는 세션이라면 스크립트 로그에 건너뛰었다고 표시됩니다.

## 뷰어 내 AI 기능과의 차이

| 항목          | CAD 에이전트                   | 스크립트 패널                        | CAD MCP 서버                              |
| ------------- | ------------------------------ | ------------------------------------ | ----------------------------------------- |
| 모델 위치     | 뷰어에 구성된 모델             | 모델을 사용하지 않음                | 사용자의 MCP 클라이언트                   |
| API Key 필요  | 예                             | 아니요                               | 아니요(클라이언트가 관리)                 |
| 상호 작용     | 뷰어 내 대화                   | 스크립트를 직접 작성하고 실행        | 클라이언트 대화, 도구 자동 호출           |
| 적합한 상황   | 앱 안에서 현재 도면을 바로 처리 | 고정 스크립트 디버깅 및 반복 실행    | 이미 쓰고 있는 AI 클라이언트에서 도면 파일 일괄 처리 |

세 가지 모두 같은 `cad.*` 스크립트 API와 같은 도면 커널을 사용하므로 스크립트와 작업 방식이 서로 통합니다.

## 자주 묻는 질문

| 증상                                              | 원인 및 처리                                                                                                            |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 시작할 때 브라우저를 찾을 수 없다는 오류          | Chromium이 설치되지 않았습니다. `npx playwright install chromium`을 실행하십시오. `PLAYWRIGHT_BROWSER_CHANNEL=chrome`으로 시스템 Chrome을 사용할 수도 있습니다 |
| 클라이언트에 `cad` 서버가 표시되지 않음           | 구성이 적용되지 않았거나 JSON에 오류가 있습니다. 클라이언트를 재시작하고 MCP 로그를 확인하십시오. Windows에서는 명령을 `cmd /c npx …`로 바꿔 보십시오 |
| 첫 호출이 매우 느림                               | Chromium을 처음 다운로드해 시작하고 도면을 파싱해야 하기 때문입니다. 이후 호출은 세션을 재사용하므로 눈에 띄게 빨라집니다 |
| 유휴 상태가 한동안 이어지면 도면이 사라짐         | 헤드리스 세션이 자동으로 닫히고 상태가 지워졌습니다. `open_drawing`을 다시 호출하거나 `CAD_MCP_IDLE_CLOSE_MS`를 늘리십시오 |
| 스크립트가 `read_only` 오류를 내거나 수정할 수 없음 | 도면이 `read` 모드로 열렸습니다. `open_drawing`으로 `mode: "write"`로 다시 여십시오                                     |
| 스크립트가 `script_timeout` 오류를 냄             | 조회나 반복이 너무 무겁습니다. `cad.entities.count`, `cad.blocks.typeCounts` 같은 집계 인터페이스로 바꾸고 필터 조건을 좁히십시오 |
| 스크립트가 `too_many_matches` 오류를 냄           | 한 번의 스냅샷이 500개 엔티티를 초과했습니다. 조건자에 유형, 도면층 또는 영역 조건을 추가하십시오                        |
| 스크린샷이 보이지 않음                            | 클라이언트가 도구 결과의 이미지 콘텐츠를 지원해야 합니다. 일부 클라이언트는 이미지를 접거나 무시합니다                  |
| 저장한 파일이 예상 위치에 없음                    | 상대 경로는 MCP 서버 프로세스의 작업 디렉터리를 기준으로 합니다. 절대 경로를 사용하십시오                              |
| `visible`을 바꾼 뒤 도면이 초기화됨               | 세션에서 브라우저를 다시 만듭니다. 도면을 다시 연 후 계속 작업하십시오                                                  |

더 많은 스크립트 작성 방법은 [스크립트 예제](../script/examples)를, AI로 스크립트를 작성하는 요령은 [AI로 스크립트 작성](../script/write-with-ai)을 참고하십시오.
