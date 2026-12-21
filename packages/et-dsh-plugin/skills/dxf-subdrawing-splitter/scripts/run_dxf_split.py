"""校验 DXF 切图关键字，并安全运行项目中的 separate.py。"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import os
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from types import ModuleType
from typing import Sequence

from source_dxf import source_encoding


EXIT_INVALID_INPUT = 2
EXIT_KEYWORD_NOT_FOUND = 3
EXIT_SPLIT_FAILED = 4

# ==================== 运行与视觉抽检配置 ====================
DEFAULT_OUTPUT_ROOT_NAME = "dxf_split_results"
MANIFEST_FILENAME = "split_manifest.json"
VISUAL_VALIDATION_DIR_NAME = "visual_validation"
VISUAL_VALIDATION_SAMPLE_COUNT = 3
VISUAL_PREVIEW_WIDTH_PX = 2000
VISUAL_PREVIEW_HEIGHT_PX = 1400
VISUAL_PREVIEW_DPI = 200
VISUAL_PREVIEW_PADDING_RATIO = 0.03


class ChineseArgumentParser(argparse.ArgumentParser):
    """将 argparse 的固定帮助标题和常见参数错误转换为中文。"""

    def format_usage(self) -> str:
        return super().format_usage().replace("usage:", "用法:", 1)

    def format_help(self) -> str:
        return super().format_help().replace("usage:", "用法:", 1)

    def error(self, message: str) -> None:
        message = message.replace(
            "the following arguments are required:",
            "缺少必要参数：",
        ).replace(
            "unrecognized arguments:",
            "无法识别的参数：",
        )
        self.print_usage(sys.stderr)
        self.exit(2, f"{self.prog}: 参数错误：{message}\n")


def _build_parser() -> argparse.ArgumentParser:
    parser = ChineseArgumentParser(
        description=(
            "使用 separate.py 校验文本关键字，"
            "并将 DXF 子图保存到工作目录下的结果文件夹。"
        ),
        add_help=False,
    )
    parser._positionals.title = "位置参数"
    parser._optionals.title = "选项"
    parser.add_argument("-h", "--help", action="help", help="显示帮助信息并退出")
    parser.add_argument("input_dxf", metavar="输入图纸", help="需要切分的 DXF 文件")
    parser.add_argument(
        "--keyword",
        metavar="切图关键字",
        help="用于定位每张子图的文本关键字（全量切分时必填）",
    )
    parser.add_argument(
        "--bbox",
        type=str,
        metavar="范围",
        help='按指定矩形范围局部切分（格式: "xmin,ymin,xmax,ymax"）',
    )
    parser.add_argument("--follow-frames", action="store_true", help="按矩形内关键字识别的外框导出")
    parser.add_argument("--input-encoding", help="指定 ASCII DXF 输入编码，如 utf-8 或 gbk")
    parser.add_argument(
        "--max-dim",
        type=float,
        metavar="外框上限",
        help="外框最大边长限制，默认 800。图纸使用大尺寸图框时（如建筑图），可设为 200000",
    )
    parser.add_argument(
        "--analyze",
        action="store_true",
        help="分析 DXF 图纸结构并给出切分建议（不执行切分）",
    )
    parser.add_argument(
        "--output-root",
        metavar="结果目录",
        help="结果根目录；默认使用 <当前工作目录>/dxf_split_results",
    )
    return parser


def _parse_bbox(bbox_str: str) -> tuple[float, float, float, float]:
    """解析 'xmin,ymin,xmax,ymax' 格式的坐标字符串。"""
    parts = [p.strip() for p in bbox_str.split(",")]
    if len(parts) != 4:
        raise ValueError(f"bbox 参数需要 4 个值（xmin,ymin,xmax,ymax），当前为 {len(parts)} 个")
    try:
        values = [float(p) for p in parts]
    except ValueError as exc:
        raise ValueError(f"bbox 参数中包含无效数字: {exc}")
    xmin, ymin, xmax, ymax = values
    if not all(math.isfinite(value) for value in values) or xmin >= xmax or ymin >= ymax:
        raise ValueError(f"bbox 参数无效: xmin({xmin}) < xmax({xmax}) 且 ymin({ymin}) < ymax({ymax}) 必须成立")
    return (xmin, ymin, xmax, ymax)


def _normalize_inputs(args: argparse.Namespace) -> tuple[Path, Path, Path]:
    input_dxf = Path(args.input_dxf).expanduser().resolve()
    if not input_dxf.is_file():
        raise ValueError(f"DXF 文件不存在: {input_dxf}")
    if input_dxf.suffix.lower() != ".dxf":
        raise ValueError(f"输入文件必须是 .dxf: {input_dxf}")

    # --keyword 和 --bbox 至少提供其一（--analyze 模式除外）
    is_analyze = bool(args.analyze)
    has_keyword = bool(args.keyword and str(args.keyword).strip())
    has_bbox = bool(args.bbox and str(args.bbox).strip())
    if not is_analyze and not has_keyword and not has_bbox:
        raise ValueError("请提供 --keyword（全量切分）或 --bbox（局部切分），至少一个")

    if has_keyword:
        keyword = str(args.keyword).strip()
        if "\n" in keyword or "\r" in keyword or "\x00" in keyword:
            raise ValueError("切图关键字不能包含换行符或 NUL 字符")

    separate_py = Path(__file__).resolve().with_name("separate.py")
    if not separate_py.is_file():
        raise ValueError(f"技能目录缺少 separate.py: {separate_py}")

    output_root = Path(
        args.output_root or (Path.cwd() / DEFAULT_OUTPUT_ROOT_NAME)
    ).expanduser().resolve()
    if input_dxf.stem.rstrip(" .") == "" or output_root.is_relative_to(separate_py.parents[2]):
        raise ValueError("无效图名或结果目录位于插件内")
    return input_dxf, separate_py, output_root


def _load_separate_module(separate_py: Path, label: str) -> ModuleType:
    for search_path in (separate_py.parent,):
        search_text = str(search_path)
        if search_text not in sys.path:
            sys.path.insert(0, search_text)

    module_name = f"_dxf_split_separate_{label}"
    spec = importlib.util.spec_from_file_location(module_name, separate_py)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载模块: {separate_py}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


def _parse_keyword(value: Optional[str]) -> list[str] | None:
    """解析 --keyword 参数，支持逗号分隔的多个关键字。

    ``_parse_keyword("平面图")`` → ``["平面图"]``
    ``_parse_keyword("平面图,汇总表")`` → ``["平面图", "汇总表"]``
    """
    if not value or not value.strip():
        return None
    parts = [kw.strip() for kw in value.split(",") if kw.strip()]
    return parts if parts else None


def _raw_text_match_count(input_dxf: Path, keyword: str | list[str], encoding: str | None) -> int:
    """使用与导入一致的编码进行关键字预检。"""
    keywords = keyword if isinstance(keyword, list) else [keyword]
    text = input_dxf.read_bytes().decode(encoding or "utf-8", errors="replace").casefold()
    return sum(text.count(value.casefold()) for value in keywords)


def _atomic_write(path: Path, data: bytes) -> None:
    temporary = path.with_name(f".{path.name}.dxf-split-{os.getpid()}.tmp")
    try:
        temporary.write_bytes(data)
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()



def _select_visual_samples(output_files: list[Path]) -> list[Path]:
    count = min(VISUAL_VALIDATION_SAMPLE_COUNT, len(output_files))
    if count <= 0:
        return []
    if len(output_files) <= count:
        return list(output_files)
    if count == 1:
        return [output_files[len(output_files) // 2]]

    indices = [
        round(index * (len(output_files) - 1) / (count - 1))
        for index in range(count)
    ]
    return [output_files[index] for index in indices]


def _finish_manifest(manifest, output_files, output_directory, bounds=None):
    """先持久化 DXF 结果，再独立记录可选的预览结果。"""
    output_directory.mkdir(parents=True, exist_ok=True)
    manifest_path = output_directory / MANIFEST_FILENAME
    samples = []
    errors = []
    manifest.update(
        manifest_path=str(manifest_path.resolve()),
        visual_validation_samples=samples,
        preview_errors=errors,
        preview_status="pending" if output_files else "skipped",
    )

    def save():
        _atomic_write(
            manifest_path,
            (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
        )

    save()
    if not output_files:
        return manifest
    try:
        from render_dxf_preview import render_dxf_preview
    except ImportError as error:
        errors.append({"error": str(error)})
    else:
        preview_directory = output_directory / VISUAL_VALIDATION_DIR_NAME
        for source_dxf in _select_visual_samples(output_files):
            preview_png = preview_directory / f"{source_dxf.stem}.png"
            try:
                render_dxf_preview(
                    source_dxf, preview_png,
                    width_px=VISUAL_PREVIEW_WIDTH_PX,
                    height_px=VISUAL_PREVIEW_HEIGHT_PX,
                    dpi=VISUAL_PREVIEW_DPI,
                    padding_ratio=VISUAL_PREVIEW_PADDING_RATIO,
                    bounds=bounds,
                )
            except (OSError, RuntimeError, ValueError) as error:
                errors.append({"dxf": str(source_dxf), "error": str(error)})
            else:
                samples.append({"dxf": str(source_dxf.resolve()), "png": str(preview_png.resolve())})
    manifest["preview_status"] = ("partial" if samples else "failed") if errors else "ok"
    save()
    return manifest


def _create_run_root(output_root: Path) -> Path:
    # Concurrent CLI invocations may read exactly the same system clock tick.
    output_root.mkdir(parents=True, exist_ok=True)
    prefix = datetime.now().strftime("%Y%m%d_%H%M%S_%f_")
    return Path(tempfile.mkdtemp(prefix=prefix, dir=output_root))


def _run(args: argparse.Namespace) -> dict[str, object]:
    input_dxf, separate_py, output_root = _normalize_inputs(args)
    encoding = source_encoding(input_dxf, args.input_encoding)
    execution_module = _load_separate_module(separate_py, "_run")

    # ── ANALYZE 模式：只分析图纸结构 ─────────────────────────────
    if args.analyze:
        print("分析 DXF 图纸结构…")
        known_keyword = _parse_keyword(args.keyword)
        result = execution_module.analyze_dxf_structure(
            str(input_dxf),
            known_keyword=known_keyword,
            input_encoding=encoding,
        )
        print()
        print("=== 分析结果 ===")
        print(f"  状态: {result['status']}")
        print(f"  检测到关键字: {result['keyword']}")
        if result['keyword_candidates']:
            print(f"  候选关键字: {result['keyword_candidates']}")
        print(f"  关键字位置数: {result['keyword_locations']}")
        print(f"  存在外框: {result['has_frames']}")
        print(f"  外框数量: {result['frame_count']}")
        print(f"  外框尺寸范围: {result['frame_sizes'][0]:.0f} ~ {result['frame_sizes'][1]:.0f}")
        print(f"  建议 max_dim: {result['suggested_max_dim']:.0f}")
        if result['message']:
            print(f"  提示: {result['message']}")
        return result

    # ── 判断模式 ────────────────────────────────────────────────
    bbox: tuple[float, float, float, float] | None = None
    keyword_list: list[str] | None = None
    if args.bbox and str(args.bbox).strip():
        bbox = _parse_bbox(str(args.bbox))
    if args.keyword and str(args.keyword).strip():
        keyword_list = _parse_keyword(args.keyword)

    # max_dim 参数
    max_dim: float | None = None
    if args.max_dim is not None:
        max_dim = float(args.max_dim)

    # ── BBOX 模式：局部切分 ─────────────────────────────────────
    if bbox is not None:
        xmin, ymin, xmax, ymax = bbox
        print(f"局部切分模式: bbox=({xmin}, {ymin}) ~ ({xmax}, {ymax})")

        run_root = _create_run_root(output_root)
        expected_output_dir = run_root / input_dxf.stem
        kw = keyword_list if keyword_list else "Drawing Number"
        result = execution_module.separate_by_bbox(
            str(input_dxf), str(run_root),
            xmin, ymin, xmax, ymax,
            keyword=kw,
            max_dim=max_dim,
            input_encoding=encoding,
            follow_frames=args.follow_frames,
        )

        output_files = sorted(expected_output_dir.glob("*.dxf"))
        manifest = {
            "input_dxf": str(input_dxf),
            "mode": "bbox",
            "bbox": list(bbox),
            "bbox_mode": "frames" if args.follow_frames else "selection",
            "input_encoding": encoding,
            "keyword": kw if isinstance(kw, str) else ",".join(kw),
            "output_directory": str(expected_output_dir),
            "output_count": len(output_files),
            "output_files": [str(path.resolve()) for path in output_files],
            "result": result,
            "separate_py": str(separate_py),
            "created_at": datetime.now().astimezone().isoformat(),
        }
        return _finish_manifest(
            manifest, output_files, expected_output_dir,
            bounds=None if args.follow_frames else bbox,
        )

    # ── KEYWORD 模式：全量切分 ──────────────────────────────────
    keyword: str | list[str]
    if isinstance(keyword_list, list) and len(keyword_list) == 1:
        keyword = keyword_list[0]
    elif isinstance(keyword_list, list):
        keyword = keyword_list  # 多关键字
    else:
        keyword = "Drawing Number"

    text_match_count = _raw_text_match_count(input_dxf, keyword, encoding)
    if text_match_count == 0:
        raise LookupError(
            f"在 DXF 全文文本中未找到切图关键字: {keyword!r}；"
            "切图未执行"
        )
    print(f"全文检索找到 {text_match_count} 处关键字: {keyword!r}")

    run_root = _create_run_root(output_root)
    expected_output_dir = run_root / input_dxf.stem
    execution_module.separate_design(
        str(input_dxf), str(run_root), max_dim=max_dim,
        keyword=keyword, input_encoding=encoding,
    )
    output_files = sorted(expected_output_dir.glob("*.dxf"))
    if not output_files:
        raise RuntimeError(
            "全文检索已找到关键字，但 separate.py 没有生成子图 DXF；"
            "请检查关键字是否能被 find_drawing_number_markers() 定位，以及是否存在有效外层边框"
        )

    kw_display = keyword if isinstance(keyword, str) else ",".join(keyword)
    manifest = {
        "input_dxf": str(input_dxf),
        "mode": "keyword",
        "keyword": kw_display,
        "text_match_count": text_match_count,
        "output_directory": str(expected_output_dir),
        "output_count": len(output_files),
        "output_files": [str(path.resolve()) for path in output_files],
        "input_encoding": encoding,
        "separate_py": str(separate_py),
        "created_at": datetime.now().astimezone().isoformat(),
    }
    return _finish_manifest(manifest, output_files, expected_output_dir)


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        manifest = _run(args)
    except ValueError as exc:
        print(f"输入错误: {exc}", file=sys.stderr)
        return EXIT_INVALID_INPUT
    except LookupError as exc:
        print(str(exc), file=sys.stderr)
        return EXIT_KEYWORD_NOT_FOUND
    except Exception as exc:
        print(f"切图失败: {exc}", file=sys.stderr)
        return EXIT_SPLIT_FAILED

    print("__DXF_SPLIT_RESULT__")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
