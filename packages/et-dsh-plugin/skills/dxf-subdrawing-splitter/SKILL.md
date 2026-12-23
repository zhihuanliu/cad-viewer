---
name: dxf-subdrawing-splitter
description: 按 CAD 矩形坐标从 DXF 模型空间提取子图，或按关键字查找整张图纸中的子图外框。支持接收聊天中的 cad-context/v1 引用，输出 DXF、预览和切分清单。
---

# DXF 子图切分

## 从 CAD 侧栏引用切分

原生 DSH 和万悟 Flash 使用同一套工具。收到 cad-context/v1 或 cad-task/v1 时，必须从本轮消息取 taskId，先调用 et_cad_get_context，核对 drawingId、baselineVersion、fingerprint 和 rectangles。若返回 nextOffset，作为同一工具的 offset 继续读取，直到没有 nextOffset，合并各页的 rectangles 后再选择框。不同图纸或快照请分轮处理。只读引用允许提取副本，不能修改原图。切图使用画布导出的 DXF 快照，包括已完成的未保存编辑，DWG 转换可能有损。需要原始 DWG 保真时先说明限制。

- 设计师要导出框内子图时，调用 et_cad_split，参数为 {"taskId":"当前任务ID","mode":"rectangle","quoteId":"该框的引用ID"}。从 rectangles 按编号选取。多个框且要求不明时询问。按要求逐框处理。只有点或图元 ID 时请设计师拖框引用。不要把框选切图扩大为整图。
- 明确要求整图分析时，调用 et_cad_split，使用 mode 为 analyze，可附 keyword。确认关键字、外框数量和尺寸后，使用 mode 为 keyword，传 keyword 和可选的正数 maxDim。切分需要主智能体申请写入授权。
- 以工具返回的工作区相对路径为准。告知引用版本、子图数量、DXF、预览和清单位置。核对 boundary、preview_status，零输出或预览失败时如实说明，不声称已完成视觉核验。分析不会保存文件。
- 引用失效、缺少工具或 Python 运行时、授权拒绝时停止。过期请重新引用，缺少环境请联系管理员核对授权和切图运行时。禁止用 source.path、附件 ID 或猜测的内部版本库地址改走 Shell，禁止自动安装依赖。

## 无 CAD 引用的独立 DXF

仅适用于用户明确指定工作区文件、拥有命令权限的原生 DSH。万悟 Flash 中请用户通过侧栏打开图纸并引用。使用管理员提供的 Python 3.12 环境，确认已安装 requirements.txt 中的依赖。$skill 为本插件已核实的技能目录，$out 为授权工作区下独立的结果目录，保留源文件和旧结果。以下为 PowerShell 示例。

## 已指定矩形

从用户明确指定的 DXF 文件和坐标获取输入。确认输入是可访问的 DXF，坐标属于该图的模型空间。只有图元 ID 时请用户补充矩形。只有附件 ID 时先取得实际 DXF 文件。

```powershell
& $python -B "$skill/scripts/run_dxf_split.py" $dxf --output-root "$out" '--bbox=-100,-200,300,400'
```

`--bbox` 使用 `xmin,ymin,xmax,ymax`，直接按用户框选范围导出一张子图。不要切换到全图关键字模式，也不要把识别到的图框替换为用户指定范围。只有用户明确要求沿识别出的子图外框导出时，加 `--follow-frames`，可再指定 `--keyword` 或按图纸单位调整 `--max-dim`。

此模式提取框内实体。部分文字和块参照会按其中心保留，可能跨边界。清单 `result.boundary` 记录保留、略去的跨框类型及导入失败。报告前核对这些项。用户要求对所有跨框几何逐段裁切时，先说明当前 DXF 提取行为和 PNG 显示边界。

## 按关键字切分整图

没有明确矩形时，用 `--analyze` 分析原图，可加 `--keyword`。需要用户确认的参数包括关键字、分析出的匹配数量和按图纸单位计算的外框尺寸。用户确认后，再用 `--keyword` 执行切分，按需传 `--max-dim`。找不到有效关键字或外框时，说明原因并请用户给出矩形或正确关键字。

## 核对交付

- 中文乱码时先检查源文件编码。脚本可识别部分声明 ANSI、内容实际为 UTF-8 的旧版 ASCII DXF。确认源文件编码后，可用 `--input-encoding utf-8` 或 `--input-encoding gbk` 覆盖。输出 DXF 使用 R2007 或更新版本保存 Unicode。
- 读取 `split_manifest.json`，核对输入文件、模式、坐标、输出数量和边界统计。零输出时说明实际情况，不发布成功卡片。
- 查看 `visual_validation_samples` 中的 PNG，核对图纸比例、外框、尺寸标注和中文。预览使用等比例坐标，指定范围时按该范围定取景。DXF 仍保留原图文字样式，预览可使用系统中文字体代替 SHX 大字体。
- `preview_status` 为 `failed` 或 `partial` 时，交付已生成的 DXF 与清单，并说明 `preview_errors`。完成图形核对后再报告视觉验证通过。

无法查看 PNG 时明确说明未完成视觉检查。
