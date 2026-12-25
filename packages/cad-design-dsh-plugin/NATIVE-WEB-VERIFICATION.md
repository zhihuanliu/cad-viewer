# ET CAD 原生 DSH Web 实施与验收记录

2026-12-17，Windows 本机，原生 Web 地址为 `http://127.0.0.1:3080/`。验收使用 DSH `0.3.0-rc.2`，提交 `5cbf6b8d61`，插件 `@local/et-dsh-plugin@1.8.8`，模型 `deepseek-v4-flash`。使用独立的 DSH_HOME、Web Profile、工作区和浏览器目录，复用原生 DSH 的模型配置和凭据服务。未改 Flash。下列证据文件名以交付目录为基准。

## 交付与安装

| 文件                                      | SHA-256                                                            |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `local-et-dsh-plugin-1.8.8-universal.tgz` | `36FEFF3548B4D1E3E892AD3A2E9861796CA3B25E9E811953B1A97F6456164554` |
| `et-rollback-188.tgz`                     | `A4883021DB7AFA58EB1DB877F35BC7D3D8DCA6C0530A1DF8E6147D3C628A8818` |

两包均沿用基线版本号，请用摘要区分。新包包含 Host、客户端、Viewer、Worker、技能和静态资源。安装时只使用新包。旧包的兼容范围未包含当前 DSH 预发布版本，回退应配合原有兼容 Host，不能假定旧包可装入 rc.2。

在运行 DSH 的机器上使用已有模型可用的 Web Profile。以下 PowerShell 示例从已构建的 DSH 仓库运行，先把 `$delivery` 设为交付目录的绝对路径。确认当前 DSH_HOME 与目标 Host 一致。安装会链接解包目录，请保留目录。

```powershell
$archive = Join-Path $delivery 'local-et-dsh-plugin-1.8.8-universal.tgz'
if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne '36FEFF3548B4D1E3E892AD3A2E9861796CA3B25E9E811953B1A97F6456164554') { throw 'SHA-256 mismatch' }
$stage = Join-Path $delivery 'native-36feff35'
New-Item -ItemType Directory -Path $stage
tar -xf $archive -C $stage
pnpm dsh plugin --profile web add (Join-Path $stage 'package')
pnpm dsh plugin --profile web list
```

已有 Web 实例时刷新页面。未启动时执行 `pnpm dsh web --port 3080`，用 Host 打开的登录页面进入。移除时先结束活跃的改图回合，执行 `pnpm dsh plugin --profile web remove @local/et-dsh-plugin` 并刷新。回退时在原有兼容 Host 用独立目录解包旧包，重新执行 add。不需要删除图纸或会话。测试结束后本机已恢复原 Web Profile，其中没有预装本插件。

## 能力、权限与数据

- Host 注入 tools、agents、attachments、webServer、workspaceFiles、remoteAccess、workspaceRegistry、typertGateway。侧栏使用 DSH 会话、输入框与工作区文件能力。模型调用由 DSH 提供，主智能体写提案还须通过原生 approval。每次允许一次只提交候选，不能直接改动或保存。
- 读权限为 `session/events` 和 `etCad/read`，写权限为 `session/prompt` 和 `etCad/write`。任务取自本回合消费的用户消息，访问须匹配所属会话和工作空间。授权子智能体仅可读。Host 复核权限和锁，Viewer 持有实时草稿、撤销栈及本地恢复点。
- 五个读工具分别为 `et_cad_get_context`（目标、WCS、INSUNITS）、`et_cad_query`（分页查询）、`et_cad_measure`（测量）、`et_cad_capture`（匹配的 Live 选区）、`et_cad_validate`（副本模拟）。唯一写工具 `et_cad_propose_changes` 重新校验并提交候选。未注册应用、保存、任意脚本或文件写入工具。
- 核心路径使用 Node Worker。无需单独的 MCP、Python、浏览器渲染服务或模型密钥。已有拆图技能的可选依赖独立安装。

## 真机与自动化结果

| 阶段 | 验证与结果                                                                                                                                                                                                                                                                                                                           | 证据                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| P0   | 用原生插件管理器安装最终包。Chrome 打开仓库的 `minimal-line.dxf`，手绘一条斜线后未保存，选择原线发起改图。模型调用六个工具，审批后提示待确认，原画布自动进入预览。                                                                                                                                                                   | `manual.png`、`native-events.json`、`review.png`                                   |
| P1   | 等待审批时关闭页面再打开，恢复 IndexedDB 草稿并重新显示改图锁。第二标签页同图禁止编辑，另一张 `patient-chairs.dwg` 可进入编辑。第 4 轮点击停止，DSH 记录 aborted。模拟离线后编辑禁用，重连恢复。第 5 轮发送前增加一条线，侧栏提示旧引用过期，Host 拒绝旧任务，未产生候选。                                                           | `locked.png`、`peer.png`、`dwg.png`、`tasks.json`、`native-events.json`            |
| P2   | 第 2 轮六工具均成功，选区截图返回 image。真实数据库与 Host 测试覆盖单位、分页、点距、选区保护、锁层、非法参数、跨会话、跨工作空间子智能体、拒绝及撤权、无视图超时、取消和迟到回合。                                                                                                                                                  | `native-events.json`、`unit.txt`、`benchmark.txt`                                  |
| P3   | DXF 候选 `c-fe52b5bc7e11` 切换前后并定位，采用时让 Host 成功收到回执，再模拟浏览器丢失响应。Viewer 查询已应用状态，未重放。一次撤销、一次恢复，手动保存才升为 V2。DWG 从预览发起两组画圆，取消其中一组，退出后重新预览并拒绝候选 `c-bb7a635724d5`。原 DWG 摘要不变。并发确认、重复回执、失败回滚、100 图元单步撤销恢复由自动化验证。 | `before.png`、`undo.png`、`redo.png`、`saved.png`、`groups.png`、`comparison.json` |
| P4   | 用全新 Profile 安装同一摘要的归档并完成上述真实模型复测。运行中通过原生管理器移除，三个路由均转为 404，Profile 无插件依赖。Host 生命周期测试在 Worker 已运行且有截图请求时卸载，确认请求取消、Worker 关闭、锁释放、六个工具和路由均注销。                                                                                            | `uninstall.txt`、`unit.txt`、`SHA256SUMS.txt`                                      |

### 几何核对

将任务 `t-34fde1ca1cc7` 的未保存快照与正式 V2 分别用打包后的 Worker 重读。两个文件均有两条直线，图层为 0，Z 为 0，图纸单位码为 4。V1 文件与输入附件逐字节相同。

| 句柄 | 未保存快照                                     | 正式 V2             |
| ---- | ---------------------------------------------- | ------------------- |
| `1E` | (0, 0) → (100, 0)                              | (500, 0) → (600, 0) |
| `2A` | (9.824798, 37.432615) → (22.425876, 29.278976) | 两端点均不变        |

文件为 `snapshot.dxf` 与 `verified-v2.dxf`。完整几何和散列在 `comparison.json`。事件清单仅保留回合、步骤、工具名、结果类型、错误标记及结束原因。第 5 轮的错误是失效引用测试的预期结果。

## 工程检查和容量

在 cad-viewer 根目录用 Node 24.24.0、pnpm 10.33.4 执行。源码构建需要相邻的 deepseek-harness 源码及已安装的依赖，也可通过 `DSH_SOURCE` 指定其根目录。交付包已内置工具定义和 Worker，安装时无需源码。浏览器测试用 `ET_DSH_TEST_BROWSER` 指向 Chrome，可选拆图测试用 `ET_CAD_PYTHON` 指向已装依赖的独立解释器，`ET_TEST_ARCHIVE` 指向最终归档。

```sh
pnpm --filter @local/et-dsh-plugin typecheck
pnpm --filter @local/et-dsh-plugin test
pnpm --filter @local/et-dsh-plugin test:browser
pnpm --filter @local/et-dsh-plugin pack:universal
pnpm jest --runInBand packages/cad-agent-core/__tests__/viewerBindings.spec.ts test/i18n/localeCompleteness.spec.ts
```

- 类型检查、独立浏览器构建和正式打包通过。插件 52 项全部通过，无跳过。Jest 两个套件共 223 项通过。改动范围 ESLint、Prettier 和 `git diff --check` 通过。见 `unit.txt`、`browser.txt`、`jest.txt`。浏览器日志中的 405、409、503 及旧图纸提示来自负向用例，覆盖方法限制、版本冲突、失败恢复和过期校验。另存为在该浏览器套件中验证。
- 包内 Worker 读取 1 万和 5 万条合成 LINE 分别耗时 219 和 418 毫秒，模拟移动 100 条分别耗时 94 和 248 毫秒。100001 条触发图元数保护。保留 64 MiB 快照、10 万图元、100 组、1000 次对象操作、单次 30 秒、回合 30 分钟、Worker 老生代 512 MiB 和新生代 32 MiB 的上限。合成直线结果不能代表复杂块、填充和字体密集的大型工程图。
- 最终打包提示 Viewer 主文件超过 Vite 的 2000 kB 分块警告阈值。生产包不含浏览器测试入口。

## 验收边界

- 本次模型通道仅接收文本。截图工具实际返回了图片，模型依据几何数据判断。无匹配选区、只读引用或无法获得 Live 视图时会返回不可用。差异使用隔离模型和带颜色、线型的包围框标记，复杂实体不做轮廓级布尔差分。
- 重开目标图会恢复草稿与待审状态。侧栏关闭时由会话回复提示待审，未另设全局通知。原生撤销栈只保证当前编辑会话内有效。原始 DWG 保留，正式保存生成 DXF。
- 权限撤销、并发确认、运行中销毁 Worker、百图元回滚边界等由自动化覆盖。真机未逐项执行完整 30 分钟超时、休眠期间重启 Host、所有夹点和属性编辑路径，也未做跨 Host 协同或平台侧验收。卸载后路由和 Profile 经过真机检查，进程内工具数与锁状态由生命周期测试检查。

## 第三批本地复验（1.8.9）

- 通用包 `local-et-dsh-plugin-1.8.9-universal.tgz` 的 SHA-256 为 `268139D1C4304F83B57FE15DF91026DED6370E89673D945A1A431F447EFAD864`。在独立 DSH_HOME 中用 rc.2 CLI 安装、列出和移除 1.8.9，再安装、列出和移除本页记录的 1.8.8 通用包。该试验覆盖 Profile 的安装和回退。
- 插件测试 69 项通过，1 项可选 Python 测试跳过。国际化完整性检查 210 项通过。Chrome 回归覆盖隔离副本分组取舍、采纳、撤销恢复、保存、网络失败与草稿恢复。
- 本机无头 Chrome 单次打开样例，从发送打开请求计至收到已打开事件，`canteen.dwg`（2,618,816 字节）为 7,943 ms，`hatch.dxf`（732,780 字节）为 1,569 ms。该读数包含导入及页面调度，用于记录样例表现。
- 本轮未进行真实模型改图、双浏览器标签页同时审核的人工验收，也未测量长会话内存峰值。生产构建仍报告 Rollup 分块大小及循环依赖警告。
