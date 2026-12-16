---
title: Server CAD MCP
---

# Server CAD MCP

`@mlightcad/cad-mcp-server` je server [MCP](https://modelcontextprotocol.io) (Model Context Protocol). Umožňuje AI klientům, které už používáte — Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy atd. — přímo otevírat, dotazovat, upravovat a exportovat místní CAD výkresy.

Na rozdíl od [CAD agenta](./agent) model neběží v prohlížeči a není třeba v prohlížeči konfigurovat model ani API klíč. cad-mcp-server dělá jen dvě věci: otevře výkres v místním Chromiu a spustí na výkresu skripty. Přemýšlení, psaní skriptů a kontrolu výsledků obstarává váš klient MCP.

## Proč existují jen dva nástroje

MCP se hodí pro propojení s agenty, ale ne pro zabalení každého kreslicího příkazu do samostatného nástroje. Seznam nástrojů jako `draw_line`, `draw_circle` nebo `set_entity_layer` by nikdy nebyl úplný, každý požadavek by zabíral velké množství tokenů a nedokázal by pokrýt jednorázové potřeby, jako „najdi na hladině odlehlé body mezi otvory pro šrouby a nahlas je“.

Proto cad-mcp-server používá návrh **skripty na prvním místě**:

- **Nástroje** se starají jen o životní cyklus: otevření výkresu a spuštění skriptu.
- **Skripty** skládají CAD API do dotazů, úprav a ověření.

Skripty používají stejné API `cad.*` jako panel skriptů v prohlížeči a CAD agent (viz [API skriptů](../script/api)), takže skript napsaný pro jedno z těchto míst lze beze změny použít v obou zbývajících.

## Jak to funguje

```mermaid
flowchart LR
  A["Klient MCP<br/>Claude Code / Cursor / WorkBuddy …"] -->|stdio| B["cad-mcp-server<br/>(Node)"]
  B -->|Playwright| C["Chromium<br/>bez okna nebo s viditelným oknem"]
  C --> D["cad-simple-viewer<br/>otevře a vykreslí výkres"]
  C --> E["cad-script-core<br/>spouští skripty cad.*"]
```

Chromium se spustí až při prvním volání nástroje, další volání znovu použijí stejnou relaci. Relace bez okna se po určité době nečinnosti automaticky zavře; viditelné okno zůstane otevřené, dokud proces serveru MCP neskončí.

## Předpoklady

- Node.js ≥ 20.
- Klient s podporou MCP (Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy, Windsurf, Cline atd.).
- Chromium používané Playwrightem.

Chromium spouští cad-mcp-server sám lokálně; slouží k vykreslení výkresu a ke spouštění skriptů `cad.*` a nesouvisí s nástroji pro prohlížení webu, které má AI klient — klient nedokáže otevřít váš výkres ve vlastním prohlížeči a volat CAD jádro. Při prvním spuštění se obvykle stáhne automaticky; pokud se zobrazí hlášení, že prohlížeč nebyl nalezen, nainstalujte jej ručně:

```bash
npx playwright install chromium
```

::: tip
Prohlížeč stačí nainstalovat jednou, poté jej všechny klienty MCP sdílejí.
:::

## Instalace

Projekt není třeba instalovat lokálně, npx jej při prvním spuštění stáhne a uloží do mezipaměti:

```bash
npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

Tento příkaz obvykle nemusíte spouštět ručně — stačí na něj nasměrovat konfiguraci klienta níže. Pokud potřebujete pevnou verzi, napište `@mlightcad/cad-mcp-server@1.8.6`.

## Konfigurace klienta MCP

Všichni klienti MCP podporující stdio používají stejnou strukturu JSON.

### Claude Code

```bash
claude mcp add cad -- npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

Můžete jej také zapsat do `.mcp.json` projektu:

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

Do `claude_desktop_config.json` přidejte stejnou konfiguraci:

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

### Codex

Do `~/.codex/config.toml` (ve Windows `%USERPROFILE%\.codex\config.toml`) přidejte:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

Pokud chcete okno prohlížeče zobrazovat již ve výchozím nastavení:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
env = { CAD_MCP_VISIBLE = "1" }
```

### Cursor

Zapište do `~/.cursor/mcp.json` (globálně) nebo do `.cursor/mcp.json` v projektu:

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

V nastavení MCP v WorkBuddy přidejte server typu **stdio**:

1. Otevřete nastavení MCP a zvolte přidání vlastního serveru (stdio / místní příkaz).
2. Jako název zadejte `cad`, jako příkaz `npx`.
3. Argumenty zadejte po řádcích `-y`, `--package=@mlightcad/cad-mcp-server`, `cad-mcp-server`.
4. Uložte a povolte server, poté otevřete novou relaci, aby se seznam nástrojů obnovil.

Pokud rozhraní umožňuje vložit JSON přímo, můžete použít také:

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

### Další klienti

Klienti jako Trae, Windsurf a Cline používají stejnou konfiguraci `mcpServers`, stačí ověřit, že klient podporuje servery typu **stdio**, a vyplnit `command` a `args`.

### Tip pro Windows

Pokud klient nedokáže spustit `npx` (ve Windows je `npx` ve skutečnosti skript `.cmd`), změňte příkaz na:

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

Odpovídající zápis v `config.toml` pro Codex:

```toml
[mcp_servers.cad]
command = "cmd"
args = ["/c", "npx", "-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

### Proměnné prostředí

| Proměnná                | Popis                                                                         |
| ----------------------- | ----------------------------------------------------------------------------- |
| `CAD_MCP_VISIBLE=1`     | Když nástroj nezadá `visible`, otevře se ve výchozím nastavení viditelné okno  |
| `CAD_MCP_IDLE_CLOSE_MS` | Po jaké době nečinnosti relace bez okna zavře prohlížeč, v ms, výchozí `30000` |

Například pokud mají všechna volání ve výchozím nastavení zobrazovat okno prohlížeče:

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

## Nástroje

### `open_drawing`

Otevře výkres v relaci nebo vytvoří nový prázdný výkres.

| Parametr  | Typ                  | Popis                                                                                          |
| --------- | -------------------- | ---------------------------------------------------------------------------------------------- |
| `path`    | `string` (volitelné) | Cesta k místnímu `.dxf` / `.dwg`, nebo adresa `http(s)`. Při vynechání se vytvoří prázdný výkres ze šablony ISO |
| `mode`    | `read` / `write`     | Způsob otevření. Při vynechání: s `path` je to `read`, bez `path` `write`                       |
| `visible` | `boolean` (volitelné) | Zda zobrazit okno prohlížeče, viz níže                                                        |

- Cesta může být absolutní, nebo relativní vzhledem k pracovnímu adresáři procesu serveru MCP. Skutečné umístění relativní cesty určuje klient, **doporučujeme používat absolutní cesty**.
- Úpravy a uložení výkresu vyžadují `write`; v režimu `read` může skript pouze dotazovat.
- Otevření velkého DWG vyžaduje čekání na dokončení parsování a vykreslení, první otevření může být pomalejší.

### `execute_cad_script`

Spustí tělo JavaScriptové funkce, která přistupuje k výkresu přes `cad.*`.

| Parametr  | Typ                  | Popis                                                                    |
| --------- | -------------------- | ------------------------------------------------------------------------ |
| `code`    | `string`             | Povinné. Tělo funkce; objekt `cad` používejte přímo jako v panelu skriptů |
| `intent`  | `string` (volitelné) | Krátký popis do 200 znaků, použije se jako název výsledku nástroje        |
| `visible` | `boolean` (volitelné) | Zda zobrazit okno prohlížeče, viz níže                                   |

Pravidla skriptů odpovídají [popisu funkce skriptů](../script/overview): skript běží v sandboxu přísného režimu, nemá přístup k `window`, `document`, `fetch` ani dalším API prohlížeče, výstup zapisuje pomocí `cad.log()` a návratová hodnota musí být serializovatelná do JSON.

- Pokud není otevřen žádný výkres, spuštění skriptu automaticky vytvoří nový prázdný výkres.
- Relace MCP dává skriptům větší rozpočet než prohlížeč: přibližně 600 sekund a 10 milionů kroků, aby se daly zpracovat velké výkresy.
- `cad.entities.where` / `inBlock` pořídí najednou snímek nejvýše 500 entit, při překročení vrátí `too_many_matches`. Pro počty použijte `cad.entities.count` nebo `cad.blocks.typeCounts`.
- Výsledek nástroje obsahuje pole `success`, `message`, `data` (návratová hodnota skriptu), `log`, `savedFiles` atd. Snímek z `cad.view.capturePreview` se vrátí jako obrazový obsah.

### Parametr `visible`

| Hodnota                | Chování                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `false` nebo vynecháno | Chromium bez okna; opakovaná volání sdílejí stejnou relaci, po 30 s nečinnosti se zavře       |
| `true`                 | Viditelné okno Chromia; zůstane otevřené, abyste mohli sledovat průběh operace               |

Pokud `visible` změníte až po spuštění relace, server prohlížeč znovu vytvoří a **resetuje stav výkresu**, proto je nutné znovu spustit `open_drawing`.

::: warning
Relace bez okna se po vypršení doby nečinnosti zavře a výkres se ztratí. Pokud mezi dvěma operacemi může uplynout více než 30 sekund, zvyšte `CAD_MCP_IDLE_CLOSE_MS` nebo na začátku každé úlohy znovu zavolejte `open_drawing`.
:::

## Typický postup

1. `open_drawing` otevře výkres (nebo vytvoří nový prázdný výkres). Když má uživatel operaci vidět, přidejte `visible: true`.
2. `execute_cad_script` dotazuje nebo upravuje výkres, v případě potřeby výsledek ověřte snímkem z `cad.view.capturePreview`.
3. Pokud potřebujete předat soubor, zavolejte ve skriptu `cad.file.saveDxf` / `cad.file.savePdf` / `cad.file.saveHtml`.

Soubory zapisuje na disk server MCP, umístění je relativní k pracovnímu adresáři procesu serveru, **doporučujeme předávat absolutní cesty**. Pole `savedFiles` ve výsledku nástroje uvádí absolutní cestu a počet bajtů; obsah souborů se modelu neodesílá.

## Příklady

Následující příklady ukazují, jak uživatel zadá požadavek přirozeným jazykem a jaké nástroje a skripty klient následně zavolá. Tyto skripty psát nemusíte, ale jejich znalost pomáhá posoudit, zda je výsledek podle očekávání.

### Příklad 1: Přehled výkresu

> Otevři `D:\drawings\plan.dwg`, spočítej entity podle typu, vypiš hladiny a výkres neupravuj.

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

Statistiky používají `typeCounts` místo snímání entit jednu po druhé, takže i u velkých výkresů se výsledek vrátí rychle.

### Příklad 2: Nový výkres, kreslení a vlastní kontrola

> Vytvoř nový výkres, nakresli desku 120×80, doprostřed kruhovou díru o poloměru 10, okótuj šířku desky a výsledek mi pošli jako snímek.

`open_drawing` (vynecháním `path` vytvoříte nový prázdný výkres):

```json
{ "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
let plateId
let holeId
cad.edit.transaction('Vytvořit desku', tx => {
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

`cad.measure.report` vrací, zda jednotlivé kontroly prošly; `capturePreview` zajistí, že klient dostane vykreslený PNG pro ověření.

### Příklad 3: Hromadná úprava podle hladiny a uložení jako jiný soubor

> Otevři `plan.dxf`, posuň víceřádkové texty na hladině „KÓTY“ o 1000 doprava a pak mi výkres ulož jako DXF pod jiným názvem.

`open_drawing`:

```json
{ "path": "D:/drawings/plan.dxf", "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
const ids = cad.entities
  .where(e => e.layer === 'KÓTY' && e.type === 'MText')
  .map(e => e.id)
cad.edit.transaction('Přesunout kóty', tx => {
  tx.move(ids, 1000, 0)
})
cad.file.saveDxf('D:/output/plan-out.dxf')
return { moved: ids.length }
```

Pole `savedFiles` ve výsledku nástroje klientovi sdělí, že soubor byl zapsán do `D:/output/plan-out.dxf`, a jeho velikost. Pokud počet shod může přesáhnout 500, nejprve zúžte filtr, abyste se vyhnuli `too_many_matches`.

### Příklad 4: Export do PDF a offline HTML

> Exportuj aktuální výkres do PDF a offline HTML a pak pořiď snímek celého výkresu.

`execute_cad_script`:

```javascript
cad.file.savePdf('D:/output/plan.pdf')
cad.file.saveHtml('D:/output/plan.html')
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return { exported: ['pdf', 'html'] }
```

`savePdf` ve výchozím nastavení exportuje všechna neprázdná rozvržení; pomocí voleb, jako je `{ path, colorMode: 'monochrome' }`, můžete přepnout na černobílý režim nebo exportovat jen modelový prostor. `saveHtml` využívá runtime prohlížeče dodávaný s runnerem a vytvoří jediný HTML soubor otevíratelný offline; pokud některá relace export do HTML nepodporuje, protokol skriptu uvede, že byl přeskočen.

## Rozdíly oproti funkcím AI v prohlížeči

| Položka             | CAD agent                                | Panel skriptů                          | Server CAD MCP                                     |
| ------------------- | ---------------------------------------- | -------------------------------------- | -------------------------------------------------- |
| Umístění modelu     | Model nakonfigurovaný v prohlížeči       | Model se nepoužívá                     | Váš klient MCP                                     |
| Vyžaduje API klíč   | Ano                                      | Ne                                     | Ne (spravuje jej klient)                           |
| Způsob interakce    | Konverzace v prohlížeči                  | Ručně psaný a spouštěný skript         | Konverzace v klientu, automatické volání nástrojů  |
| Vhodné pro          | Přímou práci s aktuálním výkresem v aplikaci | Ladění a opakované spouštění pevných skriptů | Hromadné zpracování souborů výkresů v existujícím AI klientu |

Všechny tři sdílejí stejné skriptovací API `cad.*` a stejné jádro výkresu, takže skripty i návyky při práci jsou přenositelné.

## Časté dotazy

| Projev                                            | Příčina a řešení                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Při spuštění se hlásí, že prohlížeč nebyl nalezen | Chromium není nainstalováno. Spusťte `npx playwright install chromium`; systémový Chrome lze použít pomocí `PLAYWRIGHT_BROWSER_CHANNEL=chrome` |
| Server `cad` se v klientu nezobrazuje             | Konfigurace se neprojevila nebo je JSON chybný. Restartujte klienta a zkontrolujte protokoly MCP v klientu; ve Windows zkuste příkaz změnit na `cmd /c npx …` |
| První volání je velmi pomalé                      | Je nutné poprvé stáhnout a spustit Chromium a parsovat výkres. Další volání sdílejí relaci a jsou výrazně rychlejší    |
| Po určité době nečinnosti se výkres ztratil       | Relace bez okna se automaticky zavřela a stav se vyčistil. Zavolejte znovu `open_drawing` nebo zvyšte `CAD_MCP_IDLE_CLOSE_MS` |
| Skript hlásí `read_only` / nelze upravovat        | Výkres je otevřen v režimu `read`. Otevřete jej znovu pomocí `open_drawing` s `mode: "write"`                          |
| Skript hlásí `script_timeout`                     | Dotaz nebo cyklus je příliš náročný. Použijte souhrnná rozhraní jako `cad.entities.count`, `cad.blocks.typeCounts` a zúžte filtr |
| Skript hlásí `too_many_matches`                   | Jeden snímek obsahuje více než 500 entit. Přidejte do predikátu podmínku typu, hladiny nebo oblasti                    |
| Snímek se nezobrazuje                             | Klient musí podporovat obrazový obsah ve výsledku nástroje. Někteří klienti obrázky sbalí nebo ignorují                |
| Uložený soubor není v očekávaném umístění         | Relativní cesty se vztahují k pracovnímu adresáři procesu serveru MCP. Použijte absolutní cesty                        |
| Po přepnutí `visible` se výkres resetoval         | Relace znovu vytvoří prohlížeč. Znovu otevřete výkres a pokračujte v práci                                             |

Další příklady skriptů najdete v části [Příklady skriptů](../script/examples), tipy pro psaní skriptů pomocí AI v části [Psaní skriptů pomocí AI](../script/write-with-ai).
