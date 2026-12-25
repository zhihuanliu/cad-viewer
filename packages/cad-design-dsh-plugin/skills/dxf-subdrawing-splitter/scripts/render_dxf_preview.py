"""将DXF模型空间渲染为供视觉抽检使用的PNG。"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

import ezdxf
from ezdxf import bbox
from ezdxf.addons.drawing import Frontend, RenderContext
from ezdxf.addons.drawing.config import BackgroundPolicy, ColorPolicy, Configuration, ImagePolicy
from ezdxf.addons.drawing.backend import Backend
from ezdxf.npshapes import single_paths
from ezdxf.fonts import fonts


class PreviewBackend(Backend):
    """Map WCS to a fixed raster. Composite holes before painting the drawing."""
    def __init__(self, image, xmin, ymin, xmax, ymax):
        super().__init__()
        self.image = image
        self.draw = ImageDraw.Draw(image)
        self.scale = min(image.width / (xmax - xmin), image.height / (ymax - ymin))
        self.x0 = (image.width - self.scale * (xmin + xmax)) / 2
        self.y0 = (image.height + self.scale * (ymin + ymax)) / 2

    def pixel(self, point):
        return round(self.x0 + point.x * self.scale), round(self.y0 - point.y * self.scale)

    def clear(self):
        self.image.paste(255, (0, 0, *self.image.size))

    def set_background(self, color):
        self.clear()

    def draw_image(self, image_data, properties):
        # External images are represented by rectangles and never opened.
        raise ValueError("External image rendering disabled")

    def draw_point(self, pos, properties):
        self.draw.point(self.pixel(pos), fill=0)

    def draw_line(self, start, end, properties):
        self.draw.line([self.pixel(start), self.pixel(end)], fill=0)

    def draw_filled_polygon(self, points, properties):
        polygon = [self.pixel(p) for p in points.vertices()]
        if len(polygon) >= 3:
            self.draw.polygon(polygon, fill=0)

    def draw_filled_paths(self, paths, properties):
        polygons = [
            [self.pixel(p) for p in path.flattening(self.config.max_flattening_distance)]
            for path in single_paths(paths) if len(path)
        ]
        if not polygons:
            return
        xs, ys = zip(*(p for polygon in polygons for p in polygon))
        x, y = max(0, min(xs)), max(0, min(ys))
        w = min(self.image.width, max(xs) + 1) - x
        h = min(self.image.height, max(ys) + 1) - y
        if w <= 0 or h <= 0:
            return
        mask = Image.new("1", (w, h))
        for polygon in polygons:
            if len(polygon) < 3:
                continue
            part = Image.new("1", mask.size)
            ImageDraw.Draw(part).polygon([(a-x, b-y) for a, b in polygon], fill=1)
            mask = ImageChops.logical_xor(mask, part)
        self.image.paste(0, (x, y, x+w, y+h), mask)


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
    image = Image.new("L", (width_px, height_px), 255)
    backend = PreviewBackend(image, xmin, ymin, xmax, ymax)
    configuration = Configuration(
        color_policy=ColorPolicy.BLACK,
        background_policy=BackgroundPolicy.WHITE,
        image_policy=ImagePolicy.RECT,
        max_flattening_distance=0.35 / backend.scale,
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
    Frontend(context, backend, configuration).draw_layout(modelspace, finalize=True)
    if image.getextrema()[0] == 255:
        raise ValueError("No visible geometry in preview")
    image.save(png_path, dpi=(dpi, dpi))
    if not png_path.is_file() or png_path.stat().st_size == 0:
        raise RuntimeError(f"PNG预览生成失败: {png_path}")
    return png_path
