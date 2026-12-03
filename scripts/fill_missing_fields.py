#!/usr/bin/env python3
"""补全旧标注 JSON 缺少的字段，值取自 config/labels.json 的 defaults。

早期保存的 JSON 没有后来新增的字段（例如 device_model）。在仓库根目录运行，Python 环境与后端相同：

    python scripts/fill_missing_fields.py /标注数据目录            # 只预览，不改任何文件
    python scripts/fill_missing_fields.py /标注数据目录 --write    # 确认后写入

只处理图片旁边的同名 JSON（含子目录），只在 annotations 中添加缺少的字段：已有的值（包括 null）、
其他内容和 updated_at 都不变。写入前把要改的原文件打包到 logs/，需要恢复时运行：

    python -m zipfile -e logs/备份文件.zip /标注数据目录

注意：
  - device_model 默认是 null，表示“未指定”：字段补齐了，但导出训练数据时仍默认跳过这些图片。
    整个目录都是同一型号时，先把 defaults.device_model 改成该型号再运行；已经补成 null 的不会再改。
  - 食物、容器、附件的“无”表示确认没有。预览中如果出现这几个字段，先确认图片里确实没有，
    或用 --field 只补指定的字段。
  - 尽量在没有人标注时运行：别人正在编辑的图片被补全后，对方保存时会提示“保存冲突”，需要重新进入该图片。
"""

from __future__ import annotations

import argparse
import json
import os
import stat
import sys
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from backend.core.constants import LABEL_CONFIG
from backend.core.label_config import BUILTIN_DEFAULTS, FIELD_NAMES
from backend.repositories.annotation_repository import (
    AnnotationRepository,
    InvalidAnnotationFileError,
    _create_atomic_temporary_file,
)


BACKUP_DIR = PACKAGE_ROOT / "logs"


@dataclass
class Pending:
    """一个需要补全的 JSON：document 是补全后的内容，original 是读取时的原始字节。"""

    sidecar: Path
    relative: str
    original: bytes
    document: dict[str, Any]
    missing: list[str]


def die(message: str, code: int = 2) -> None:
    print(f"错误：{message}", file=sys.stderr)
    raise SystemExit(code)


def fill_document(document: dict[str, Any], fields: list[str]) -> list[str]:
    """在 annotations 中补上缺少的字段，返回补了哪些；已有字段的值不变，未知字段排在最后。"""
    annotations = document["annotations"]
    missing = [name for name in fields if name not in annotations]
    if missing:
        ordered = {
            name: annotations.get(name, LABEL_CONFIG.defaults[name])
            for name in FIELD_NAMES
            if name in annotations or name in missing
        }
        document["annotations"] = {**ordered, **annotations}
    return missing


def scan(repository: AnnotationRepository, fields: list[str]) -> tuple[list[Pending], list[str], set[Path]]:
    """返回需要补全的 JSON、无法读取的 JSON（含原因）和所有图片旁的 JSON。"""
    pending: list[Pending] = []
    unreadable: list[str] = []
    sidecars: set[Path] = set()
    for image in sorted(repository._iter_image_paths()):
        sidecar = repository.sidecar_path(image)
        if sidecar in sidecars or not os.path.lexists(sidecar):  # 同名不同扩展名的图片共用一个 JSON
            continue
        sidecars.add(sidecar)
        relative = sidecar.relative_to(repository.data_dir).as_posix()
        try:
            relative.encode("utf-8")
        except UnicodeEncodeError:  # 例如 Linux 上 GBK 编码的文件名：无法备份，标注台也打不开这样的目录
            unreadable.append(f"{relative}：文件名不是 UTF-8 编码")
            continue
        try:
            repository.checked_sidecar_path(image)
            original = sidecar.read_bytes()
            document = json.loads(original.decode("utf-8-sig"))
            if not isinstance(document, dict) or not isinstance(document.get("annotations"), dict):
                raise ValueError("缺少 annotations 对象")
        except (InvalidAnnotationFileError, OSError, ValueError) as exc:
            unreadable.append(f"{relative}：{exc}")
            continue
        missing = fill_document(document, fields)
        if missing:
            pending.append(Pending(sidecar, relative, original, document, missing))
    return pending, unreadable, sidecars


def back_up(pending: list[Pending], data_dir: Path) -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    path = BACKUP_DIR / f"json-backup_{data_dir.name or 'data'}_{datetime.now():%Y%m%d_%H%M%S}.zip"
    with ZipFile(path, "x") as archive:
        for item in pending:
            info = ZipInfo.from_file(item.sidecar, item.relative, strict_timestamps=False)
            archive.writestr(info, item.original, compress_type=ZIP_DEFLATED)
    return path


def write_document(item: Pending) -> None:
    """与标注台保存时相同的原子替换；读取之后文件又被改动时放弃，不覆盖别人的标注。"""
    encoded = (json.dumps(item.document, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    mode = stat.S_IMODE(item.sidecar.stat().st_mode)
    descriptor, temporary = _create_atomic_temporary_file(item.sidecar, mode)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(encoded)
            stream.flush()
            os.fsync(stream.fileno())
        if item.sidecar.read_bytes() != item.original:
            raise OSError("运行期间被改动，已跳过")
        os.replace(temporary, item.sidecar)
    finally:
        temporary.unlink(missing_ok=True)


def print_examples(title: str, lines: list[str], limit: int = 10) -> None:
    print(f"{title}：{len(lines)} 个", file=sys.stderr)
    for line in lines[:limit]:
        print(f"  - {line}", file=sys.stderr)
    if len(lines) > limit:
        print(f"  …… 其余 {len(lines) - limit} 个未列出", file=sys.stderr)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("data_dir", type=Path, help="标注数据目录，包含子目录")
    parser.add_argument("--field", action="append", choices=FIELD_NAMES, metavar="字段",
                        help=f"只补这个字段，可重复；默认补全部字段：{', '.join(FIELD_NAMES)}")
    parser.add_argument("--write", action="store_true", help="写入文件；不加时只预览")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    fields = args.field or list(FIELD_NAMES)
    try:
        repository = AnnotationRepository.open_existing(args.data_dir)
    except OSError as exc:
        die(str(exc))
    data_dir = repository.data_dir

    pending, unreadable, sidecars = scan(repository, fields)
    others = sum(path not in sidecars for path in data_dir.rglob("*.json"))
    print(f"数据目录：{data_dir}")
    print(f"默认值来自：{LABEL_CONFIG.path}")
    print(f"图片旁的标注 JSON {len(sidecars)} 个：需要补全 {len(pending)} 个，"
          f"不缺字段 {len(sidecars) - len(pending) - len(unreadable)} 个，无法读取 {len(unreadable)} 个")
    if others:
        print(f"另有 {others} 个 JSON 旁边没有同名图片，不处理")
    counts = Counter(name for item in pending for name in item.missing)
    for name in FIELD_NAMES:
        if not counts[name]:
            continue
        default = LABEL_CONFIG.defaults[name]
        print(f"  {name}：{counts[name]} 个，补为 {json.dumps(default, ensure_ascii=False)}")
        if default != BUILTIN_DEFAULTS[name]:
            current = json.dumps(BUILTIN_DEFAULTS[name], ensure_ascii=False)
            print(f"    注意：标注台现在把缺少的 {name} 当作 {current}，补上后这些图片的标注会变成上面的值")
    if unreadable:
        print_examples("无法读取，不处理", unreadable)

    if not pending:
        print("没有需要补全的 JSON。")
        return 0
    if not args.write:
        print("以上是预览，没有改动任何文件。确认无误后加 --write 写入。")
        return 0

    try:
        backup = back_up(pending, data_dir)
    except OSError as exc:
        die(f"无法备份到 {BACKUP_DIR}，没有改动任何标注：{exc}", 1)
    print(f"原文件已备份到：{backup}")
    failed = []
    for item in pending:
        try:
            write_document(item)
        except (OSError, ValueError) as exc:  # ValueError：内容含无法写成 UTF-8 的字符
            failed.append(f"{item.relative}：{exc}")
    print(f"已补全 {len(pending) - len(failed)} 个 JSON。")
    if failed:
        print_examples("没有写入，请重新运行一次", failed)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
