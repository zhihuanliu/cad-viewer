# 图纸审核工作台

`@local/cad-review-dsh-plugin` 是独立的 DSH 工作台。点击左侧栏上方的「图纸审核工作台」即可在主区域审图。它和 ET 通过 `../et-dsh-plugin/viewer/AcApEtCanvas.ts` 共用 MLightCAD 画布配置、解析器和资源路径，还复用 ET 的开图流程、附件读取、权限检查、图元描述、选择校验、文字渲染与离线字体。审核页独立挂载只读画布和结果覆盖层，不加载 ET 的编辑工具。运行时无需安装二维 CAD 编辑插件或 Python。DWG 使用 LibreDWG Worker 和 WASM，DXF 使用 data-model。交付前请按项目部署要求核对字体和解析器的授权。

## 在万悟 Flash 中使用

1. 通过「上传插件」选择 `local-cad-review-dsh-plugin-1.1.1-universal.tgz`，检查「图纸审核工作台」页面、三个工具及内置技能。按平台流程审批并启用，在新加载的会话里使用。
2. 在目标会话点左上方「图纸审核工作台」→「打开图纸」，选择 DWG 或 DXF。文件副本将保存到当前会话的插件目录。也可在会话中发送附件。桌面版支持用户本人发出的 `@C:\目录\图纸.dxf` 引用，路径含空格时使用 `@"C:\目录\图纸 1.dxf"`。进入工作台时从已加载的当前会话恢复历史引用，路径首次打开时经 DSH 文件服务读取并缓存，同一路径不会自动刷新。源文件更新后可用「打开图纸」导入新版本。未发送的草稿不会自动导入。
3. 滚轮缩放，中键拖动平移。点选单个对象，可用 Shift 累加。选择模式下拖动会选中相交对象，框选区域模式下拖动只引用完整落在矩形内部的模型空间对象。左下角显示引用类型。清除选择后引用整图。整图和区域包含隐藏图层，图层开关只影响显示。
4. 点「引用到对话」后自动回到原会话，在草稿中补充检查要求再发送。每次发送一条范围引用，一条引用可以包含多个对象。例如「检查选中直线的长度是否为 2 个图纸单位，逐条标记差异并说明依据」。几何证据来自浏览器解析。智能体需要使用已启用的专业技能和用户提供的标准判断。工作台本身不提供行业合规结论。
5. 再次打开左侧工作台，点结果行缩放定位。按编号和状态查看依据、期望值、实际值。人工确认仅记录确认时间。追问或重新审核会将原引用及结果 ID 放回输入框，用户发送后才会触发分析。复审追加新结果，历史仍可查。
6. 顶部切换会话内的附件和版本，同名不同附件 ID 依次编号。浏览器按会话和版本记忆视野与选择，Host 在 DSH_HOME 下的 cad-review 目录按工作区及会话隔离保存审核记录。消息中的文件附件由 DSH 附件服务管理，删除附件后无法再打开。没有修改或导出 CAD 文件的接口。

## 接入业务 Skill

随包的 `cad-drawing-review` 负责通用调度。已有专业技能可在 DSH 中独立启用。需要随包增加规则时，在 skills 下增加与目录同名的 SKILL.md，沿用现有文档的 name 和 description 格式。带脚本和第三方依赖的技能需要另行准备运行环境。

| 工具               | 输入和约束                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cad_review_context | 传本轮 cad-review/v1 的 ref。每次返回最多 24 个对象。按 nextOffset 继续取数，复审时读取 previous。                                                       |
| cad_review_locate  | 传 ref 和 objectId，或区域、整图下的 bounds。坐标均为模型空间 WCS。                                                                                      |
| cad_review_publish | 传 ref 与 items，每批最多 200 项。每项需要 title、reason、status 和定位字段。status 取 consistent、difference 或 unknown。可附 expected、actual 字符串。 |

一次引用限 100000 个对象和 32 MiB JSON，每会话最多 5000 条审核结果。引用为只读几何摘要，当前只支持模型空间顶层对象，长文本和多段线按 ET 几何摘要长度截取。缺少可靠证据时应标记无法判定。服务端校验会话、范围、位置和状态，不对浏览器提交的几何做第二次独立解析。上传大图时优先框选。原始附件上限 128 MiB。

## 构建与测试

使用 Node 24、pnpm 10.33.4，从仓库根安装锁定依赖。构建使用同级 deepseek-harness 的工具定义源文件，可用 DSH_SOURCE 指定其他检出目录。Flash 预检使用同级 wanwu-dsh-flash，可用 FLASH_SOURCE 指定目录。浏览器测试使用 Playwright Chromium，可用 REVIEW_CHROMIUM 指向可执行文件。

```powershell
pnpm --filter @local/cad-review-dsh-plugin typecheck
pnpm --filter @local/cad-review-dsh-plugin test
pnpm --filter @local/cad-review-dsh-plugin test:browser
pnpm --filter @local/cad-review-dsh-plugin pack:universal
pnpm --filter @local/cad-review-dsh-plugin test:flash
pnpm jest test/i18n/localeCompleteness.spec.ts --runInBand
```

工作区版本随全仓同步。发布版本取 package.json 的 pluginVersion。test:flash 使用平台的上传预检与加载逻辑，在临时目录解包检查，不向线上平台发布。上线前需用目标账号验证工具授权、Flash 代理、会话切换以及实际业务技能。
