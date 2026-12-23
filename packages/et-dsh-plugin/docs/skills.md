# ET 内置技能

新会话中核对 `et-cad-review` 和 `dxf-subdrawing-splitter` 的来源为 `bundled`，资源目录应指向安装目录下的对应技能。若有同名个人技能，先核对路径。没有技能服务时查看和手工编辑仍可用。

切图脚本在 DSH Host 中执行。归档含脚本和依赖清单。Host 需另行提供 Python 3.12、ezdxf 1.4.5 和 matplotlib 3.11.2。可通过 `ET_CAD_PYTHON` 指定解释器绝对路径，Linux 镜像默认优先使用 `/opt/et-cad-python/bin/python`，随后才查找系统解释器。应在实际 Host 中核对解释器和依赖，尤其要确认容器是否转发自定义环境变量。

## 操作流程

1. 通过侧栏发送本轮引用，调用 `et_cad_get_context` 核对任务、版本、快照指纹和矩形编号。若有 `nextOffset`，用其作为 `offset` 读取下一页，合并所有页的矩形后再选择。切图基于当前 DXF 快照，可包含尚未另存的编辑。
2. 提取选框时，调用 `et_cad_split` 并传入 `taskId`、`mode: "rectangle"` 和该框的 `quoteId`。整图按关键字提取时先用 `mode: "analyze"` 分析，核对关键字、匹配数和尺寸后再用 `mode: "keyword"`。分析不写出文件，实际导出需要工作区写权限和本次批准。
3. 按工具返回的工作区相对路径检查 `cad-split-*/split_manifest.json`、跨边界统计、输出 DXF 和 PNG。零输出、预览失败、权限不足或引用失效时如实报告，禁止改用路径重读其他版本。
4. 改图先调用 `et_cad_validate`，再由主智能体申请 `et_cad_propose_changes`。设计师在侧栏确认后才应用到草稿，另行保存才会产生新版本。

## 新增技能

新增 skills/<name>/SKILL.md，首行和元数据结束行均为三个短横线。中间仅写 name 和 description 两行纯文本键值，名称与目录一致，仅用小写字母、数字和连字符。下方写非空正文。可选资源为 requirements.txt 和 scripts/*.py。禁止符号链接。执行 pnpm --filter @local/et-dsh-plugin pack:universal，安装后重载插件。构建会拒绝非法技能，运行时会记录并跳过异常项。

设置 ET_CAD_PYTHON 为包含上述依赖的解释器绝对路径可运行 Python 回归。设置 ET_TEST_ARCHIVE 为本次 tgz 路径可在插件测试中检查归档。
