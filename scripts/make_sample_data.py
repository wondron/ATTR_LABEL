#!/usr/bin/env python3
"""用 Pillow 生成可供标注工具列出的样例数据目录。"""

from __future__ import annotations

import argparse
import io
import json
import sys
from datetime import datetime, timezone
from pathlib import Path


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from PIL import Image

from backend.core.constants import ANNOTATION_VERSION
from backend.schemas.annotations import AnnotationValues


def utc_now_iso() -> str:
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def die(message: str, code: int = 2) -> None:
    print(f"错误：{message}", file=sys.stderr)
    raise SystemExit(code)


def ensure_empty_target(target: Path) -> None:
    if not target.exists():
        target.mkdir(parents=True)
        return
    if not target.is_dir():
        die(f"目标已存在且不是目录：{target}")
    if any(target.iterdir()):
        die(f"目标目录必须不存在或为空：{target}")


def write_image(path: Path, *, color: str, size: tuple[int, int] = (32, 32)) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path, format="JPEG")


def write_truncated_image(path: Path, *, color: str) -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (32, 32), color).save(buffer, format="JPEG")
    data = buffer.getvalue()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data[:-8])


def write_annotation(image_path: Path, **annotation_fields: object) -> None:
    values = AnnotationValues.model_validate(annotation_fields)
    document = {
        "image": image_path.name,
        "image_name": image_path.name,
        "image_root": image_path.parent.as_posix(),
        "annotation_version": ANNOTATION_VERSION,
        "updated_at": utc_now_iso(),
        "annotations": values.model_dump(mode="json"),
    }
    sidecar = image_path.with_suffix(".json")
    sidecar.write_text(
        json.dumps(document, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def write_showcase(root: Path) -> None:
    """含子目录、两个子目录下的同名文件、已标注/未标注/JSON 异常/截断图像。"""
    kitchen = root / "kitchen"
    pantry = root / "pantry"

    annotated = kitchen / "soup.jpg"
    write_image(annotated, color="#c45c26")
    write_annotation(
        annotated,
        food_name="汤",
        recipe_name="番茄蛋汤",
        food_count=1,
        quality=120.5,
        main_food_quality=80.0,
        water_quality=40.5,
        device_model="C9277A",
        container_type=["陶瓷容器"],
        accessory_type=["烤盘"],
        rack_level=["2"],
        food_size=8,
    )

    write_image(kitchen / "unlabeled.jpg", color="#d9c7a3")

    invalid = kitchen / "invalid.jpg"
    write_image(invalid, color="#6b4f3a")
    invalid.with_suffix(".json").write_text("{invalid\n", encoding="utf-8")

    write_truncated_image(kitchen / "truncated.jpg", color="#888888")

    # Same filename in two subdirectories; one labeled, one not.
    shared_a = kitchen / "shared.jpg"
    shared_b = pantry / "shared.jpg"
    write_image(shared_a, color="#4a7c59")
    write_annotation(shared_a, food_name="青菜", recipe_name="清炒青菜")
    write_image(shared_b, color="#2e5a3c")


def write_load_test_images(root: Path, count: int) -> None:
    load_dir = root / "load-test"
    width = max(1, len(str(count)))
    for index in range(1, count + 1):
        write_image(
            load_dir / f"item_{index:0{width}d}.jpg",
            color="#336699",
            size=(8, 8),
        )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="用 Pillow 生成样例标注数据目录。目标目录必须不存在或为空。"
    )
    parser.add_argument("target", type=Path, help="样例数据输出目录")
    parser.add_argument(
        "--count",
        type=int,
        metavar="N",
        default=0,
        help="额外生成 N 张小图，供性能测试使用",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.count < 0:
        die("--count 必须是大于或等于 0 的整数")
    target = args.target.expanduser()
    if not target.is_absolute():
        target = Path.cwd() / target
    ensure_empty_target(target)
    write_showcase(target)
    if args.count:
        write_load_test_images(target, args.count)
    print(f"已生成样例数据：{target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
