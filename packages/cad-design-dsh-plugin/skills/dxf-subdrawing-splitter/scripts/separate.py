import time
from collections import Counter

import ezdxf
from ezdxf import bbox, xref
from ezdxf.addons.importer import Importer
import os
from typing import Optional, List, Tuple

from source_dxf import read_source


# ==================== 切图配置 ====================
DEFAULT_SPLIT_KEYWORD = '平面图'
OUTER_FRAME_MAX_DIM = 800  # 默认；可通过 max_dim 参数覆盖
ENTITY_IN_BBOX_TOLERANCE = 5

# 注册表特征文本（子图中包含这些词则判定为注册表）
REGISTER_KEYWORDS = ['SYMBOL', 'DESCRIPTION', 'QTY', 'TYPE', 'SPECIFICATION', 'REMARK']

# 通用图框标签关键字（不是图纸内容分类名，子图无注册表特征时用"搜索表"）
GENERIC_LABEL_KEYWORDS = {'Drawing Number', 'Drawing Name', 'Page', 'Page/Pages', 'Page Revised', '编号'}


def get_entity_bbox(entity: ezdxf.entities.DXFEntity) -> Optional[List[float]]:
    """
    参数：
    entity：需要计算范围的实体

    返回：
    bbox_array：实体的轴对齐外接矩形 (min_x, min_y, max_x, max_y) 或 None
    """
    fallback = getattr(entity, "snapshot_bounds", None)
    try:
        ext = bbox.extents([entity])
    except Exception:
        return fallback
    if not ext.has_data:
        return fallback
    return [ext.extmin.x, ext.extmin.y, ext.extmax.x, ext.extmax.y]


def bbox_area(bbox_array: Optional[List[float]]) -> float:
    """
    计算 bbox 面积
    """
    if bbox_array is None:
        return -1.0
    min_x, min_y, max_x, max_y = bbox_array
    return max(0.0, max_x - min_x) * max(0.0, max_y - min_y)


def bbox_contains(outer_bbox: Optional[List[float]], inner_bbox: Optional[List[float]], tol: float = 1e-6) -> bool:
    """
    判断 outer_bbox 是否完全包围 inner_bbox
    """
    if outer_bbox is None or inner_bbox is None:
        return False

    omin_x, omin_y, omax_x, omax_y = outer_bbox
    imin_x, imin_y, imax_x, imax_y = inner_bbox

    return (
        omin_x - tol <= imin_x and
        omin_y - tol <= imin_y and
        omax_x + tol >= imax_x and
        omax_y + tol >= imax_y
    )


def _bbox_overlaps(bbox_a: List[float], bbox_b: List[float], tol: float = 1e-6) -> bool:
    """判断两个 bbox 是否有交集（边界接触也算）。"""
    if bbox_a is None or bbox_b is None:
        return False
    ax1, ay1, ax2, ay2 = bbox_a
    bx1, by1, bx2, by2 = bbox_b
    return (
        ax1 - tol <= bx2 and ax2 + tol >= bx1 and
        ay1 - tol <= by2 and ay2 + tol >= by1
    )


# ======================================================================
# 图纸结构分析 — 用于自动选择切分策略
# ======================================================================


def analyze_dxf_structure(
    dxf_path: str,
    known_keyword: str | List[str] | None = None,
    *,
    input_encoding=None,
) -> dict:
    """分析 DXF 图纸结构，返回切分策略建议。

    known_keyword: 已知的关键字（字符串或字符串列表）

    返回字段：
        status: "ok" | "needs_user_input"
        keyword: 检测到的关键字或 None
        keyword_candidates: 候选关键字列表
        keyword_locations: 关键字在图纸中的数量
        has_frames: 是否存在可用的外框
        frame_sizes: 检测到的外框尺寸范围 (min_dim, max_dim)
        frame_count: 可用的外框数量
        suggested_max_dim: 建议的 max_dim 值
        message: 用户提示信息（需要时）
    """
    import math
    from collections import Counter

    doc = read_source(dxf_path, input_encoding)
    msp = doc.modelspace()

    result: dict = {
        "status": "ok",
        "keyword": None,
        "keyword_candidates": [],
        "keyword_locations": 0,
        "has_frames": False,
        "frame_sizes": (0, 0),
        "frame_count": 0,
        "suggested_max_dim": OUTER_FRAME_MAX_DIM,
        "frame_entity_types": [],
        "message": "",
    }

    # 1. 收集所有文本
    text_counter: Counter = Counter()
    text_list: list[str] = []

    def _collect_text(entity, depth=0, max_depth=16):
        if depth > max_depth:
            return
        dt = entity.dxftype()
        if dt in ("TEXT", "MTEXT"):
            try:
                t = (entity.plain_text() if dt == "MTEXT" else entity.dxf.text).strip()
            except Exception:
                t = ""
            if t and len(t) < 50:
                text_counter[t] += 1
                text_list.append(t)
        elif dt == "INSERT":
            for ve in entity.virtual_entities():
                _collect_text(ve, depth + 1, max_depth)
            for attr in entity.attribs:
                _collect_text(attr, depth + 1, max_depth)
        elif dt == "ATTRIB":
            t = entity.dxf.text.strip()
            if t and len(t) < 50:
                text_counter[t] += 1
                text_list.append(t)

    for e in msp:
        _collect_text(e)

    # 2. 查找常见的切图关键字
    keyword_patterns = [
        "Drawing Number", "Drawing No", "DWG No", "DRAWING NUMBER",
        "图号", "图名", "图 号",
        "编号", "No.", "PAGE", "Page", "页码",
        "平面图", "立面图", "剖面图", "系统图", "示意图",
        "注册表", "搜索表", "汇总表", "汇总",
        "设备材料表", "材料表", "清单",
    ]

    found_keywords = []
    for kw in keyword_patterns:
        count = sum(1 for t in text_list if kw in t)
        if count > 0:
            found_keywords.append((kw, count))
    found_keywords.sort(key=lambda x: -x[1])

    # 优先使用用户指定的关键字
    known_list: List[str] = []
    if isinstance(known_keyword, str):
        known_list = [known_keyword]
    elif isinstance(known_keyword, list):
        known_list = known_keyword

    if known_list:
        result["keyword"] = known_list
    elif found_keywords:
        result["keyword"] = found_keywords[0][0]
        result["keyword_candidates"] = [kw for kw, _ in found_keywords[:5]]
    else:
        result["keyword"] = None

    # 统计已选关键字的位置数
    if known_list:
        selected_keywords = known_list
    elif found_keywords:
        selected_keywords = [found_keywords[0][0]]
    else:
        selected_keywords = []

    result["keyword_locations"] = sum(
        1 for t in text_list
        if any(kw in t for kw in selected_keywords)
    )

    # 3. 统计外框（INSERT/LWPOLYLINE/POLYLINE）
    frame_sizes: list[tuple[float, float, float, float]] = []
    frame_types: list[str] = []
    boundary_types = {"INSERT", "LWPOLYLINE", "POLYLINE"}

    for e in msp.query("*"):
        if e.dxftype() not in boundary_types:
            continue
        try:
            ext = bbox.extents([e])
            if not ext.has_data:
                continue
            w = ext.extmax.x - ext.extmin.x
            h = ext.extmax.y - ext.extmin.y
            min_side = min(w, h)
            max_side = max(w, h)
            # 排除太小的（< 5）和太大的（> 200000）
            if 5 < min_side and max_side < 200000:
                frame_sizes.append((w, h, min_side, max_side))
                frame_types.append(e.dxftype())
        except Exception:
            pass

    result["frame_count"] = len(frame_sizes)
    result["frame_entity_types"] = list(set(frame_types))

    if frame_sizes:
        min_dim = min(s[2] for s in frame_sizes)
        max_dim = max(s[3] for s in frame_sizes)
        result["frame_sizes"] = (min_dim, max_dim)
        # 找到适合子图的最大尺寸：取所有尺寸的中位数作为建议值
        all_max_sides = sorted(s[3] for s in frame_sizes)
        median_idx = len(all_max_sides) // 2
        suggested = max(all_max_sides[median_idx] * 1.5, 800)
        result["suggested_max_dim"] = max(800, min(suggested, 200000))
        result["has_frames"] = True
    else:
        # LINE 可能组合成边框
        line_count = len(list(msp.query("LINE")))
        if line_count > 10:
            result["has_frames"] = False
            result["suggested_max_dim"] = OUTER_FRAME_MAX_DIM
            if not found_keywords:
                result["status"] = "needs_user_input"
                result[
                    "message"
                ] = "图纸由大量 LINE 组成（无封闭多边形外框），建议使用 --bbox 指定范围切分或在 CAD 中确认是否有图框图层。"
        else:
            result["has_frames"] = False
            result["suggested_max_dim"] = OUTER_FRAME_MAX_DIM

    # 4. 判断是否可用全量切分
    has_keyword_locations = result["keyword_locations"] > 0
    has_enough_frames = result["has_frames"]

    if has_keyword_locations and has_enough_frames:
        result["status"] = "ok"
    elif has_keyword_locations and not has_enough_frames:
        result["status"] = "needs_user_input"
        result[
            "message"
        ] = (
            f'找到 {result["keyword_locations"]} 处关键字 "{", ".join(selected_keywords)}"，'
            f"但未找到足够的外框候选（仅 {result['frame_count']} 个）。"
            f"当前外框尺寸范围：{result['frame_sizes'][0]:.0f} ~ {result['frame_sizes'][1]:.0f}。"
            f"建议调整 max_dim 或使用 --bbox 指定范围。"
        )
    elif not has_keyword_locations and known_keyword is None:
        if found_keywords:
            result["status"] = "needs_user_input"
            candidates_str = ", ".join(f'"{kw}"({c})' for kw, c in found_keywords[:5])
            result[
                "message"
            ] = (
                f"未找到默认关键字，检测到可能的候选：{candidates_str}。"
                f"请指定 --keyword。"
            )
        else:
            result["status"] = "needs_user_input"
            result[
                "message"
            ] = "图纸中未检测到常见的切图关键字。请指定 --keyword 或使用 --bbox 指定范围。"
    elif not has_keyword_locations and known_keyword is not None:
        result["status"] = "needs_user_input"
        result[
            "message"
        ] = f'未找到关键字 "{known_keyword}"。请检查关键字是否正确，或使用 --bbox 指定范围。'

    return result


def find_outer_largest_boundary_bbox(
    target_bbox: List[float],
    boundary_entities: List[ezdxf.entities.DXFEntity],
    tol: float = 1e-6,
    max_dim: Optional[float] = None,
) -> Tuple[Optional[List[float]], Optional[ezdxf.entities.DXFEntity]]:
    """
    从 INSERT、LWPOLYLINE、POLYLINE 候选中，找到在空间上完全包围
    target_bbox 的最大面积边界。

    max_dim: 可选，排除任一边长（宽或高）超过此值的候选。
    """
    if target_bbox is None:
        return None, None

    target_area = bbox_area(target_bbox)
    largest_bbox = None
    largest_entity = None
    largest_area = -1.0

    for entity in boundary_entities:
        entity_bbox = getattr(entity, "temp_bbox", None)
        if entity_bbox is None:
            continue

        width = entity_bbox[2] - entity_bbox[0]
        height = entity_bbox[3] - entity_bbox[1]
        if width <= 0 or height <= 0:
            continue

        if max_dim is not None:
            if width > max_dim or height > max_dim:
                continue

        area = bbox_area(entity_bbox)
        if area <= target_area + tol:
            continue

        if bbox_contains(entity_bbox, target_bbox, tol=tol) and area > largest_area:
            largest_area = area
            largest_bbox = entity_bbox
            largest_entity = entity

    return largest_bbox, largest_entity


def find_outer_largest_insert_bbox(
    target_insert: ezdxf.entities.Insert,
    all_inserts: List[ezdxf.entities.Insert],
    tol: float = 1e-6,
    max_dim: Optional[float] = None,
) -> Optional[List[float]]:
    """兼容旧调用：只在 INSERT 候选中查找包围 target_insert 的最大边界。"""
    target_bbox = getattr(target_insert, "temp_bbox", None)
    if target_bbox is None:
        return None

    largest_bbox, _ = find_outer_largest_boundary_bbox(
        target_bbox,
        list(all_inserts),
        tol=tol,
        max_dim=max_dim,
    )
    if largest_bbox is not None:
        return largest_bbox

    return target_bbox


def is_entity_in_bbox(
    bbox_array: Optional[List[float]],
    entity: ezdxf.entities.DXFEntity,
    tol: float = ENTITY_IN_BBOX_TOLERANCE
) -> bool:
    """
    判断一个DXF实体是否落在给定的边界框范围内。

    参数:
    bbox_array (list): 包含边界框坐标的列表 [min_x, min_y, max_x, max_y]。
    entity (ezdxf.entities.*): 要检查的DXF实体对象。
    tol (float): 容忍度。

    返回:
    bool: 如果实体在边界框内则返回 True，否则返回 False。
    """
    if bbox_array is None:
        print("警告: 提供的边界框无效。")
        return False

    min_x, min_y, max_x, max_y = bbox_array

    try:
        if hasattr(entity, "temp_bbox") and entity.temp_bbox:
            tbox = entity.temp_bbox

            if abs(tbox[0]-557)<1 and abs(tbox[1]-762)<1:
                print("debug")

            # 整体落入边界框，带容忍度
            if (
                min_x - tol <= tbox[0] and
                min_y - tol <= tbox[1] and
                tbox[2] <= max_x + tol and
                tbox[3] <= max_y + tol
            ):
                return True

            # 对 TEXT / INSERT 放宽到中心点判断，带容忍度
            elif entity.dxftype() == 'TEXT' or entity.dxftype() == 'INSERT':
                cx = (tbox[0] + tbox[2]) / 2
                cy = (tbox[1] + tbox[3]) / 2
                if (
                    min_x - tol <= cx <= max_x + tol and
                    min_y - tol <= cy <= max_y + tol
                ):
                    return True

        return False

    except Exception:
        return False


def has_text_in_block(insert_entity: ezdxf.entities.DXFEntity, keywords: List[str]) -> bool:
    """
    检查块参照中是否包含包含需要的文本
    """
    try:
        for nested_entity in insert_entity.virtual_entities():
            if nested_entity.dxftype() == 'TEXT' and any(keyword in nested_entity.dxf.text for keyword in keywords):
                return True
    except Exception as e:
        print(f"处理块参照时出错: {e}")
        return False

    return False


def _get_text_value(entity: ezdxf.entities.DXFEntity) -> str:
    entity_type = entity.dxftype()
    if entity_type in {'TEXT', 'ATTRIB', 'ATTDEF'}:
        return str(getattr(entity.dxf, 'text', '') or '')
    if entity_type == 'MTEXT':
        try:
            return str(entity.plain_text() or '')
        except Exception:
            return str(getattr(entity, 'text', '') or '')
    return ''


def _iter_insert_text_entities(
    insert_entity: ezdxf.entities.Insert,
    depth: int = 0,
    max_depth: int = 8,
):
    """递归展开 INSERT，返回已经变换到模型空间坐标的文本实体。"""
    if depth > max_depth:
        return

    try:
        virtual_entities = insert_entity.virtual_entities()
    except Exception:
        return

    for nested_entity in virtual_entities:
        entity_type = nested_entity.dxftype()
        if entity_type in {'TEXT', 'MTEXT'}:
            yield nested_entity
        elif entity_type == 'INSERT':
            yield from _iter_insert_text_entities(
                nested_entity,
                depth=depth + 1,
                max_depth=max_depth,
            )


def find_drawing_number_markers(
    source_msp: ezdxf.layouts.Modelspace,
    keyword: str | List[str] = DEFAULT_SPLIT_KEYWORD,
) -> List[Tuple[List[float], Optional[ezdxf.entities.Insert], str]]:
    """定位 Drawing Number 的实际空间 bbox，以及它所属的顶层 INSERT。

    支持多个关键字（列表），匹配任一关键字即视为标记。
    """
    markers: List[Tuple[List[float], Optional[ezdxf.entities.Insert], str]] = []
    seen_bboxes = set()

    if isinstance(keyword, str):
        keywords = [kw.strip() for kw in keyword.split(",") if kw.strip()]
    else:
        keywords = [kw.strip() for kw in keyword if kw.strip()]

    def append_marker(
        text_entity: ezdxf.entities.DXFEntity,
        owner_insert: Optional[ezdxf.entities.Insert],
    ) -> None:
        text_value = _get_text_value(text_entity).strip()
        text_cf = text_value.casefold()
        matched_kw = None
        for kw in keywords:
            if kw.casefold() in text_cf:
                matched_kw = kw
                break
        if matched_kw is None:
            return

        text_bbox = get_entity_bbox(text_entity)
        if text_bbox is None:
            return

        bbox_key = tuple(round(value, 6) for value in text_bbox)
        if bbox_key in seen_bboxes:
            return

        seen_bboxes.add(bbox_key)
        markers.append((text_bbox, owner_insert, matched_kw))

    for entity in source_msp:
        entity_type = entity.dxftype()
        if entity_type in {'TEXT', 'MTEXT'}:
            append_marker(entity, None)
            continue

        if entity_type != 'INSERT':
            continue

        for attrib in getattr(entity, 'attribs', []):
            append_marker(attrib, entity)
        for text_entity in _iter_insert_text_entities(entity):
            append_marker(text_entity, entity)

    return markers


def get_marker_page(
    marker_bbox: List[float],
    owner_insert: Optional[ezdxf.entities.Insert],
    boundary_entities: List[ezdxf.entities.DXFEntity],
) -> str:
    """取得 Drawing Number 所属页码；必要时按空间关系寻找最近的 PAGE INSERT。

    优先读取 owner_insert 的 ATTRIB 'PAGE'；
    如果没有，尝试在 INSERT 块内找紧邻关键字前缀的楼层号文字；
    最后按空间关系找最近的带 PAGE 属性的 INSERT。
    """
    import re

    if owner_insert is not None:
        page = str(owner_insert.get_attrib_text('PAGE') or '').strip()
        if page:
            return page

        # 从 INSERT 块文本中提取楼层编号
        texts = []
        for ve in owner_insert.virtual_entities():
            if ve.dxftype() == 'TEXT':
                texts.append(ve.dxf.text.strip())

        # 方法1: 找含 "m" 结尾的数字（如 "28.000m" "15.500m"）
        for t in texts:
            m = re.search(r'([\d.]+)\s*m$', t)
            if m:
                return m.group(1)

        # 方法2: 找 "%%P" 前缀的数字（如 "%%P0.000"）
        for t in texts:
            m = re.search(r'%%P([\d.-]+)', t)
            if m:
                return m.group(1)

        # 方法3: 找独立整数/小数（非纯数字但含数字的短串）在 "平面图" 之前
        plane_idx = None
        for i, t in enumerate(texts):
            if '平面图' in t:
                plane_idx = i
                break
        if plane_idx is not None and plane_idx > 0:
            for t in texts[:plane_idx]:
                m = re.search(r'^([\d.]+)', t)
                if m:
                    return m.group(1)

    page_candidates = []
    for entity in boundary_entities:
        if entity.dxftype() != 'INSERT':
            continue
        page = str(entity.get_attrib_text('PAGE') or '').strip()
        entity_bbox = getattr(entity, 'temp_bbox', None)
        if not page or entity_bbox is None:
            continue
        if bbox_contains(entity_bbox, marker_bbox):
            page_candidates.append((bbox_area(entity_bbox), page))

    if not page_candidates:
        return '0'

    # PAGE 属性通常位于最小的标题栏 INSERT 中。
    return min(page_candidates, key=lambda item: item[0])[1]


def has_full_text_in_block(insert_entity: ezdxf.entities.DXFEntity, keywords: List[str]) -> bool:
    """
    检查块参照中是否包含完全匹配需要的文本
    """
    try:
        for nested_entity in insert_entity.virtual_entities():
            if nested_entity.dxftype() == 'TEXT' and any(keyword == nested_entity.dxf.text for keyword in keywords):
                return True
    except Exception as e:
        print(f"处理块参照时出错: {e}")
        return False

    return False


def _is_register_in_doc(doc: ezdxf.document.Drawing) -> bool:
    """检查 DXF 文档中是否包含注册表特征文本（SYMBOL、DESCRIPTION 等表头）。"""
    for entity in doc.modelspace():
        if entity.dxftype() == 'TEXT' and any(kw == entity.dxf.text for kw in REGISTER_KEYWORDS):
            return True
        if entity.dxftype() == 'INSERT' and has_full_text_in_block(entity, REGISTER_KEYWORDS):
            return True
    return False


def _determine_subdrawing_type(doc: ezdxf.document.Drawing, matched_keyword: str) -> str:
    """根据子图内容和关键字判定子图类型名称。

    规则：
    1. 子图中含有 REGISTER_KEYWORDS（SYMBOL/DESCRIPTION/QTY 等）→ "注册表"
    2. 否则如果 matched_keyword 是通用图框标签（Drawing Number/Page/编号 等）→ "搜索表"
    3. 否则保留 matched_keyword 原值（如"平面图"、"汇总表"等有意义的分类名）
    """
    if _is_register_in_doc(doc):
        return '注册表'

    if matched_keyword in GENERIC_LABEL_KEYWORDS:
        return '搜索表'

    return matched_keyword


def import_entities_in_bbox(
    source_msp: ezdxf.layouts.Modelspace,
    target_doc: ezdxf.document.Drawing,
    source_doc: ezdxf.document.Drawing,
    bbox_array: Optional[List[float]],
    *,
    diagnostics=None,
) -> Tuple[int, bool]:
    """
    将源模型空间中位于边界框内且类型匹配的实体导入到目标文档。
    使用 Importer 确保依赖项（如块定义）也被正确导入。

    参数：
    source_msp: 源dxf空间
    target_doc: 目标写入的dxf文件
    source_doc: 源dxf文件
    bbox_array: 边框范围

    返回：
    entities_imported_count: 写入新文件的实体数
    is_register: 是否是注册表
    """
    # Importer silently skips 3DSOLID and REGION, including members of
    # equipment blocks. Load the selected dependency graph for ACIS drawings.
    binary_bodies = source_doc.acdsdata.has_records
    handles = set()
    importer = None if binary_bodies else Importer(source_doc, target_doc)
    target_doc.units = source_doc.units
    target_msp = target_doc.modelspace()
    is_register = False

    for entity in source_msp:
        kind = entity.dxftype()
        bounds = getattr(entity, "temp_bbox", None)
        selected = is_entity_in_bbox(bbox_array, entity)
        crosses = (
            diagnostics is not None and _bbox_overlaps(bbox_array, bounds)
            and not bbox_contains(bbox_array, bounds)
        )
        if selected:
            try:
                if kind == 'TEXT' and entity.dxf.text in REGISTER_KEYWORDS:
                    is_register = True
                elif kind == 'INSERT' and has_full_text_in_block(entity, REGISTER_KEYWORDS):
                    is_register = True

                if binary_bodies:
                    handles.add(entity.dxf.handle)
                    if crosses:
                        diagnostics["retained_crossing"][kind] += 1
                    continue

                # Importer 只登记尺寸样式与箭头，尺寸自身的匿名几何块要显式复制。
                dim_block = None
                if kind == "DIMENSION" and entity.get_geometry_block() is not None:
                    dim_block = importer.import_block(entity.dxf.geometry)
                before = len(target_msp)
                importer.import_entity(entity)
                if len(target_msp) == before:
                    raise ValueError("导入器未复制该实体")
                if dim_block:
                    target_msp[-1].dxf.geometry = dim_block
                if crosses:
                    diagnostics["retained_crossing"][kind] += 1
            except Exception as e:
                if diagnostics is not None:
                    diagnostics["import_failed"][kind] += 1
                print(f"  警告: 导入实体 {kind} (句柄: {entity.dxf.handle}) 时出错: {e}")
        elif crosses:
            diagnostics["omitted_crossing"][kind] += 1

    if binary_bodies:
        loader = xref.Loader(source_doc, target_doc)
        loader.load_modelspace(filter_fn=lambda entity: entity.dxf.handle in handles)
        loader.execute()
        if len(target_msp) != len(handles):
            raise ValueError("Incomplete model-space copy")
    else:
        importer.finalize()
    return len(target_msp), is_register


def _safe_filename(name):
    if any(ord(c) < 32 or c in '/\\:*?"<>|' for c in name):
        raise ValueError("子图文件名含非法字符")
    return name


def separate_design(input_filename, output_directory, max_dim: Optional[float] = None, keyword=None, *, input_encoding=None):
    """按关键字全量切分 DXF。

    参数：
        input_filename: 源 DXF 文件路径
        output_directory: 输出根目录
        max_dim: 外框最大边长限制；None 时使用 OUTER_FRAME_MAX_DIM
        keyword: 切图关键字（字符串或字符串列表）；None 时使用 DEFAULT_SPLIT_KEYWORD
    """
    if max_dim is None:
        max_dim = OUTER_FRAME_MAX_DIM
    if keyword is None:
        keyword = DEFAULT_SPLIT_KEYWORD

    filename = os.path.basename(input_filename)
    output_directory = os.path.join(output_directory, os.path.splitext(filename)[0])

    os.makedirs(output_directory, exist_ok=True)
    doc = read_source(input_filename, input_encoding)
    msp = doc.modelspace()

    boundary_entities: List[ezdxf.entities.DXFEntity] = []
    boundary_entity_types = {'INSERT', 'LWPOLYLINE', 'POLYLINE'}

    for entity in msp.query('*'):
        bbox_array = get_entity_bbox(entity)
        if bbox_array is not None:
            entity.temp_bbox = bbox_array
            if entity.dxftype() in boundary_entity_types:
                boundary_entities.append(entity)
        else:
            print(entity)

    drawing_number_markers = find_drawing_number_markers(msp, keyword=keyword)

    print(f"找到 {len(drawing_number_markers)} 个 {keyword}。")

    seen_bbox_keys: set[tuple[float, float, float, float]] = set()
    page_counter = 0
    output_size = 0

    for marker_bbox, owner_insert, matched_keyword in drawing_number_markers:
        _ = get_marker_page(marker_bbox, owner_insert, boundary_entities)
        bbox_array, boundary_entity = find_outer_largest_boundary_bbox(
            marker_bbox,
            boundary_entities,
            max_dim=max_dim,
        )

        if bbox_array is None:
            print(f"跳过 marker，因为找不到包围 Drawing Number 的有效边界框。")
            continue

        # 用外框位置去重（相同外框跳过）
        bbox_key = tuple(round(v, 0) for v in bbox_array)
        if bbox_key in seen_bbox_keys:
            print(f"  跳过重复外框")
            continue
        seen_bbox_keys.add(bbox_key)
        if page_counter >= 128:
            raise ValueError("Too many subdrawings (limit 128)")
        page_counter += 1
        page = str(page_counter)

        boundary_type = boundary_entity.dxftype() if boundary_entity is not None else 'UNKNOWN'
        boundary_width = bbox_array[2] - bbox_array[0]
        boundary_height = bbox_array[3] - bbox_array[1]
        print(
            f"图{page}：使用 {boundary_type} 外边界，"
            f"尺寸 {boundary_width:.3f} x {boundary_height:.3f}"
        )

        new_doc = ezdxf.new(dxfversion=max(doc.dxfversion, "AC1021"))

        entities_imported_count, _ = import_entities_in_bbox(
            source_msp=msp,
            target_doc=new_doc,
            source_doc=doc,
            bbox_array=bbox_array
        )

        # 判定子图类型：注册表 / 搜索表 / 关键字原名
        file = _determine_subdrawing_type(new_doc, matched_keyword)

        output_filename = _safe_filename(f'{filename.replace(".dxf", "")}_图{page}_{file}.dxf')
        full_output_path = os.path.join(output_directory, output_filename)

        new_doc.saveas(full_output_path)
        output_size += os.path.getsize(full_output_path)
        if output_size > 256 * 1024 * 1024:
            raise ValueError("Subdrawing output limit exceeded")
        print(f"  新文件已保存为: {output_filename}")

    print("\n处理完成。")


def find_marker_in_bbox(
    source_msp: ezdxf.layouts.Modelspace,
    bbox_array: List[float],
    keyword: str | List[str] = DEFAULT_SPLIT_KEYWORD,
) -> Tuple[Optional[str], str]:
    """在 bbox 范围内查找指定关键字的 marker，返回 (page, file_type)。

    file_type 取值：'注册表' 或 '搜索表'
    """
    markers = find_drawing_number_markers(source_msp, keyword=keyword)

    page = None
    is_register = False

    for marker_bbox, owner_insert, _matched_keyword in markers:
        if bbox_contains(bbox_array, marker_bbox):
            p = get_marker_page(marker_bbox, owner_insert, [])
            if p and p != '0':
                page = p

    # 检查范围内是否有注册表特征文本
    for entity in source_msp:
        if entity.dxftype() == 'TEXT' and any(kw == entity.dxf.text for kw in REGISTER_KEYWORDS):
            if is_entity_in_bbox(bbox_array, entity):
                is_register = True
                break
        elif entity.dxftype() == 'INSERT':
            if has_full_text_in_block(entity, REGISTER_KEYWORDS):
                if is_entity_in_bbox(bbox_array, entity):
                    is_register = True
                    break

    if page is None:
        page = '0'

    file_type = '注册表' if is_register else '搜索表'
    return page, file_type


def separate_by_bbox(
    input_filename: str,
    output_directory: str,
    xmin: float, ymin: float,
    xmax: float, ymax: float,
    keyword: str | List[str] = DEFAULT_SPLIT_KEYWORD,
    max_dim: Optional[float] = None,
    *,
    input_encoding=None,
    follow_frames: bool = False,
) -> dict:
    """按指定 WCS 矩形范围（左下-右上）切分子图。

    默认按用户指定范围保存一张子图。仅在 follow_frames 开启时查找子图外框。

    参数：
        input_filename: 源 DXF 文件路径
        output_directory: 输出根目录
        xmin, ymin, xmax, ymax: WCS 矩形范围
        keyword: 切图关键字，用于识别子图页码
        max_dim: 外框最大边长限制；None 时使用 OUTER_FRAME_MAX_DIM

    返回：
        {"output_files": [...], "found_count": int, "mode": str}
    """
    if max_dim is None:
        max_dim = OUTER_FRAME_MAX_DIM

    from pathlib import Path

    input_path = Path(input_filename)
    filename = input_path.name
    output_dir = Path(output_directory) / input_path.stem
    output_dir.mkdir(parents=True, exist_ok=True)

    doc = read_source(input_filename, input_encoding)
    msp = doc.modelspace()

    user_bbox = [xmin, ymin, xmax, ymax]
    log_lines: list[str] = []

    # 计算全图实体的 bbox，收集可能的边界实体
    boundary_entities: List[ezdxf.entities.DXFEntity] = []
    boundary_entity_types = {'INSERT', 'LWPOLYLINE', 'POLYLINE'}

    for entity in msp.query('*'):
        bbox_array = get_entity_bbox(entity)
        if bbox_array is not None:
            entity.temp_bbox = bbox_array
            if entity.dxftype() in boundary_entity_types:
                boundary_entities.append(entity)

    # 找到 Drawing Number markers（子图标识）
    markers = find_drawing_number_markers(msp, keyword=keyword) if follow_frames else []
    log_lines.append(f"在全图中找到 {len(markers)} 个关键字标记")

    # 筛选在用户范围内部或与用户范围相交的 marker
    candidate_markers = []
    for marker_bbox, owner_insert, matched_keyword in markers:
        if bbox_contains(user_bbox, marker_bbox, tol=ENTITY_IN_BBOX_TOLERANCE):
            candidate_markers.append((marker_bbox, owner_insert, matched_keyword))
        elif _bbox_overlaps(user_bbox, marker_bbox, tol=ENTITY_IN_BBOX_TOLERANCE):
            candidate_markers.append((marker_bbox, owner_insert, matched_keyword))

    log_lines.append(f"在用户范围内找到 {len(candidate_markers)} 个关键字标记")

    # 用于去重已切分的子图（按外框 bbox 四舍五入去重）
    seen_bbox_keys: set[tuple[float, float, float, float]] = set()
    output_files: list[str] = []

    if candidate_markers:
        for marker_bbox, owner_insert, matched_keyword in candidate_markers:
            # 找到包围这个 marker 的最大外框（子图边框）
            found_bbox, boundary_entity = find_outer_largest_boundary_bbox(
                marker_bbox, boundary_entities, max_dim=max_dim,
            )
            if found_bbox is None:
                log_lines.append(f"跳过 marker（找不到有效外框）")
                continue

            # 去重：检查这个外框是否已处理过
            bbox_key = tuple(round(v, 2) for v in found_bbox)
            if bbox_key in seen_bbox_keys:
                continue
            seen_bbox_keys.add(bbox_key)

            # 页码识别
            page = None
            p = get_marker_page(marker_bbox, owner_insert, boundary_entities)
            if p and p != '0':
                page = p

            if page is None:
                page = '0'

            boundary_type = boundary_entity.dxftype() if boundary_entity is not None else 'UNKNOWN'
            bw = found_bbox[2] - found_bbox[0]
            bh = found_bbox[3] - found_bbox[1]

            # 导出
            new_doc = ezdxf.new(dxfversion=max(doc.dxfversion, "AC1021"))
            entities_imported_count, _ = import_entities_in_bbox(
                source_msp=msp, target_doc=new_doc, source_doc=doc,
                bbox_array=found_bbox,
            )

            # 判定子图类型：注册表 / 搜索表 / 关键字原名
            file_type = _determine_subdrawing_type(new_doc, matched_keyword)
            log_lines.append(f"图{page}（{file_type}）：{boundary_type}，尺寸 {bw:.3f} x {bh:.3f}")

            output_filename = _safe_filename(f'{filename.replace(".dxf", "")}_图{page}_{file_type}.dxf')
            full_output_path = output_dir / output_filename
            new_doc.saveas(str(full_output_path))
            output_files.append(str(full_output_path.resolve()))
            log_lines.append(f"  保存: {output_filename}（{entities_imported_count} 个实体）")
    else:
        # 范围内没有子图标记，直接用用户范围导出
        log_lines.append("使用用户指定的范围导出")
        found_bbox = user_bbox
        page = '0'
        file_type = '范围'

        new_doc = ezdxf.new(dxfversion=max(doc.dxfversion, "AC1021"))
        diagnostics = {
            "retained_crossing": Counter(),
            "omitted_crossing": Counter(),
            "import_failed": Counter(),
        }
        entities_imported_count, _ = import_entities_in_bbox(
            source_msp=msp, target_doc=new_doc, source_doc=doc,
            bbox_array=found_bbox,
            diagnostics=diagnostics,
        )
        output_filename = _safe_filename(f'{filename.replace(".dxf", "")}_图{page}_{file_type}.dxf')
        if entities_imported_count:
            full_output_path = output_dir / output_filename
            new_doc.saveas(str(full_output_path))
            output_files.append(str(full_output_path.resolve()))
            log_lines.append(f"  保存: {output_filename}（{entities_imported_count} 个实体）")
        else:
            log_lines.append("框内没有可导出的实体")

    for line in log_lines:
        print(line)

    return {
        "output_files": output_files,
        "found_count": len(output_files),
        "mode": "bbox",
        **({"entity_count": entities_imported_count, "boundary": diagnostics}
           if not candidate_markers else {}),
    }


def main():
    # 4738.875.952J Cable Diagram for Secondary Power Distribution Boards (above DK9)
    file_list = ['4738.871.951K Cable Diagram for Main Switchboards.dxf']
    import time
    start_time = time.time()
    for filename in file_list:
        current_directory = os.getcwd()
        input_filename = os.path.join(current_directory, "dxf_dataset", filename)

        doc = ezdxf.readfile(input_filename)
        msp = doc.modelspace()

        output_directory = os.path.join(
            current_directory,
            "dxf_dataset/切图结果",
            filename.replace(".dxf", '')
        )
        os.makedirs(output_directory, exist_ok=True)

        insert_entities: List[ezdxf.entities.Insert] = []
        candidate_frame_insert_entities: List[ezdxf.entities.Insert] = []

        keywords = ['Drawing Number']

        for entity in msp.query('*'):
            bbox_array = get_entity_bbox(entity)
            if bbox_array is not None:
                entity.temp_bbox = bbox_array
                if 200<(bbox_array[2]-bbox_array[0])<250 and 250<(bbox_array[3]-bbox_array[1])<400:     # 先做筛选，减少计算量
                    candidate_frame_insert_entities.append(entity)
                    print(bbox_array)
            else:
                print(entity)

        for entity in msp.query('INSERT'):
            if entity.dxf.layer == '原图框隐藏':
                continue
            if has_text_in_block(entity, keywords):
                insert_entities.append(entity)

        print(f"找到 {len(insert_entities)} 个表格。")

        for insert_entity in insert_entities:
            # 获取表格的页码
            attr = insert_entity.get_attrib_text('PAGE')
            page = ''.join(attr) if attr else 0

            print(f"\n--- 处理图{page}，(块名: {insert_entity.dxf.name}) ---")

            # 不直接使用当前 insert_entity 的 bbox，
            # 而是找它外部面积最大的、且完全包围它的 INSERT 的 bbox
            bbox_array = find_outer_largest_insert_bbox(insert_entity, candidate_frame_insert_entities) # 新增逻辑

            if bbox_array is None:
                print("跳过，因为无法计算有效边界框。")
                continue

            # 创建新的 DXF 文档
            new_doc = ezdxf.new(dxfversion=doc.dxfversion)

            # 遍历原始文件的所有实体
            entities_imported_count, is_register = import_entities_in_bbox(
                source_msp=msp,
                target_doc=new_doc,
                source_doc=doc,
                bbox_array=bbox_array
            )
            # print(f"  已将 {entities_imported_count} 个实体复制到新文件中。")

            if is_register:
                file = '注册表'
            else:
                file = '搜索表'

            output_filename = _safe_filename(f"{filename.replace('.dxf','')}_图{page}_{file}.dxf")
            full_output_path = os.path.join(output_directory, output_filename)
            new_doc.saveas(full_output_path)
            print(f"  新文件已保存为: {full_output_path}")

        print("\n处理完成。")
    end_time = time.time()
    print(f"总耗时: {end_time - start_time:.2f} 秒")

if __name__ == "__main__":
    main()
