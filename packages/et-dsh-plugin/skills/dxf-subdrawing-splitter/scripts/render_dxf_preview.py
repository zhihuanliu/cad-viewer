"""将DXF模型空间渲染为供视觉抽检使用的PNG。"""

from __future__ import annotations

import math
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

import ezdxf
from ezdxf import bbox
from ezdxf.addons.drawing import Frontend, RenderContext
from ezdxf.addons.drawing.config import BackgroundPolicy, ColorPolicy, Configuration
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.fonts import fonts


def render_dxf_preview(
    dxf_path: Path,
    png_path: Path,
    *,
    width_px: int,
    height_px: int,
    dpi: int,
    padding_ratio: float,
    bounds: tuple[float, float, float, float] | None = None,
) -> Path:
    document = ezdxf.readfile(str(dxf_path))
    modelspace = document.modelspace()
    if bounds is None:
        extents = bbox.extents(modelspace, cache=bbox.Cache())
        if not extents.has_data:
            raise ValueError(f"DXF没有可渲染范围: {dxf_path}")
        xmin, ymin = extents.extmin.x, extents.extmin.y
        xmax, ymax = extents.extmax.x, extents.extmax.y
    else:
        xmin, ymin, xmax, ymax = bounds
    if not all(math.isfinite(value) for value in (xmin, ymin, xmax, ymax)):
        raise ValueError(f"DXF范围包含无效数值: {dxf_path}")

    width = xmax - xmin
    height = ymax - ymin
    minimum_span = max(width, height, 1) * 0.02
    width = max(width, minimum_span)
    height = max(height, minimum_span)
    xmin -= width * padding_ratio
    xmax += width * padding_ratio
    ymin -= height * padding_ratio
    ymax += height * padding_ratio

    png_path.parent.mkdir(parents=True, exist_ok=True)
    figure = plt.figure(
        figsize=(width_px / dpi, height_px / dpi),
        dpi=dpi,
        facecolor="white",
    )
    axis = figure.add_axes([0.0, 0.0, 1.0, 1.0])
    axis.set_facecolor("white")
    axis.axis("off")

    configuration = Configuration(
        color_policy=ColorPolicy.BLACK,
        background_policy=BackgroundPolicy.WHITE,
        min_lineweight=0.08,
        lineweight_scaling=0.5,
    )
    context = RenderContext(document)
    # 通用绘图库缺少图纸的大字体 SHX 时，用系统中文字体渲染预览。
    # 仅调整渲染上下文，保留输出 DXF 中的原始字体样式。
    for family in ("SimSun", "Microsoft YaHei", "Noto Sans CJK SC"):
        face = fonts.find_best_match(family=family)
        if face is not None and face.family.casefold() == family.casefold():
            for style in document.styles:
                if style.dxf.bigfont not in ("", "0"):
                    context.fonts[style.dxf.name.casefold()] = face
            break
    try:
        Frontend(
            context,
            MatplotlibBackend(axis, adjust_figure=False),
            configuration,
        ).draw_layout(modelspace, finalize=True)
        axis.set_xlim(xmin, xmax)
        axis.set_ylim(ymin, ymax)
        axis.set_aspect("equal", adjustable="box")
        figure.savefig(
            png_path,
            dpi=dpi,
            facecolor="white",
            edgecolor="white",
            transparent=False,
            bbox_inches=None,
            pad_inches=0,
        )
    finally:
        plt.close(figure)

    if not png_path.is_file() or png_path.stat().st_size == 0:
        raise RuntimeError(f"PNG预览生成失败: {png_path}")
    return png_path
