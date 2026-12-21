"""统一分析和切图使用的 DXF 解码方式。"""

import io
import json
import os
import re
from pathlib import Path

import ezdxf
from ezdxf.filemanagement import dxf_file_info
from ezdxf.lldxf.validator import is_binary_dxf_file


def source_encoding(filename, explicit=None):
    if is_binary_dxf_file(filename):
        if explicit:
            raise ValueError("二进制 DXF 不支持指定文本编码")
        return None
    if explicit:
        return explicit

    declared = dxf_file_info(filename).encoding
    if declared == "utf-8":
        return declared

    # 一些旧版本 DXF 声明 ANSI，文件却已转存为 UTF-8。
    raw = Path(filename).read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return declared
    if not raw.isascii() and any("\u3400" <= char <= "\u9fff" for char in text):
        return "utf-8-sig"
    return declared


def read_source(filename, explicit=None):
    doc = _read_document(filename, explicit)
    supplemental = os.environ.get("ET_CAD_SNAPSHOT_BOUNDS")
    if supplemental:
        with open(supplemental, encoding="utf-8") as source:
            bounds = dict(json.load(source))
        for entity in doc.modelspace():
            if entity.dxf.handle in bounds:
                entity.snapshot_bounds = bounds[entity.dxf.handle]
    return doc


def _read_document(filename, explicit=None):
    encoding = source_encoding(filename, explicit)
    try:
        try:
            return ezdxf.readfile(filename, encoding=encoding, errors="strict")
        except IndexError:
            # Some viewer exports omit the values of optional UCS names.
            # Repair only these empty HEADER groups in memory, never the signed snapshot.
            if not encoding:
                raise
            text = Path(filename).read_text(encoding=encoding, errors="strict")
            header, end, rest = text.partition("\n0\nENDSEC\n")
            if not end or not header.startswith("0\nSECTION\n2\nHEADER\n"):
                raise
            cleaned = re.sub(r"(?m)^9\n\$UCS(?:BASE|NAME)\n(?=9\n)", "", header)
            if cleaned == header:
                raise
            return ezdxf.read(io.StringIO(cleaned + end + rest))
    except UnicodeDecodeError as error:
        raise ValueError(
            f"DXF 无法用 {encoding} 解码，请核对实际编码后用 --input-encoding 指定"
        ) from error
