#!/usr/bin/env python3
"""把标注台的数据目录转换成 dinov3_machine 的训练数据（train / val / test）。

在仓库根目录运行，Python 环境需能导入本工具的 backend（已按 requirements.txt 安装依赖）：

    python scripts/export_dinov3_dataset.py --src /标注数据目录 \\
        --dst ../dinov3_machine/data/01-train_data

输出 <dst>/<YYYYMMDD>/{train,val,test}/：每张图片旁边一个同名 JSON，采用 dinov3_machine 设计文档
第 6 节的规范格式，目录可直接写入 dinov3_machine 配置的 data.root。同时写出 split_summary.json 和
conversion_report.json（跳过的样本、原因及警告）。源目录只读，不修改任何文件。

运行时显示各阶段的进度条，并逐张打印跳过和警告的原因，最后汇总。进度条写到标准错误，日志写到标准输出：
命令末尾加 > logs/export.log 可把日志存成文件，终端只留进度条。

字段映射（与 dinov3_machine 的训练语义一致）：
  - 设备型号：具体型号 → is_oven=true，device_model 不变；
    “未知”（其他厂商的一体机）→ 外部设备内腔，is_oven=true，不参与型号与层位训练；
    “无”（不是一体机内部）→ is_oven=false。
  - 型号为空（界面“未指定”，待核实）默认跳过并列入报告。没有“未知”“无”可选时标注的旧数据，
    可按目录补充：位于 --non-oven-dir 下 → 非一体机；位于 --external-dir 下 → 外部设备内腔；
    或用 --unspecified non_oven 全部按非一体机处理。目录规则只用于型号为空的图片。
  - 食物名称“无” → food_exist=false；“遮挡” → 食物不监督；其他 → food_exist=true。
  - 容器、附件 ["无"] → []（确认没有）；附件“遮挡”原样保留，可以和看得清的附件同时出现，
    训练时只监督列出的附件（含“遮挡”），未列出的不参与。
  - 层位只识别最上层：多选时取最大的层号（0 = 底板层），["无"] → null。所选层位超出该型号的层数，
    或该型号不能放底板却选了 0 时，默认跳过该样本（见 --rack-mismatch）。
  - 层位指附件所在的层（0 = 附件平放在底板上），没有附件时为“无”。转轴烤叉、旋转烤串只看是否出现，
    判定层位时不算附件：只有它们时层位为“无”，和其他附件同时出现时按其他附件判定。没有附件（或只有
    转轴烤叉、旋转烤串）却选了层位、附件看得见却没选层位时只警告、照常导出，规则与 dinov3_machine 的
    入库检查相同。
划分方式与 dinov3_machine 的 script/01-genTrainData.py 相同：按类别分层，内容相同的图片绑定到同一划分。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import shutil
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from PIL import Image
from pydantic import ValidationError
from tqdm import tqdm

from backend.core.constants import DEVICE_NONE, DEVICE_RACK_RULES, DEVICE_UNKNOWN, IMAGE_SUFFIXES
from backend.schemas.annotations import AnnotationValues


NONE = "无"
OCCLUDED = "遮挡"
RACK_EXEMPT_ACCESSORIES = frozenset({"转轴烤叉", "旋转烤串"})  # 装在转轴上、不插搁架：只看是否出现，判定层位时不算附件
EXTERNAL_DEVICE = DEVICE_UNKNOWN  # dinov3_machine 把“未知”识别为外部设备内腔
SPLITS = ("train", "val", "test")
# dinov3_machine 训练时读取的图片格式；其余格式（如 GIF）OpenCV 不一定能解码。
TRAINABLE_SUFFIXES = frozenset({".jpg", ".jpeg", ".png", ".bmp", ".webp"})
# 型号 → (导轨层数, 能否直接放底板)，来自标注台的 config/labels.json，应与 dinov3_machine 的
# device_profile.json 一致；可用 --device-profile 改为直接读取 dinov3_machine 的配置表。
DEFAULT_RACK_RULES: dict[str, tuple[int, bool]] = dict(DEVICE_RACK_RULES)
SKIP_REASONS = {
    "unlabeled": "未标注（没有同名 JSON）",
    "invalid_annotation": "标注无法通过标注台校验",
    "ambiguous_sidecar": "同目录有同名不同扩展名的图片，无法确定 JSON 归属",
    "symlink": "符号链接不导出",
    "unsupported_format": "训练端不支持的图片格式",
    "corrupt_image": "图片无法完整解码",
    "device_unspecified": "设备型号未指定（待核实）",
    "unknown_device": "设备型号不在型号配置表中",
    "rack_mismatch": "层位与设备型号不匹配",
}
# 警告不影响导出；层位类警告对应 dinov3_machine 入库检查的同名规则，便于回到标注台核对。
WARNING_REASONS = {
    "rack_ignored": "非一体机或其他厂商设备标了层位，已忽略",
    "rack_unlabeled": "层位与设备型号不匹配，层位不参与训练",
    "rack_without_accessory": "附件为“无”或只有转轴烤叉、旋转烤串，却选了层位（层位指附件所在的层，这时应为“无”）",
    "rack_missing": "附件看得见但层位为“无”，层位不参与训练",
}


@dataclass
class Sample:
    image: Path
    relative: str
    label: dict[str, Any]
    group: str
    source: dict[str, Any]
    content_key: str = ""
    output_stem: str = ""


@dataclass
class Report:
    """登记跳过和警告，同时逐张打印；用 tqdm.write 才不会打乱正在刷新的进度条。"""

    skipped: list[dict[str, str]] = field(default_factory=list)
    warnings: list[dict[str, str]] = field(default_factory=list)

    def skip(self, relative: str, code: str, detail: str = "") -> None:
        message = SKIP_REASONS[code] + (f"：{detail}" if detail else "")
        self.skipped.append({"image": relative, "code": code, "message": message})
        tqdm.write(f"[跳过] {relative}：{message}")

    def warn(self, relative: str, code: str, detail: str = "") -> None:
        message = WARNING_REASONS[code] + (f"：{detail}" if detail else "")
        self.warnings.append({"image": relative, "code": code, "message": message})
        tqdm.write(f"[警告] {relative}：{message}")


def die(message: str, code: int = 2) -> None:
    print(f"错误：{message}", file=sys.stderr)
    raise SystemExit(code)


# =========================
# 参数与配置
# =========================
def load_rack_rules(path: Path | None) -> dict[str, tuple[int, bool]]:
    if path is None:
        return dict(DEFAULT_RACK_RULES)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        die(f"无法读取型号配置表：{path}：{exc}")
    if not isinstance(raw, dict):
        die(f"型号配置表必须是 JSON 对象：{path}")
    rules: dict[str, tuple[int, bool]] = {}
    for name, entry in raw.items():
        if str(name).startswith("_"):
            continue  # 说明文字
        rack_count = entry.get("rack_count") if isinstance(entry, dict) else None
        floor_usable = entry.get("floor_usable", True) if isinstance(entry, dict) else None
        if isinstance(rack_count, bool) or not isinstance(rack_count, int) or rack_count < 1:
            die(f"型号配置表中 {name} 的 rack_count 必须是正整数")
        if not isinstance(floor_usable, bool):
            die(f"型号配置表中 {name} 的 floor_usable 必须是 true / false")
        rules[str(name)] = (rack_count, floor_usable)
    if not rules:
        die(f"型号配置表为空：{path}")
    return rules


def resolve_subdirs(values: list[str], src: Path, option: str) -> list[PurePosixPath]:
    """命令行给出的子目录统一成相对 --src 的 POSIX 路径；必须是 --src 内已存在的目录。"""
    result = []
    for value in values:
        path = Path(value).expanduser()
        path = (path if path.is_absolute() else src / path).resolve()
        if not path.is_dir() or not path.is_relative_to(src):
            die(f"{option} 必须是 --src 内已存在的目录：{value}")
        result.append(PurePosixPath(path.relative_to(src).as_posix()))
    return result


def is_under(relative: str, directories: list[PurePosixPath]) -> bool:
    path = PurePosixPath(relative)
    return any(not directory.parts or path.is_relative_to(directory) for directory in directories)


def choose_output_root(dst: Path, date: str) -> Path:
    """同日重跑另建目录，不覆盖已有训练集。"""
    output = dst / date
    if output.exists():
        base = f"{date}_{datetime.now():%H%M%S}"
        output = dst / base
        index = 1
        while output.exists():
            output = dst / f"{base}_{index}"
            index += 1
    return output


# =========================
# 读取与映射
# =========================
def read_annotation(sidecar: Path) -> tuple[AnnotationValues, dict[str, Any]]:
    """与标注台读取同名 JSON 的规则一致：UTF-8（可带 BOM）、annotations 对象、字段校验与历史值兼容。"""
    raw = json.loads(sidecar.read_bytes().decode("utf-8-sig"))
    if not isinstance(raw, dict):
        raise ValueError("JSON 根节点必须是对象")
    annotations = raw.get("annotations")
    if not isinstance(annotations, dict):
        raise ValueError("缺少 annotations 对象")
    values = AnnotationValues.model_validate(annotations)
    meta = {"annotation_version": raw.get("annotation_version"), "updated_at": raw.get("updated_at")}
    return values, meta


def resolve_scene(
    values: AnnotationValues,
    relative: str,
    non_oven_dirs: list[PurePosixPath],
    external_dirs: list[PurePosixPath],
    unspecified: str,
) -> str | None:
    """oven / external / non_oven；型号为空又无法判断时返回 None。标注的取值优先于目录规则。"""
    if values.device_model == DEVICE_NONE:
        return "non_oven"
    if values.device_model == DEVICE_UNKNOWN:
        return "external"
    if values.device_model is not None:
        return "oven"
    if is_under(relative, external_dirs):
        return "external"
    if is_under(relative, non_oven_dirs) or unspecified == "non_oven":
        return "non_oven"
    return None


def build_label(
    values: AnnotationValues,
    scene: str,
    rules: dict[str, tuple[int, bool]],
    rack_mismatch: str,
    relative: str,
    report: Report,
) -> dict[str, Any] | None:
    """把标注台字段映射成 dinov3_machine 的训练字段；需要跳过时登记原因并返回 None。"""
    if scene == "oven" and values.device_model not in rules:
        report.skip(relative, "unknown_device", f"{values.device_model}（可用 --device-profile 指定配置表）")
        return None
    label: dict[str, Any] = {
        "is_oven": scene != "non_oven",
        "device_model": values.device_model if scene == "oven" else (EXTERNAL_DEVICE if scene == "external" else None),
    }

    food_name = values.food_name.strip()
    if food_name == OCCLUDED:
        label["food_name"] = OCCLUDED  # dinov3_machine 按未标注处理，不监督食物
    else:
        label["food_exist"] = food_name not in ("", NONE)

    label["container_type"] = [] if values.container_type == [NONE] else list(values.container_type)
    label["accessory_type"] = [] if values.accessory_type == [NONE] else list(values.accessory_type)

    levels = sorted({int(level) for level in values.rack_level if level != NONE})
    label["rack_level"] = None
    if levels and scene != "oven":
        kind = "非一体机" if scene == "non_oven" else "其他厂商设备"
        report.warn(relative, "rack_ignored", f"{kind}，层位 {'、'.join(map(str, levels))}")
    elif levels:
        rack_count, floor_usable = rules[values.device_model]
        invalid = [level for level in levels if level > rack_count or (level == 0 and not floor_usable)]
        if invalid:
            limit = f"可选 {0 if floor_usable else 1}～{rack_count}"
            detail = f"{values.device_model} 选了 {'、'.join(map(str, invalid))}，{limit}"
            if rack_mismatch == "skip":
                report.skip(relative, "rack_mismatch", detail)
                return None
            report.warn(relative, "rack_unlabeled", detail)
        else:
            label["rack_level"] = max(levels)  # 只识别最上层
    if scene == "oven":
        # 层位指附件所在的层；“遮挡”也算有附件（被盖住时看得出层位就标，看不出可以留“无”）；
        # 转轴烤叉、旋转烤串不算：只有它们时层位为“无”，和其他附件同时出现时按其他附件判定
        accessories = "、".join(label["accessory_type"]) or NONE
        on_rack = [name for name in label["accessory_type"] if name not in RACK_EXEMPT_ACCESSORIES]
        if levels and not on_rack:
            report.warn(relative, "rack_without_accessory", f"附件 {accessories}，层位 {'、'.join(map(str, levels))}")
        elif not levels and any(name != OCCLUDED for name in on_rack):
            report.warn(relative, "rack_missing", f"附件 {accessories}")
    return label


def verify_image(path: Path) -> str | None:
    """完整解码一次，提前发现截断或损坏的图片（训练读到坏图会中断）。"""
    try:
        with Image.open(path) as image:
            image.load()
            if image.width < 1 or image.height < 1:
                return "图片尺寸为 0"
    except Exception as exc:  # Pillow 对不同损坏方式抛出的异常类型不一，逐张登记原因
        return f"{type(exc).__name__}: {exc}"
    return None


def collect_samples(src: Path, args: argparse.Namespace, rules: dict[str, tuple[int, bool]], report: Report) -> tuple[list[Sample], int]:
    non_oven_dirs = resolve_subdirs(args.non_oven_dir, src, "--non-oven-dir")
    external_dirs = resolve_subdirs(args.external_dir, src, "--external-dir")
    for a in non_oven_dirs:
        for b in external_dirs:
            if a == b or PurePosixPath(a).is_relative_to(b) or PurePosixPath(b).is_relative_to(a):
                die(f"--non-oven-dir {a} 与 --external-dir {b} 不能重叠")

    images = sorted(
        (
            path for path in tqdm(src.rglob("*"), desc="扫描目录", unit="个")
            if path.suffix.lower() in IMAGE_SUFFIXES and (path.is_file() or path.is_symlink())
        ),
        key=lambda path: path.relative_to(src).as_posix(),
    )
    by_sidecar: dict[Path, list[Path]] = defaultdict(list)
    for image in images:
        by_sidecar[image.with_suffix(".json")].append(image)

    samples: list[Sample] = []
    for image in tqdm(images, desc="检查标注和图片", unit="张"):
        relative = image.relative_to(src).as_posix()
        sidecar = image.with_suffix(".json")
        if len(by_sidecar[sidecar]) > 1:
            report.skip(relative, "ambiguous_sidecar", sidecar.name)
            continue
        if image.is_symlink() or sidecar.is_symlink():
            report.skip(relative, "symlink")
            continue
        if not sidecar.is_file():
            report.skip(relative, "unlabeled")
            continue
        if image.suffix.lower() not in TRAINABLE_SUFFIXES:
            report.skip(relative, "unsupported_format", image.suffix)
            continue
        try:
            values, meta = read_annotation(sidecar)
        except ValidationError as exc:
            report.skip(relative, "invalid_annotation", "；".join(error["msg"] for error in exc.errors()))
            continue
        except (OSError, ValueError) as exc:  # 读取失败、编码或 JSON 格式错误
            report.skip(relative, "invalid_annotation", str(exc) or type(exc).__name__)
            continue
        scene = resolve_scene(values, relative, non_oven_dirs, external_dirs, args.unspecified)
        if scene is None:
            report.skip(relative, "device_unspecified", "请在标注台选择具体型号、“未知”或“无”")
            continue
        label = build_label(values, scene, rules, args.rack_mismatch, relative, report)
        if label is None:
            continue
        if not args.skip_image_check:
            problem = verify_image(image)
            if problem:
                report.skip(relative, "corrupt_image", problem)
                continue
        group = label["device_model"] or NONE
        source = {
            "image": relative,
            "json": sidecar.relative_to(src).as_posix(),
            **meta,
            "rack_levels": list(values.rack_level),
            "annotations": values.model_dump(mode="json"),
        }
        samples.append(Sample(image, relative, label, group, source))
    return samples, len(images)


# =========================
# 划分与写出
# =========================
def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def assign_content_keys(samples: list[Sample]) -> None:
    """只对大小相同的候选计算内容哈希；内容相同的图片绑定到同一划分。"""
    by_size: dict[int, list[Sample]] = defaultdict(list)
    for sample in samples:
        by_size[sample.image.stat().st_size].append(sample)
    with tqdm(total=len(samples), desc="查找重复图片", unit="张") as progress:
        for items in by_size.values():
            for sample in items:
                sample.content_key = "sha256:" + sha256_file(sample.image) if len(items) > 1 else "path:" + sample.relative
                progress.update()


def split_counts(total: int, ratios: tuple[float, float, float]) -> list[int]:
    """最大余数法分配名额；样本足够时每个比例大于 0 的划分至少一张。"""
    counts = [int(total * ratio) for ratio in ratios]
    order = sorted(range(3), key=lambda i: (total * ratios[i] - counts[i], -i), reverse=True)
    for index in order[: total - sum(counts)]:
        counts[index] += 1
    active = [i for i, ratio in enumerate(ratios) if ratio > 0]
    if total >= len(active):
        for index in active:
            if counts[index] == 0:
                donor = max(active, key=lambda i: counts[i])
                counts[donor] -= 1
                counts[index] += 1
    return counts


def split_samples(samples: list[Sample], ratios: tuple[float, float, float], seed: int) -> dict[str, list[Sample]]:
    by_content: dict[str, list[Sample]] = defaultdict(list)
    for sample in samples:
        by_content[sample.content_key].append(sample)
    strata: dict[tuple[str, ...], list[list[Sample]]] = defaultdict(list)
    for bundle in by_content.values():
        # 同一内容被标成不同类别时也不能跨划分
        strata[tuple(sorted({sample.group for sample in bundle}))].append(bundle)
    rng = random.Random(seed)
    splits: dict[str, list[Sample]] = {name: [] for name in SPLITS}
    for key in sorted(strata):
        bundles = sorted(strata[key], key=lambda bundle: bundle[0].relative)
        rng.shuffle(bundles)
        start = 0
        for name, count in zip(SPLITS, split_counts(len(bundles), ratios)):
            for bundle in bundles[start : start + count]:
                splits[name].extend(bundle)
            start += count
    for items in splits.values():
        items.sort(key=lambda sample: sample.relative)
    return splits


def assign_output_stems(samples: list[Sample]) -> None:
    """各划分目录是扁平的；不同子目录的同名文件加上路径哈希，避免互相覆盖。"""
    stems = Counter(PurePosixPath(sample.relative).stem.casefold() for sample in samples)
    used: set[str] = set()
    for sample in sorted(samples, key=lambda item: item.relative):
        stem = PurePosixPath(sample.relative).stem
        if stems[stem.casefold()] > 1:
            stem += "_" + hashlib.sha256(sample.relative.encode("utf-8")).hexdigest()[:12]
        base, index = stem, 1
        while stem.casefold() in used:
            stem = f"{base}_{index}"
            index += 1
        used.add(stem.casefold())
        sample.output_stem = stem


def duplicate_conflicts(samples: list[Sample]) -> list[dict[str, Any]]:
    by_content: dict[str, list[Sample]] = defaultdict(list)
    for sample in samples:
        by_content[sample.content_key].append(sample)
    conflicts = []
    for bundle in by_content.values():
        labels = {json.dumps(sample.label, ensure_ascii=False, sort_keys=True) for sample in bundle}
        if len(bundle) > 1 and len(labels) > 1:
            conflicts.append({"images": [sample.relative for sample in bundle], "labels": [sample.label for sample in bundle]})
    return conflicts


def write_splits(output: Path, splits: dict[str, list[Sample]]) -> None:
    for name, items in splits.items():
        folder = output / name
        folder.mkdir(parents=True)
        for sample in tqdm(items, desc=f"复制 {name}", unit="张"):
            image_name = sample.output_stem + sample.image.suffix.lower()
            image_target, json_target = folder / image_name, folder / f"{sample.output_stem}.json"
            if image_target.exists() or json_target.exists():
                raise FileExistsError(f"拒绝覆盖已有样本：{json_target}")
            shutil.copy2(sample.image, image_target)
            document = {"image": image_name, **sample.label, "source": sample.source}
            json_target.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def split_summary(splits: dict[str, list[Sample]]) -> dict[str, Any]:
    summary = {}
    for name, items in splits.items():
        summary[name] = {
            "total": len(items),
            "device_model": dict(sorted(Counter(sample.group for sample in items).items())),
            "non_oven": sum(not sample.label["is_oven"] for sample in items),
            "external_unknown": sum(sample.label["device_model"] == EXTERNAL_DEVICE for sample in items),
            "rack_level": dict(sorted(Counter(str(sample.label["rack_level"]) for sample in items).items())),
            "multi_rack_top_level": sum(
                len([level for level in sample.source["rack_levels"] if level != NONE]) > 1 for sample in items
            ),
            "accessory_occluded": sum(OCCLUDED in sample.label["accessory_type"] for sample in items),
        }
    return summary


# =========================
# main
# =========================
def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--src", type=Path, required=True, help="标注台的数据目录（只读）")
    parser.add_argument("--dst", type=Path, required=True, help="训练数据根目录，在其下创建日期目录")
    parser.add_argument("--date", default=datetime.now().strftime("%Y%m%d"), help="输出日期目录，YYYYMMDD")
    parser.add_argument("--seed", type=int, default=42, help="划分随机种子")
    parser.add_argument("--val-ratio", type=float, default=0.1)
    parser.add_argument("--test-ratio", type=float, default=0.1)
    parser.add_argument("--non-oven-dir", action="append", default=[], metavar="DIR",
                        help="型号为空的图片在此目录下时按非一体机处理；可重复，相对 --src")
    parser.add_argument("--external-dir", action="append", default=[], metavar="DIR",
                        help="型号为空的图片在此目录下时按外部设备内腔（未知）处理；可重复，相对 --src")
    parser.add_argument("--unspecified", choices=("skip", "non_oven"), default="skip",
                        help="其余型号为空的图片：skip 跳过（默认）/ non_oven 按非一体机处理")
    parser.add_argument("--rack-mismatch", choices=("skip", "unlabel"), default="skip",
                        help="层位与型号不匹配时：skip 跳过样本（默认）/ unlabel 保留样本但层位不参与训练")
    parser.add_argument("--device-profile", type=Path, default=None,
                        help="dinov3_machine 的 configs/device_profile.json，用其中的 rack_count / floor_usable 校验层位")
    parser.add_argument("--skip-image-check", action="store_true", help="不逐张解码检查图片")
    parser.add_argument("--dry-run", action="store_true", help="只统计并打印结果，不写任何文件")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    src = args.src.expanduser().resolve()
    dst = args.dst.expanduser().resolve()
    if not src.is_dir():
        die(f"标注数据目录不存在：{src}")
    if dst == src or dst.is_relative_to(src) or src.is_relative_to(dst):
        die("--dst 与 --src 不能相同或互相包含，否则再次转换时会扫描到上次的输出")
    try:
        datetime.strptime(args.date, "%Y%m%d")
    except ValueError:
        die(f"--date 必须是 YYYYMMDD：{args.date}")
    if len(args.date) != 8:
        die(f"--date 必须是 YYYYMMDD：{args.date}")
    if not (0 <= args.val_ratio < 1 and 0 <= args.test_ratio < 1 and args.val_ratio + args.test_ratio < 1):
        die("--val-ratio、--test-ratio 必须在 [0, 1) 内，且二者之和小于 1")
    ratios = (1 - args.val_ratio - args.test_ratio, args.val_ratio, args.test_ratio)
    rules = load_rack_rules(args.device_profile)

    tqdm.write(f"标注数据目录：{src}")
    tqdm.write(f"训练数据根目录：{dst}")
    tqdm.write(f"型号配置：{args.device_profile or 'config/labels.json'}（{'、'.join(rules)}）")
    report = Report()
    samples, image_count = collect_samples(src, args, rules, report)
    assign_content_keys(samples)
    splits = split_samples(samples, ratios, args.seed)
    assign_output_stems(samples)
    summary = split_summary(splits)
    skipped_by_reason = dict(Counter(item["code"] for item in report.skipped).most_common())
    warnings_by_reason = dict(Counter(item["code"] for item in report.warnings).most_common())

    def examples(items: list[dict[str, str]]) -> dict[str, list[str]]:
        found: dict[str, list[str]] = defaultdict(list)
        for item in items:
            if len(found[item["code"]]) < 3:
                found[item["code"]].append(item["image"])
        return found

    skip_examples, warning_examples = examples(report.skipped), examples(report.warnings)
    tqdm.write(f"\n图片 {image_count} 张：转换 {len(samples)} 张，跳过 {len(report.skipped)} 张")
    for code, count in skipped_by_reason.items():
        tqdm.write(f"  跳过 · {SKIP_REASONS[code]}：{count}（例如 {'、'.join(skip_examples[code])}）")
    for code, count in warnings_by_reason.items():
        tqdm.write(f"  警告 · {WARNING_REASONS[code]}：{count}（例如 {'、'.join(warning_examples[code])}）")
    if warnings_by_reason:
        tqdm.write("  警告不影响导出；逐张明细写入输出目录的 conversion_report.json")
    for name in SPLITS:
        tqdm.write(f"{name:5s}: {summary[name]['total']} 张，{summary[name]['device_model']}")
    if skipped_by_reason.get("device_unspecified"):
        tqdm.write("提示：型号“未指定”的图片待核实，未导出。请在标注台补选具体型号、“未知”（其他厂商的一体机）"
                   "或“无”（不是一体机内部）；没有这两个选项时标注的旧数据，可用 --non-oven-dir / --external-dir "
                   "按目录指定，或用 --unspecified non_oven 全部按非一体机处理。")
    if not samples:
        tqdm.write("没有可转换的样本，未生成训练数据。", file=sys.stderr)
        return 1
    if args.dry_run:
        tqdm.write("dry-run：未写入任何文件。")
        return 0

    output = choose_output_root(dst, args.date)
    write_splits(output, splits)
    options = {key: (str(value) if isinstance(value, Path) else value) for key, value in vars(args).items()}
    (output / "split_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    conversion_report = {
        "source": str(src),
        "output": str(output),
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "options": options,
        "images": image_count,
        "converted": len(samples),
        "skipped_by_reason": skipped_by_reason,
        "skipped": report.skipped,
        "warnings_by_reason": warnings_by_reason,
        "warnings": report.warnings,
        "duplicate_conflicts": duplicate_conflicts(samples),
    }
    (output / "conversion_report.json").write_text(
        json.dumps(conversion_report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    tqdm.write(f"输出目录：{output}（写入 dinov3_machine 配置的 data.root）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
