---
name: dxf-subdrawing-splitter
description: 按 CAD 矩形坐标从 DXF 模型空间提取子图，或按关键字查找整张图纸中的子图外框。支持接收聊天中的 cad-context/v1 引用，输出 DXF、预览和切分清单。
---

# DXF 子图切分

## 执行环境与版本

仅用 DSH 已授权的命令能力。$skill 为加载时显示的资源目录，核实来源为 ET 内置技能，同名个人技能可能优先。优先用 DSH 配置的 Python，也可用用户指定的 ET_CAD_PYTHON，否则检查 python 或 python3。先运行 & $python -B -c "import ezdxf, matplotlib"。缺依赖时提示用户在插件外的环境运行 & $python -m pip install -r "$skill/requirements.txt"，不要自动安装、创建插件内虚拟环境或修改脚本。无命令权限时停止。

核对 source.name、source.path、source.attachmentId、source.drawingId 和目标版本。ID 不能作路径。不能判断是否已保存或版本不明时先询问。人工修改先保存为新版本，历史版本、AI 候选和 DWG 请用户将指定内容另存为工作区 DXF，再打开导出文件重新框选并加入聊天。不要替换为原图或读取内部版本库。

保留原图与历史结果。将 $out 设为当前授权工作区下的 dxf_split_results 绝对路径，确认解析后仍在工作区内，禁止写入插件、虚拟环境和 ET 版本库。所有命令均使用以下形式，分析或整图切分时将矩形参数换为 --analyze 或 --keyword，多个关键字用英文逗号分隔。

## 已指定矩形

从用户提供的坐标或 `cad-context/v1` 读取 `source.path` 和 `bboxWcs`。确认输入是可访问的 DXF，坐标属于该图的模型空间。只有图元 ID 时请用户补充矩形。只有附件 ID 时先取得实际 DXF 文件。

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
