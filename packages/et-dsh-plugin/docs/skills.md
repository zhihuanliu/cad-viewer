# ET 内置技能

启动后在新会话加载 dxf-subdrawing-splitter。核对技能来源为 bundled，资源目录应指向安装目录的 skills/dxf-subdrawing-splitter。同名个人技能可能影响选择，先核对路径，不删除或改写个人技能。没有 skills 服务时查看和编辑仍可用。

桌面端使用 DSH 已配置的 Python、用户指定的 ET_CAD_PYTHON 或可用的 python/python3。Web 端需在 Host 执行环境中能读取技能和工作区，并具备命令授权。用同一解释器检查 ezdxf 和 matplotlib，缺失时由用户在插件之外安装 requirements.txt 中的版本。插件不授予命令权限。

## 操作流程

1. 原图需要可访问的 DXF。人工修改先保存新版本。历史版本和 AI 候选需核对目标并另存为工作区 DXF。DWG 先导出 DXF。仅有附件或版本 ID 时暂停确认。
2. 打开导出文件，框选并加入聊天。确认模型空间坐标属于这份文件。普通框选用 --bbox，沿图框提取需明确指定 --follow-frames。整图先 --analyze，确认关键字、匹配数和尺寸后传 --keyword 和必要的 --max-dim。
3. 使用 python -B 和资源目录下的 scripts/run_dxf_split.py，显式指定 --output-root 为授权工作区的 dxf_split_results。检查时间戳目录中的 split_manifest.json、跨边界统计和 PNG。预览失败时说明原因。遇到 HEADER 解析错误时保留原件，另行导出有效 DXF 后重试。

## 新增技能

新增 skills/<name>/SKILL.md，首行和元数据结束行均为三个短横线。中间仅写 name 和 description 两行纯文本键值，名称与目录一致，仅用小写字母、数字和连字符。下方写非空正文。可选资源为 requirements.txt 和 scripts/*.py。禁止符号链接。执行 pnpm --filter @local/et-dsh-plugin pack:universal，安装后重载插件。构建会拒绝非法技能，运行时会记录并跳过异常项。

设置 ET_CAD_PYTHON 为包含上述依赖的解释器绝对路径可运行 Python 回归。设置 ET_TEST_ARCHIVE 为本次 tgz 路径可在插件测试中检查归档。
