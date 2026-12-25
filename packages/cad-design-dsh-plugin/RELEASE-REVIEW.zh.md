# 二维 CAD 图纸智能体上线审查

2026-12-21 · `@local/et-dsh-plugin@1.8.10-preview.8` · **供隔离验收，正式发布待现场确认。**

本批只使用 preview.8。保留旧包用于回滚，同一用户只启用一个版本。交付目录有《二维 CAD 图纸智能体使用手册》、`verification.json` 和 `FONT-SOURCES.zh.md`。插件源码目录中的 `handbook/CAD-DESIGNER-HANDBOOK.zh.md` 可随项目维护。

## 画框后失败的根因

1. 食堂样图 `canteen.dwg` 可以显示。松开鼠标后生成全图 DXF 快照时，内部数据库版本是 AC1014，遇到了仅保存 SAB 二进制几何的 REGION。旧格式需要 SAT 文本，序列化报错 `Cannot write a SAB-only REGION to DXF; SAT text is required`。只有检测到这种几何且原导出版本过低，插件才将快照提升到 AC1027，使用 ACDSDATA。普通旧版 DXF 沿用原路径。检查包括块定义，样图 161 份几何按图元编号逐一比对。
2. 同一张图的 522 个 XRECORD 坐标曾被写成 `[object Object]`，导致 Python 读图失败。导出期间按组码拆成数值坐标，退出时恢复原始记录。上述转换都在插件侧完成。
3. 块 `4424` 和 `AVE_GLOBAL` 为空，导致 72 个插入对象没有有效边界。只读查询报告 `partial` 和 `unlocatedCount`，直接查到此类对象时显示边界不可用。不要把已定位对象数作为完整统计值。测量和改图遇到无效几何仍须拒绝。
4. 此前矩形查询得到 1,589 个对象，切分后只有 1,587 个。按编号定位到 `9FEA5` 三维实体和 `9FF5A` 设备块，后者包含 14 个实体。带 ACDSDATA 的快照由宿主从同一份快照补齐可用边界，切分时连同块依赖一起复制。模型不能提交边界文件。已增加重开 DXF、核对实体与检查审计错误的回归。
5. 连续引用还会遇到聊天框短暂夺取焦点、源文件对应历史版本、原位保存后摘要未刷新等问题。分别按下面的交互规则处理。两个进程同一时刻切图会争用输出目录，现用系统原子创建独立目录，并以固定时钟复现验证。

## 设计师看到的版本

| 操作                                                    | 设计师应当看到什么                 | 可执行的动作                                                 |
| ------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------ |
| 版本库已保存 V2，再打开内容仍是 V1 的工作区原文件并框选 | 核实内容后显示 V1、只读引用和框号  | 查询、测量、导出副本。要改图，点“编辑最新版”并在 V2 重新框选 |
| 图纸有未保存的修改                                      | 引用保留基线版本和草稿标记         | 按发送时的快照分析。后续编辑会使旧的可编辑任务失效           |
| 在同一快照连续引用                                      | 每个点、框有单独编号               | 发送前可移除。不同任务、图纸、版本或快照须分开发送           |
| 文件被外部替换，内容不匹配任何历史版本                  | 提示重新打开或选择历史版本         | 停止引用，不自动绑定最新版。外部导入的新图用独立路径打开     |
| 请求移动或绘制                                          | 模型核对图元与范围，模拟后提交方案 | 设计师审核、应用、保存。提交方案本身不会推进版本             |

根因是工作区路径只标识文件位置。另存版本会推进版本库，原路径仍可保留旧内容。只读引用按原文件字节核对，优先最新匹配，找不到再查历史。内容完全相同的多次保存无法仅靠字节确定最初的保存序号。发送给模型的 DXF 快照另有指纹，清单中的 fingerprint 对应该快照。旧引用不会用于覆盖新版本。

## 对话验收

1. 打开图纸，点“引用到对话”，拖框并发送“量一下 1 号框内最长直线，只报结果和图纸单位”。应先读取本轮上下文，核对版本及单位后查询、测量。单位未知时保留图纸单位。
2. 重新框选并发送“把 1 号框单独导出为 DXF，保留原图”。主智能体按 rectangles 选中 quoteId，一次授权后在本人工作区创建独立的 `cad-split-*/`。验收 DXF 可重开、PNG 可读、`split_manifest.json` 的版本、指纹和框坐标一致。拒绝授权时不得产生结果。点引用和过期引用都不能冒充矩形。
3. 发送整图引用并要求“先统计带平面图字样的图框，告诉我数量和尺寸”。确认关键词、数量、尺寸后，用同一图纸重新附上当前引用再执行。查询上下文只对本轮有效。多框请逐框串行切分。未知目标不能默认扩大到整图。
4. 在最新版中框选并要求“将框内对象沿 X 正向移动 500，先给我方案”。分别验收拒绝、应用、撤销和另存新版。换用户、撤权、换图、切换版本和并发请求均须验证。以工具实际返回为准，禁止模型自行宣称已保存。

**能力边界**　切分读取模型空间 DXF 快照。DWG 转换可能有损，文字和块可能按中心保留，跨边界实体不保证逐段裁切。需检查清单边界统计和中文预览。快照上限 64 MiB，同一 Host 每次执行一个切分进程，180 秒超时。输出至多 128 张子图、3 张抽样预览，发布前检查合计 256 MiB。Flash 的 256 MiB 临时盘还要容纳输入、缓存和中间产物，大图可能先耗尽临时盘。超限需缩小范围，不能承诺大图全部可切。

## 切换图纸与版本回归

- 框选过程中，上一条引用写入聊天框可能短暂转移焦点。插件会在浏览器处理完此次焦点切换后检查画布焦点。已验证回到画布后缩放、拖框和连续引用。真正离开页面仍取消未完成的手势。
- 201 个对象的底图上新增一条线并框选。模拟切换图纸时目标文件返回 HTTP 503，原画布的 202 个对象和保存按钮仍在。新图成功打开后释放工作副本，返回选择恢复得到 202 个对象，放弃恢复得到 201 个对象。
- 原地保存曾沿用旧版文件摘要。现在保存 V2 后重新框选，引用中的源文件摘要与下载的 V2 完全一致。任务快照摘要单独用于核对本次模型输入。
- 引用会临时创建草稿。未修改的会话结束后重新参与预览缓存清理。打开三张新图后，原先被引用的已保存文档已从查看器会话列表释放。此上限不包含仍有选择、测量、批注或编辑状态的文档。

## 安装物与版本纪律

- 唯一交付包为 `local-et-dsh-plugin-1.8.10-preview.8-universal.tgz`，SHA-256 为 `e51598454f8917966d756f16e1e29399b4849813e0deaffc17be19606f12cd2e`。原生与 Flash 共用。当前 Flash 版本下实测成员包摘要为 `2aa24b510fe6e6563d0d3a9a8c9fa5760ac202b2dd363e9063d58cb01a800cae`，成员包经过组装，摘要与上传包不同。
- 工作区的 29 份源码清单统一为 1.8.8。修正了私有包 cad-flow 原来的 1.8.7 以及 et-dsh-plugin 原来的 1.8.9。私有插件交付时通过 `ET_CAD_CANDIDATE_VERSION` 单独设置候选号。用归档内部的版本、文件名和摘要三者核实安装物。禁止把开发链接或 `dist/package` 当作候选包，禁止同版本换包。正式发版要分配新版本，重新构建、验收、审批和记录摘要。
- 参考《Python插件开发图解》第 3、5 页和万悟 Flash 源码 b6e6451。本次测试的基础 Host 镜像有 Python 3.12，仍需补齐切图依赖。这里采用独立锁定环境。上传 tgz 本身不会安装 Python 依赖。Flash 仓库工作区另含 Windows 的路径、幂等发布及 profile 目录链接兼容修复。

### 工作区构建检查

`pnpm sync:versions` 已同步 25 份上游包清单中的依赖声明，`pnpm sync:versions:check` 已通过。工作区保留原来的依赖覆盖版本。该检查会提示跳过没有 package.json 的 vite-config 目录。图纸相关行为改动集中在插件内，未改开源查看器和渲染器的实现。当前工作区已包含更改。交付目录内的 `cad-workspace-dependencies.patch` 仅供其他基于 b8567bc5 的 CAD 仓库审查清单差异，安装插件时不使用。

Flash 基线为 b6e6451。交付的 `flash-b6e6451.patch` 供其他同基线检出目录审查。Windows 路径和目录链接按系统处理，npm 直接通过 Node 调用本机 CLI。目录被短时占用时只对 Windows 的 EPERM 或 EBUSY 做有限次退避，目标已经存在时只允许复用通过内容摘要比对的成员目录。普通构建目录不能跳过校验直接复用。权限测试保留 Linux 的 0600 检查。

### 原生 DSH

以下从本交付目录执行 PowerShell，使用独立测试 Profile，已安装 uv 和 Python 3.12。将 `$dshRepo` 指向已构建的 deepseek-harness 目录。保持安装路径长期可读，并让实际启动 Host 的进程继承解释器路径。

```powershell
$archive = Resolve-Path ./local-et-dsh-plugin-1.8.10-preview.8-universal.tgz
if ((Get-FileHash $archive).Hash -ne 'e51598454f8917966d756f16e1e29399b4849813e0deaffc17be19606f12cd2e') { throw 'Archive mismatch' }
$env:UV_PROJECT_ENVIRONMENT = Join-Path $env:LOCALAPPDATA 'ET-CAD/e5159845/python'
uv sync --project python --locked --no-dev --no-install-project --no-build --python 3.12
if ($LASTEXITCODE) { throw 'Runtime unavailable' }
$env:ET_CAD_PYTHON = Join-Path $env:UV_PROJECT_ENVIRONMENT 'Scripts/python.exe'
$stage = New-Item -ItemType Directory -Path (Join-Path $env:LOCALAPPDATA 'ET-CAD/e5159845/plugin') -ErrorAction Stop
tar -xzf $archive -C $stage.FullName
if ($LASTEXITCODE) { throw 'Unpack failed' }
$plugin = Join-Path $stage.FullName 'package'
node python/check-host.mjs $plugin
if ($LASTEXITCODE) { throw 'CAD runtime check failed' }
pnpm --dir $dshRepo dsh plugin --profile web add $plugin
pnpm --dir $dshRepo dsh plugin --profile web list
```

本机已安装的开发链接可能随工作区构建更新。验收要核对实际加载目录和归档摘要。切换前先停止相关回合，避免同时加载开发链接和候选包。

### 万悟 Flash

1. 从与平台同一发布批次的 `host-runtime` 镜像派生带切图环境的专用镜像。下例为 Linux 预发机命令，先将 `BASE` 设为已核实的基础镜像。构建阶段需能访问 uv 和锁定的 wheel，运行时按断网、只读根、非 root、临时盘不可执行验收。不要在会话中安装依赖。
2. Host 启动器只转发白名单变量。插件在 Linux 自动识别 `/opt/et-cad-python/bin/python`，离线检查会模拟自定义变量被过滤。此环境与系统 Python 隔离。
3. 检查通过后，调度器的 `WANWU_HOST_IMAGE_ID` 优先于 `WANWU_HOST_IMAGE`。记录旧值，使用验证过的新镜像 ID，在空闲测试账号重建 Host。单独替换网关镜像不会更新个人 Host。

```bash
set -eu
: "${BASE:?Set BASE to the verified Flash host image}"
archive=local-et-dsh-plugin-1.8.10-preview.8-universal.tgz
echo "e51598454f8917966d756f16e1e29399b4849813e0deaffc17be19606f12cd2e  $archive" | sha256sum -c -
image=wanwu-host-runtime:et-cad-e5159845
docker build --build-arg WANWU_HOST_IMAGE="$BASE" -t "$image" python
stage=$(mktemp -d)
tar -xzf "$archive" -C "$stage"
docker run --rm --read-only --network none --cap-drop ALL \
  --security-opt no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,nodev,size=268435456 \
  -v "$stage/package:/plugin:ro" -v "$PWD/python/check-host.mjs:/check-host.mjs:ro" \
  --entrypoint node "$image" /check-host.mjs /plugin
docker image inspect "$image" --format '{{.Id}}'
```

4. 在组织插件库预检 tgz，核对摘要、版本、侧栏扩展与所有工具。完成管理员审批、安装、成员授权和助理工具授权，绑定可用模型。读工具包括 `et_cad_get_context`、`et_cad_query`、`et_cad_measure`、`et_cad_capture`、`et_cad_validate`。写工具为 `et_cad_propose_changes`、`et_cad_split`。切分的 analyze 模式不落盘，但工具整体按写能力授权，平台只读会话可能禁止调用。
5. 插件随包注册 `et-cad-review` 和 `dxf-subdrawing-splitter`。需要模型主动读取技能时核对原生 `skill` 工具在该助理的可见性。组织资源库的 UUID 技能另有权限体系。切图工具直接执行包内脚本，不需要授予 Shell。建议助理指引如下。

> 收到图纸引用时先调用 et_cad_get_context，核对版本、单位和引用编号。用户要切图时参考 dxf-subdrawing-splitter，按框号调用 et_cad_split，整图先分析再确认。改图参考 et-cad-review，先校验再提交方案，由设计师确认。缺少权限、引用或运行时请明确报告，不要替换当前图纸或猜测工作区路径。

### 现场字体

核对 [СПДС](https://www.spds.ru/download/utilites/fonts.html)、[StadiaMark](https://stadiamark.com/SHX/) 和 [GOST Common](https://github.com/jonnyhyman/HDCS/blob/master/fonts/GOST%20Common.ttf) 样本后，已在本机测试 `cs_gost2304.shx`、`gost.shx`、`romrust.shx` 与 `gost_common.ttf`。同名样式和多行文字可能指向不同文件。授权覆盖服务端和浏览器后，再配置宿主可读的绝对目录 `ET_CAD_FONT_DIR`，或在 Linux 个人 Host 镜像提供 `/opt/et-cad-fonts`。重启 Host 生效。未通过大小及 SHA-256 校验的文件会被忽略。其他授权版本要先核实来源、更新白名单并重新测试。不要把字体文件写入通用包或共享 ZIP。

无现场字体时应能打开图纸、查看缺字列表与替代映射。有现场字体时核对四个文件均被实际加载，再由设计师和签发 PDF 对比字形、宽度、标高及换行。仅凭样式名和无缺字提示无法确认与最初出图电脑的文件逐字节一致。

## 预览和渲染专项

插件保持 CAD Viewer 原有的渲染质量和 Worker 模式，没有修改开源库。二维插件默认关闭方向立方体，尊重已有设置。右侧工具栏单独占位，常规高度的窗口给命令行预留一行。窄窗跟随宿主语言。已平移或放大的视图、图纸空间和编辑中的视图不自动回到全图。

| 检查                               | 优化前的复现                                         | 候选包对应代码的结果                                                                         |
| ---------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 打开完成信号                       | 文件读完就通知宿主，比首帧早 105–627 毫秒            | 按文档和打开操作序号等候首帧及遮罩解除。五张图均无提前通知，读取或转换不完整会显示提示       |
| 960 像素宽的窗口收至 420 像素      | 椅子图两侧各被裁掉约 88 像素，工具栏覆盖右侧 58 像素 | 扣除工具栏后，360 像素宽的绘图区内，图形横坐标为 16–344 像素                                 |
| 在另一张图中缩窄后切回填充图       | 缓存恢复只调整视口，旧缩放比例使左右各越界 229 像素  | 切回后横坐标为 16–344 像素，手动放大平移后的缩放和中心保持不变                               |
| 选择 10 个对象后滚轮缩放和中键拖动 | 确认栏出现 88 次子节点变更                           | 同一交互为 0 次，仅在需要时调整位置                                                          |
| 连续打开和切换                     | 已被取代的慢下载仍报打开成功，四张图全部常驻         | 过期下载返回取消。最多保留三张可释放的纯预览，有草稿、批注、测量、选择或事务的文档不强制关闭 |

### 复测数据

在插件目录分别执行 `pnpm test:preview`、`pnpm test:browser`。预览压力测试额外设 `ET_CAD_STRESS=1`。在本机 Chrome 软件渲染、回环网络和已校验字体环境里记录下表。首帧时间包含开图及等待绘制。本轮数据供定位瓶颈，不能直接换算为工作站帧率或服务承诺。

| 样图               | 场景图元数 |       首帧 |
| ------------------ | ---------: | ---------: |
| patient-chairs.dwg |         27 | 1,781 毫秒 |
| hatch.dxf          |         17 |   790 毫秒 |
| canteen.dwg        |     25,123 | 5,880 毫秒 |
| block-color.dxf    |         24 |   603 毫秒 |
| annotation.dxf     |          3 |   553 毫秒 |
| grid-100k.dxf      |    100,001 | 2,405 毫秒 |

中文样图含 TEXT 和 MTEXT，检查了轴线、标高 ±0.000 和门窗 1200×2100。食堂图一次滚轮缩放及八步中键平移耗时 983 毫秒，含自动化等待。该图另一次首帧实测 7,736 毫秒。密集填充在窄窗可能看似实心，应放大检查。合成直线图仅测试预览，未通过智能体处理十万以上对象。几何计算限制为 100,000 个模型空间对象，快照上限 64 MiB。

### 两种宿主的传输量

在插件仓库设置 `ET_RELEASE_BROWSER=1`、`ET_VERIFY_HOST=1` 和指向锁定环境的 `ET_CAD_PYTHON` 后执行 `node tests/verify-release.mjs <tgz>`。原生解包目录和 Flash 成员目录均使用真实归档，测试程序提供会话、路由和附件，Flash 路径还经过其 `proxyHttp`。在同一浏览器两次打开同一文件，以下为静态响应体字节数，不含图纸附件、响应头及额外校验请求。

| 场景                                   |   原生首次 | 原生再次 | Flash 首次 | Flash 再次 |
| -------------------------------------- | ---------: | -------: | ---------: | ---------: |
| patient-chairs.dwg，默认配置           | 12,598,517 |        0 | 13,915,276 |  6,288,468 |
| canteen.dwg，四份现场字体，延迟 5.5 秒 | 13,568,745 |   39,305 | 14,836,296 |  6,266,263 |

仅带内容指纹的静态资源长期缓存，附件和清单不缓存。原生第二次返回 0 字节时仍可有条件请求。Flash 网关保持 `private, no-store`。一个文字工作线程预先填充渲染器的 IndexedDB 字体缓存，其他线程复用，保留四个工作线程。故意延迟 hztxt.shx 响应时两种宿主各只传输一次 simsun.woff 和 hztxt.shx。禁用缓存、私密模式、等待超过 30 秒时可能再次请求。

## 验收记录与放行条件

- 插件 87 项回归全部通过。类型、格式、ESLint 和工作区依赖版本检查通过。浏览器检查切换、恢复、引用和保存，真实样图的两种包布局均完成拖框、查询、切图、预览和 DXF 重开。快照为 13,918,856 字节，重开均有 1,589 个模型对象。设备块 14 个实体与独立三维实体的 SAB 数据均存在，`ezdxf` 审计无错误。
- 原生 DSH 0.3.0-rc.2 的独立 Profile 已验证安装、列出和移除。Flash 已使用真实预检、成员组装及 SkillRegistry 核对七个工具和两个技能，验证重复安装、拒绝异常摘要、拒绝未登录请求以及经认证后的脚本、WASM 和字体文件。Python 3.12 使用随附锁文件，包含 ezdxf 1.4.5、matplotlib 3.11.2。
- 本地 [Qwen3 1.7B](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF) 在合成图测试中读取测量值 100，选中了矩形 c 并请求 `et_cad_split`。两条路径均通过。模型未收到客户图纸。测试工具提供会话和审批，企业模型的实际选工具行为仍须验证。
- Flash Windows 和 Linux 的测试数、跳过项及镜像信息见随附记录。Windows 用 220 毫秒的只读文件占用重现打包和上传的 EPERM，修复后同一实验仍拒绝无效归档并保留已安装版本。调度器的 8 个场景分批通过，包含忙碌时延后升级和恢复。单容器浏览器登录及健康检查均返回 200。派生个人 Host 在非 root、只读根、断网和临时盘禁执行下完成矩形和关键词切分检查。
- **现场放行**　目前没有安装到生产。用部署目标的 IAM、企业模型和不同权限账号验证授权、拒绝、撤权、断线恢复、跨账号文件隔离及下载。用脱敏生产图抽查复杂块、图框、外参、中文和其他文字、图层及尺寸。核对随包与现场字体的授权和字形。实测目标显卡、首帧、平移和连续开图资源消耗，按现场阈值验收。分配正式版本号后重新构建、核验摘要、完成审批，保留可回滚的旧包和镜像。
- **回滚**　先停用测试助理的两项写工具，等待活跃回合结束。恢复原插件版本和批准摘要、工具授权、原 Host 镜像 ID，再重建空闲 Host。原生 DSH 重新指向旧的兼容安装目录。保留会话、版本库、草稿和已导出的文件，复核旧图能打开、旧版不会被覆盖。
