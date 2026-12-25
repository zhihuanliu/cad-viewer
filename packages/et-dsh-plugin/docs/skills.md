# ET 内置技能

审核模式使用 `et-drawing-review`。用当前用户已发送的唯一 `cad-review/v1` 引用读取快照，查询、测量并提交有证据的结论。对某项追问时从 `review.selected` 读取原始依据，用 `et_cad_review_locate` 定位。尺寸和明细表的判断依赖图中实际证据，缺少依据时应说明无法判断。

新会话中核对 `et-drawing-review`、`et-cad-review` 和 `dxf-subdrawing-splitter` 的来源为 `bundled`，资源目录应指向安装目录下的对应技能。若有同名个人技能，先核对路径。没有技能服务时查看和手工编辑仍可用。

插件 1.10.0 把 ezdxf、fontTools、pyparsing、typing-extensions 的 Python 源码和许可证打入 runtime/modules.zip。受控 Host 提供 Python 3.12、NumPy 2.5.5 与 Pillow 12.3.0。实际依赖取决于部署的 Host 镜像，预检不匹配时应更新该镜像或针对其版本重新构建并验收。无需现场安装 Matplotlib，无需写入插件目录。原生 DSH 可用 ET_CAD_PYTHON 指定解释器绝对路径。Flash 默认使用 /usr/local/bin/python3。核对步骤见[运行手册](./architecture.md)。

## 操作流程

1. 通过侧栏发送本轮引用，调用 `et_cad_get_context` 核对任务、版本、快照指纹和矩形编号。若有 `nextOffset`，用其作为 `offset` 读取下一页，合并所有页的矩形后再选择。切图基于当前 DXF 快照，可包含尚未另存的编辑。
2. 提取选框时，调用 `et_cad_split` 并传入 `taskId`、`mode: "rectangle"` 和该框的 `quoteId`。整图按关键字提取时先用 `mode: "analyze"` 分析，核对关键字、匹配数和尺寸后再用 `mode: "keyword"`。分析不写出文件，实际导出需要工作区写权限和本次批准。
3. 按工具返回的工作区相对路径检查 `cad-split-*/split_manifest.json`、跨边界统计、输出 DXF 和 PNG。零输出、预览失败、权限不足或引用失效时如实报告，禁止改用路径重读其他版本。
4. 改图先调用 `et_cad_validate`，再由主智能体申请 `et_cad_propose_changes`。设计师在侧栏确认后才应用到草稿，另行保存才会产生新版本。

## 新增技能

新增 skills/<name>/SKILL.md，首行和元数据结束行均为三个短横线。中间仅写 name 和 description 两行纯文本键值，名称与目录一致，仅用小写字母、数字和连字符。下方写非空正文。禁止符号链接。纯说明技能可以直接复用已批准的工具。

新增脚本技能还要在 python/runtime.json 指定唯一入口并登记纯 Python 依赖，原生依赖由 Flash 镜像提供并在 wanwu.runtimeRequirements 声明确切版本。每个 requirements.txt 只允许完整的 name==version 行，所有技能使用一致版本。更新 python/pyproject.toml 和 uv.lock 构建环境，逐项验证是否支持仅用源码从 ZIP 加载。需要动态库或磁盘资源的包不能直接按此方式分发。

在 host/skill-runtime.ts 扩展允许的技能名，在 Host 编写固定参数、权限、审批、资源限制和结果校验逻辑。新工具必须登记清单、定义读写属性并测试成员授权与撤权。构建会核对入口与依赖，工具绑定和业务行为还需通过自动化用例核实。不要把任意脚本地址或命令行暴露给模型。参见[英文运行手册](./architecture.md)的扩展检查表。

设置 ET_CAD_PYTHON 为开发解释器的绝对路径可运行完整 Python 回归。设置 ET_TEST_ARCHIVE 为本次 tgz 路径可在插件测试中检查归档。
