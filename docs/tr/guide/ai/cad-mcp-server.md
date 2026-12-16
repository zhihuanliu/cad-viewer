---
title: CAD MCP Sunucusu
---

# CAD MCP Sunucusu

`@mlightcad/cad-mcp-server` bir [MCP](https://modelcontextprotocol.io) (Model Context Protocol) sunucusudur. Zaten kullandığınız AI istemcilerinin — Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy vb. — yerel CAD çizimlerini doğrudan açmasını, sorgulamasını, değiştirmesini ve dışa aktarmasını sağlar.

[CAD Ajanı](./agent) sayfasından farklı olarak model görüntüleyici içinde çalışmaz ve görüntüleyicide model ya da API anahtarı yapılandırmanız gerekmez. cad-mcp-server yalnızca iki iş yapar: çizimi yerel Chromium içinde açmak ve çizim üzerinde betik çalıştırmak. Düşünme, betik yazma ve sonuçları denetleme işlerini MCP istemciniz yapar.

## Neden yalnızca iki araç

MCP, ajanları bağlamak için uygundur; ancak her çizim komutunu bir araca sarmak için uygun değildir. `draw_line`, `draw_circle`, `set_entity_layer` gibi araçların listesi hiçbir zaman tamamlanmaz, her istek çok sayıda token tüketir ve "katmanlara göre cıvata deliklerindeki aykırı noktaları bulup raporla" gibi tek seferlik gereksinimleri karşılayamaz.

Bu nedenle cad-mcp-server **betik öncelikli** bir tasarım kullanır:

- **Araçlar** yalnızca yaşam döngüsünden sorumludur: çizimi açmak ve betik çalıştırmak.
- **Betikler** CAD API'sini sorgulama, değiştirme ve doğrulama işlemlerine dönüştürmekten sorumludur.

Betikler, görüntüleyicideki betik paneli ve CAD Ajanı ile aynı `cad.*` API'sini kullanır ([Betik API'si](../script/api) sayfasına bakın); bu nedenle bu üç yerden birinde yazdığınız betiği diğer ikisinde de olduğu gibi kullanabilirsiniz.

## Nasıl çalışır

```mermaid
flowchart LR
  A["MCP istemcisi<br/>Claude Code / Cursor / WorkBuddy …"] -->|stdio| B["cad-mcp-server<br/>(Node)"]
  B -->|Playwright| C["Chromium<br/>arayüzsüz veya görünür pencere"]
  C --> D["cad-simple-viewer<br/>çizimi açar ve işler"]
  C --> E["cad-script-core<br/>cad.* betiklerini çalıştırır"]
```

Chromium ilk araç çağrısında başlatılır; sonraki çağrılar aynı oturumu yeniden kullanır. Arayüzsüz oturum bir süre boşta kaldıktan sonra otomatik olarak kapanır; görünür pencere ise MCP sunucusu işlemi sonlanana kadar açık kalır.

## Ön koşullar

- Node.js ≥ 20.
- MCP destekleyen bir istemci (Claude Code, Claude Desktop, Codex, Cursor, Trae, WorkBuddy, Windsurf, Cline vb.).
- Playwright'ın kullandığı Chromium.

Chromium'u cad-mcp-server, çizimi işlemek ve `cad.*` betiklerini çalıştırmak için yerel olarak kendisi başlatır; bu, AI istemcisinin kendi web tarama araçlarıyla ilgili değildir — istemci kendi tarayıcısını kullanarak çiziminizi açıp CAD çekirdeğini çağıramaz. İlk çalıştırmada genellikle otomatik olarak indirilir; tarayıcı bulunamadı uyarısı alırsanız bir kez elle kurun:

```bash
npx playwright install chromium
```

::: tip
Tarayıcıyı yalnızca bir kez kurmanız gerekir; sonrasında tüm MCP istemcileri bu Chromium'u paylaşır.
:::

## Kurulum

Projeyi yerel olarak kurmanız gerekmez; npx paketi ilk çalıştırmada indirir ve önbelleğe alır:

```bash
npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

Bu komutu genellikle elle çalıştırmanız gerekmez — aşağıdaki istemci yapılandırmasını bu komuta yönlendirmeniz yeterlidir. Sürümü sabitlemek için `@mlightcad/cad-mcp-server@1.8.6` şeklinde yazın.

## MCP istemcisini yapılandırma

stdio destekleyen tüm MCP istemcileri aynı JSON yapısını kullanır.

### Claude Code

```bash
claude mcp add cad -- npx -y --package=@mlightcad/cad-mcp-server cad-mcp-server
```

Bunu projenin `.mcp.json` dosyasına da yazabilirsiniz:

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

Aynı yapılandırmayı `claude_desktop_config.json` dosyasına ekleyin:

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

### Codex

`~/.codex/config.toml` (Windows'ta `%USERPROFILE%\.codex\config.toml`) dosyasına ekleyin:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

Tarayıcı penceresinin varsayılan olarak görünmesini istiyorsanız:

```toml
[mcp_servers.cad]
command = "npx"
args = ["-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
env = { CAD_MCP_VISIBLE = "1" }
```

### Cursor

`~/.cursor/mcp.json` (genel) veya proje altındaki `.cursor/mcp.json` dosyasına yazın:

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

WorkBuddy'nin MCP ayarlarında bir **stdio** sunucusu ekleyin:

1. MCP ayarlarını açın ve özel sunucu eklemeyi (stdio / yerel komut) seçin.
2. Ad alanına `cad`, komut alanına `npx` yazın.
3. Bağımsız değişkenleri satır satır girin: `-y`, `--package=@mlightcad/cad-mcp-server`, `cad-mcp-server`.
4. Sunucuyu kaydedip etkinleştirin, ardından araç listesinin yenilenmesi için yeni bir oturum açın.

Arayüz JSON'u doğrudan yapıştırmayı destekliyorsa şunu da kullanabilirsiniz:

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

### Diğer istemciler

Trae, Windsurf, Cline gibi istemciler aynı `mcpServers` yapılandırmasını kullanır; istemcinin **stdio** türünde sunucuları desteklediğini doğrulayıp `command` ve `args` alanlarını doldurmanız yeterlidir.

### Windows notu

İstemci `npx` komutunu başlatamıyorsa (Windows'ta `npx` aslında bir `.cmd` betiğidir), komutu şu şekilde değiştirin:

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

Codex'in `config.toml` dosyasındaki karşılığı:

```toml
[mcp_servers.cad]
command = "cmd"
args = ["/c", "npx", "-y", "--package=@mlightcad/cad-mcp-server", "cad-mcp-server"]
```

### Ortam değişkenleri

| Değişken                | Açıklama                                                                        |
| ----------------------- | ------------------------------------------------------------------------------- |
| `CAD_MCP_VISIBLE=1`     | Araç `visible` belirtmediğinde varsayılan olarak görünür pencere açar           |
| `CAD_MCP_IDLE_CLOSE_MS` | Arayüzsüz oturumun kaç milisaniye boşta kaldıktan sonra kapanacağı, varsayılan `30000` |

Örneğin tüm çağrılarda tarayıcı penceresinin varsayılan olarak görünmesini sağlamak için:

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

## Araçlar

### `open_drawing`

Oturumda bir çizim açar veya yeni boş bir çizim oluşturur.

| Parametre | Tür               | Açıklama                                                                                   |
| --------- | ----------------- | ------------------------------------------------------------------------------------------ |
| `path`    | `string` (isteğe bağlı) | Yerel `.dxf` / `.dwg` yolu veya `http(s)` adresi. Belirtilmezse boş bir ISO şablon çizimi oluşturulur |
| `mode`    | `read` / `write`  | Açma modu. Belirtilmezse: `path` varsa `read`, `path` yoksa `write`                          |
| `visible` | `boolean` (isteğe bağlı) | Tarayıcı penceresinin gösterilip gösterilmeyeceği, aşağıya bakın                      |

- Yol, mutlak bir yol olabileceği gibi MCP sunucusu işleminin çalışma dizinine göreli bir yol da olabilir. Göreli yolların gerçek konumu istemciye bağlıdır; **mutlak yol kullanmanız önerilir**.
- Çizimi değiştirip kaydetmek için `write` modu gerekir; `read` modunda betikler yalnızca sorgulama yapabilir.
- Büyük DWG dosyalarını açmak, ayrıştırma ve işlemenin tamamlanmasını beklemeyi gerektirir; ilk açma yavaş olabilir.

### `execute_cad_script`

Çizime `cad.*` üzerinden erişen bir JavaScript işlev gövdesi çalıştırır.

| Parametre | Tür               | Açıklama                                                                    |
| --------- | ----------------- | --------------------------------------------------------------------------- |
| `code`    | `string`          | Zorunlu. İşlev gövdesi; `cad` nesnesini betik panelindeki gibi doğrudan kullanın |
| `intent`  | `string` (isteğe bağlı) | Araç sonucu başlığında kullanılan, en fazla 200 karakterlik kısa açıklama |
| `visible` | `boolean` (isteğe bağlı) | Tarayıcı penceresinin gösterilip gösterilmeyeceği, aşağıya bakın       |

Betik kuralları [Betik Özelliği Açıklaması](../script/overview) ile aynıdır: betikler katı moddaki bir korumalı alanda çalışır, `window`, `document`, `fetch` gibi tarayıcı API'lerine erişemez, çıktı için `cad.log()` kullanır ve dönüş değeri JSON ile serileştirilebilir olmalıdır.

- Henüz hiçbir çizim açılmadıysa betik çalıştırıldığında otomatik olarak boş bir çizim oluşturulur.
- MCP oturumu betiklere görüntüleyicidekinden daha geniş bir bütçe tanır: büyük çizimlerle çalışabilmek için yaklaşık 600 saniye ve 10 milyon tick.
- `cad.entities.where` / `inBlock` tek çağrıda en fazla 500 nesneyi anlık görüntü olarak alır; bu sınır aşılırsa `too_many_matches` hatası döner. Sayım için `cad.entities.count` veya `cad.blocks.typeCounts` kullanın.
- Araç sonucu `success`, `message`, `data` (betiğin dönüş değeri), `log`, `savedFiles` gibi alanlar içerir. `cad.view.capturePreview` ile alınan ekran görüntüsü de görsel içerik olarak döner.

### `visible` parametresi

| Değer                  | Davranış                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `false` veya belirtilmemiş | Arayüzsüz Chromium; birden çok çağrı aynı oturumu kullanır ve 30 saniye boşta kaldıktan sonra otomatik kapanır |
| `true`                 | Görünür Chromium penceresi; işlem sürecini izleyebilmek için açık kalır                      |

Oturum başladıktan sonra `visible` değerini değiştirirseniz sunucu tarayıcıyı yeniden oluşturur ve **çizim durumunu sıfırlar**; `open_drawing` komutunu yeniden çalıştırmanız gerekir.

::: warning
Arayüzsüz oturum boşta kalma süresi dolduğunda kapanır ve çizim de onunla birlikte kaybolur. İki işlem arasındaki süre 30 saniyeyi aşabilecekse `CAD_MCP_IDLE_CLOSE_MS` değerini büyütebilir veya her görevin başında `open_drawing` komutunu yeniden çağırabilirsiniz.
:::

## Tipik akış

1. `open_drawing` ile çizimi açın (veya boş bir çizim oluşturun). Kullanıcının görmesi gerekiyorsa `visible: true` ekleyin.
2. `execute_cad_script` ile çizimi sorgulayın veya değiştirin; gerekirse `cad.view.capturePreview` ile ekran görüntüsü alıp doğrulayın.
3. Bir dosya teslim etmeniz gerekiyorsa betikte `cad.file.saveDxf` / `cad.file.savePdf` / `cad.file.saveHtml` çağırın.

Dosyaları MCP sunucusu diske yazar; yazma konumu sunucu işleminin çalışma dizinine göre belirlenir, **mutlak yol vermeniz önerilir**. Araç sonucundaki `savedFiles` mutlak yolu ve bayt cinsinden boyutu verir; dosya içeriği modele gönderilmez.

## Örnekler

Aşağıdaki örnekler, kullanıcının gereksinimini doğal dille nasıl ifade ettiğini ve istemcinin ardından hangi araçları ve betikleri çağırdığını gösterir. Bu betikleri kendiniz yazmanız gerekmez, ancak bunları anlamak sonuçların beklentinizle örtüşüp örtüşmediğini değerlendirmenize yardımcı olur.

### Örnek 1: Bir çizime genel bakış

> `D:\drawings\plan.dwg` dosyasını aç, her nesne türünün sayısını hesapla, katmanları listele ve çizimde değişiklik yapma.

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

Sayımda nesneleri tek tek anlık görüntülemek yerine `typeCounts` kullanılır; böylece büyük çizimlerde de hızlı yanıt alınır.

### Örnek 2: Yeni çizim oluşturma, çizme ve kendi kendini doğrulama

> Yeni bir çizim oluştur, 120×80 boyutunda bir plaka çiz, ortasına yarıçapı 10 olan bir delik aç, plaka genişliğini ölçülendir ve ardından sonucun ekran görüntüsünü bana ver.

`open_drawing` (`path` belirtilmezse boş bir çizim oluşturulur):

```json
{ "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
let plateId
let holeId
cad.edit.transaction('Plaka oluştur', tx => {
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

`cad.measure.report` her kontrolün geçip geçmediğini döndürür; `capturePreview` istemcinin doğrulama için işlenmiş bir PNG almasını sağlar.

### Örnek 3: Katmana göre toplu değişiklik ve farklı kaydetme

> `plan.dxf` dosyasını aç, "ÖLÇÜ" katmanındaki çok satırlı metinleri 1000 birim sağa taşı ve ardından DXF olarak farklı kaydet.

`open_drawing`:

```json
{ "path": "D:/drawings/plan.dxf", "mode": "write", "visible": true }
```

`execute_cad_script`:

```javascript
const ids = cad.entities
  .where(e => e.layer === 'ÖLÇÜ' && e.type === 'MText')
  .map(e => e.id)
cad.edit.transaction('Ölçüleri taşı', tx => {
  tx.move(ids, 1000, 0)
})
cad.file.saveDxf('D:/output/plan-out.dxf')
return { moved: ids.length }
```

Araç sonucundaki `savedFiles`, istemciye dosyanın `D:/output/plan-out.dxf` konumuna ve hangi boyutta yazıldığını bildirir. Eşleşme sayısı 500'ü aşabilecekse `too_many_matches` hatasından kaçınmak için filtre koşullarını daraltın.

### Örnek 4: PDF ve çevrimdışı HTML dışa aktarma

> Geçerli çizimi PDF ve çevrimdışı HTML olarak dışa aktar, ardından tüm çizimin bir önizleme görüntüsünü al.

`execute_cad_script`:

```javascript
cad.file.savePdf('D:/output/plan.pdf')
cad.file.saveHtml('D:/output/plan.html')
cad.view.zoomExtents()
cad.view.capturePreview({ longSide: 1600 })
return { exported: ['pdf', 'html'] }
```

`savePdf` varsayılan olarak boş olmayan tüm yerleşimleri dışa aktarır; `{ path, colorMode: 'monochrome' }` gibi seçeneklerle çıktıyı siyah-beyaza çevirebilir veya yalnızca model alanını dışa aktarabilirsiniz. `saveHtml`, çevrimdışı açılabilen tek dosyalık HTML üretmek için runner'ın kendi görüntüleyici çalışma zamanına dayanır; bir oturumda HTML dışa aktarma yeteneği yoksa betik günlüğü bunun atlandığını bildirir.

## Görüntüleyicideki AI özellikleriyle farkları

| Öğe              | CAD Ajanı                                      | Betik paneli                        | CAD MCP Sunucusu                              |
| ---------------- | ---------------------------------------------- | ----------------------------------- | --------------------------------------------- |
| Model konumu     | Görüntüleyicide yapılandırılan model           | Model kullanmaz                     | MCP istemciniz                                |
| API anahtarı     | Gerekir                                        | Gerekmez                            | Gerekmez (istemci yönetir)                    |
| Etkileşim biçimi | Görüntüleyici içinde sohbet                    | Betiği elle yazıp çalıştırma        | İstemci içinde sohbet, araçların otomatik çağrılması |
| Uygun olduğu durum | Uygulama içinde geçerli çizim üzerinde doğrudan çalışma | Sabit betikleri hata ayıklama ve yinelenen çalıştırma | Mevcut AI istemcisinde çizim dosyalarını toplu işleme |

Üçü de aynı `cad.*` betik API'sini ve aynı çizim çekirdeğini kullanır; bu nedenle betikler ve kullanım alışkanlıkları birbirleriyle uyumludur.

## Sık sorulan sorular

| Belirti                                                     | Neden ve çözüm                                                                                                                                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Başlatırken tarayıcı bulunamadı hatası                       | Chromium kurulmamış. `npx playwright install chromium` komutunu çalıştırın; sistem Chrome'unu kullanmak için `PLAYWRIGHT_BROWSER_CHANNEL=chrome` ayarlayabilirsiniz |
| İstemcide `cad` sunucusu görünmüyor                          | Yapılandırma etkin değil veya JSON hatalı. İstemciyi yeniden başlatın ve istemcinin MCP günlüklerini kontrol edin; Windows'ta komutu `cmd /c npx …` olarak değiştirmeyi deneyin |
| İlk çağrı çok yavaş                                         | Chromium'un ilk kez indirilip başlatılması ve çizimin ayrıştırılması gerekir. Sonraki çağrılar oturumu yeniden kullandığı için belirgin biçimde hızlanır         |
| Bir süre boşta kaldıktan sonra çizim kayboluyor              | Arayüzsüz oturum otomatik olarak kapanmış ve durumu temizlemiş. `open_drawing` komutunu yeniden çağırın veya `CAD_MCP_IDLE_CLOSE_MS` değerini büyütün            |
| Betik `read_only` hatası veriyor / değişiklik yapamıyor        | Çizim `read` modunda açılmış. `open_drawing` ile `mode: "write"` kullanarak yeniden açın                                                                          |
| Betik `script_timeout` hatası veriyor                        | Sorgu veya döngü çok ağır. `cad.entities.count`, `cad.blocks.typeCounts` gibi özet API'lere geçin ve filtre koşullarını daraltın                                   |
| Betik `too_many_matches` hatası veriyor                      | Tek seferde 500'den fazla nesne anlık görüntüleniyor. Yükleme koşuluna tür, katman veya bölge koşulu ekleyin                                                      |
| Ekran görüntüsü görünmüyor                                   | İstemcinin araç sonucundaki görsel içeriği desteklemesi gerekir. Bazı istemciler görselleri daraltır veya yok sayar                                                |
| Kaydedilen dosya beklenen konumda değil                      | Göreli yollar MCP sunucusu işleminin çalışma dizinini temel alır. Mutlak yol kullanın                                                                             |
| `visible` değiştirildikten sonra çizim sıfırlanıyor           | Oturum tarayıcıyı yeniden oluşturur. Çizimi yeniden açıp işleme devam edin                                                                                        |

Betik yazımıyla ilgili daha fazla örnek için [Betik Örnekleri](../script/examples), yapay zekâ ile betik yazma ipuçları için [Yapay Zekâ ile Betik Yazma](../script/write-with-ai) sayfalarına bakın.
