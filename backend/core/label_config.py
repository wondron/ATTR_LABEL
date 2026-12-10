"""标注选项配置：具体型号、容器、附件类别、数据类型和各字段默认值，读取自 config/labels.json。

容器、附件、层位、数据类型的“无”，附件的“遮挡”，以及型号的“未知”“无”带有固定的互斥规则或训练语义，
由代码追加，不写在配置文件中。层位选项按型号的最大层数生成。修改配置后需重启服务生效。
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, NoReturn

from backend.core.ingredients import normalize_recipe_ingredients


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_LABEL_CONFIG_PATH = PROJECT_ROOT / "config" / "labels.json"

NONE_OPTION = "无"
ACCESSORY_OCCLUDED = "遮挡"
DEVICE_UNKNOWN = "未知"  # 其他厂商的一体机
DEVICE_NONE = "无"  # 不是一体机内部
# 内置取值及其历史写法，不能再用作类别或型号名称
RESERVED_NAMES = frozenset({NONE_OPTION, ACCESSORY_OCCLUDED, DEVICE_UNKNOWN, "未知型号", "未指定", "None", "none", "null"})
MAX_RACK_COUNT = 20

TOP_LEVEL_KEYS = ("device_models", "container_types", "accessory_types", "data_types", "defaults")
FIELD_NAMES = (
    "food_name",
    "recipe_name",
    "recipe_ingredients",
    "food_count",
    "quality",
    "main_food_quality",
    "water_quality",
    "device_model",
    "container_type",
    "accessory_type",
    "rack_level",
    "food_size",
    "data_type",
)
BUILTIN_DEFAULTS: dict[str, Any] = {
    "food_name": NONE_OPTION,
    "recipe_name": NONE_OPTION,
    "recipe_ingredients": None,  # 菜谱食材列表，默认为空
    "food_count": None,
    "quality": None,
    "main_food_quality": None,
    "water_quality": None,
    "device_model": None,
    "container_type": [NONE_OPTION],
    "accessory_type": [NONE_OPTION],
    "rack_level": [NONE_OPTION],
    "food_size": None,
    "data_type": NONE_OPTION,
}

Fail = Callable[[str], NoReturn]


class LabelConfigError(ValueError):
    """标注选项配置文件缺失或内容无效。"""


@dataclass(frozen=True)
class DeviceModel:
    name: str
    rack_count: int  # 导轨层数：层位可选 1..rack_count
    floor_usable: bool  # 能否直接放底板（层位 0）


@dataclass(frozen=True)
class LabelConfig:
    path: Path
    device_models: tuple[DeviceModel, ...]
    container_types: tuple[str, ...]  # 不含“无”
    accessory_types: tuple[str, ...]  # 不含“无”“遮挡”
    data_types: tuple[str, ...] = ()  # 不含“无”
    defaults: dict[str, Any] = field(default_factory=dict)

    @property
    def device_names(self) -> tuple[str, ...]:
        return tuple(model.name for model in self.device_models)

    @property
    def device_choices(self) -> tuple[str, ...]:
        return (*self.device_names, DEVICE_UNKNOWN, DEVICE_NONE)

    @property
    def container_options(self) -> tuple[str, ...]:
        return (NONE_OPTION, *self.container_types)

    @property
    def accessory_options(self) -> tuple[str, ...]:
        return (NONE_OPTION, *self.accessory_types, ACCESSORY_OCCLUDED)

    @property
    def data_type_options(self) -> tuple[str, ...]:
        return (NONE_OPTION, *self.data_types)

    @property
    def rack_levels(self) -> tuple[str, ...]:
        max_rack = max(model.rack_count for model in self.device_models)
        return (NONE_OPTION, *(str(level) for level in range(max_rack + 1)))

    @property
    def rack_rules(self) -> dict[str, tuple[int, bool]]:
        return {model.name: (model.rack_count, model.floor_usable) for model in self.device_models}


def load_label_config(path: str | Path | None = None) -> LabelConfig:
    path = Path(path) if path is not None else DEFAULT_LABEL_CONFIG_PATH
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as exc:
        raise LabelConfigError(f"找不到标注选项配置：{path}") from exc
    except (OSError, ValueError) as exc:  # 读取失败、编码错误或 JSON 格式错误
        raise LabelConfigError(f"标注选项配置不是有效的 UTF-8 JSON：{path}：{exc}") from exc

    def fail(message: str) -> NoReturn:
        raise LabelConfigError(f"标注选项配置无效（{path}）：{message}")

    if not isinstance(raw, dict):
        fail("根节点必须是 JSON 对象")
    unknown = sorted(key for key in raw if not str(key).startswith("_") and key not in TOP_LEVEL_KEYS)
    if unknown:
        fail(f"未知的配置项 {unknown}，可用：{list(TOP_LEVEL_KEYS)}（以 _ 开头的键视为说明）")

    config = LabelConfig(
        path=path,
        device_models=_device_models(raw.get("device_models"), fail),
        container_types=_names(raw.get("container_types"), "container_types", fail),
        accessory_types=_names(raw.get("accessory_types"), "accessory_types", fail),
        # 没有这一项的旧配置只有“无”
        data_types=_names(raw.get("data_types", []), "data_types", fail, allow_empty=True),
    )
    options = {
        "device_model": config.device_choices,
        "container_type": config.container_options,
        "accessory_type": config.accessory_options,
        "rack_level": config.rack_levels,
        "data_type": config.data_type_options,
    }
    defaults = _defaults(raw.get("defaults", {}), options, fail)
    return LabelConfig(
        config.path, config.device_models, config.container_types, config.accessory_types, config.data_types, defaults,
    )


def _check_name(value: Any, where: str, seen: set[str], fail: Fail) -> str:
    if not isinstance(value, str) or not value.strip():
        fail(f"{where} 中的名称必须是非空字符串，实际为 {value!r}")
    name = value.strip()
    if name in RESERVED_NAMES:
        fail(f"{where} 不能使用工具内置的取值“{name}”")
    if name in seen:
        fail(f"{where} 中有重复的名称“{name}”")
    seen.add(name)
    return name


def _names(value: Any, key: str, fail: Fail, *, allow_empty: bool = False) -> tuple[str, ...]:
    if not isinstance(value, list) or (not value and not allow_empty):
        fail(f"{key} 必须是{'' if allow_empty else '非空的'}名称列表")
    seen: set[str] = set()
    return tuple(_check_name(item, key, seen, fail) for item in value)


def _device_models(value: Any, fail: Fail) -> tuple[DeviceModel, ...]:
    if not isinstance(value, list) or not value:
        fail("device_models 必须是非空列表")
    seen: set[str] = set()
    models = []
    for entry in value:
        if not isinstance(entry, dict):
            fail(f"device_models 的每一项必须是对象，实际为 {entry!r}")
        unknown = sorted(set(entry) - {"name", "rack_count", "floor_usable"})
        if unknown:
            fail(f"型号 {entry.get('name')!r} 有未知字段 {unknown}")
        name = _check_name(entry.get("name"), "device_models", seen, fail)
        rack_count = entry.get("rack_count")
        if isinstance(rack_count, bool) or not isinstance(rack_count, int) or not 1 <= rack_count <= MAX_RACK_COUNT:
            fail(f"型号“{name}”的 rack_count 必须是 1～{MAX_RACK_COUNT} 的整数，实际为 {rack_count!r}")
        floor_usable = entry.get("floor_usable", True)
        if not isinstance(floor_usable, bool):
            fail(f"型号“{name}”的 floor_usable 必须是 true / false，实际为 {floor_usable!r}")
        models.append(DeviceModel(name, rack_count, floor_usable))
    return tuple(models)


def _defaults(value: Any, options: dict[str, tuple[str, ...]], fail: Fail) -> dict[str, Any]:
    if not isinstance(value, dict):
        fail("defaults 必须是 JSON 对象")
    unknown = sorted(set(value) - set(FIELD_NAMES))
    if unknown:
        fail(f"defaults 中有未知字段 {unknown}，可用：{list(FIELD_NAMES)}")
    result = {key: list(default) if isinstance(default, list) else default for key, default in BUILTIN_DEFAULTS.items()}
    for key, default in value.items():
        result[key] = _check_default(key, default, options, fail)
    return result


def _check_default(key: str, value: Any, options: dict[str, tuple[str, ...]], fail: Fail) -> Any:
    if key in ("food_name", "recipe_name"):
        if not isinstance(value, str):
            fail(f"defaults.{key} 必须是字符串")
        return value.strip() or NONE_OPTION
    if key == "recipe_ingredients":
        try:
            return normalize_recipe_ingredients(value)
        except ValueError as exc:
            fail(f"defaults.recipe_ingredients 必须是 null 或用空格分开的中文食材：{exc}")
    if key == "data_type":
        if value not in options["data_type"]:
            fail(f"defaults.data_type 必须是 {list(options['data_type'])} 之一，实际为 {value!r}")
        return value
    if key in ("food_count", "food_size"):
        minimum = 0 if key == "food_count" else 1
        if value is not None and (isinstance(value, bool) or not isinstance(value, int) or value < minimum):
            fail(f"defaults.{key} 必须是不小于 {minimum} 的整数或 null，实际为 {value!r}")
        return value
    if key in ("quality", "main_food_quality", "water_quality"):
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            fail(f"defaults.{key} 必须是数字或 null，实际为 {value!r}")
        return float(value)
    if key == "device_model":
        if value is not None and value not in options["device_model"]:
            fail(f"defaults.device_model 必须是 null 或 {list(options['device_model'])} 之一，实际为 {value!r}")
        return value
    allowed = options[key]
    if not isinstance(value, list) or not value or any(not isinstance(item, str) for item in value):
        fail(f"defaults.{key} 必须是非空字符串列表，没有时写 [\"{NONE_OPTION}\"]")
    invalid = [item for item in value if item not in allowed]
    if invalid:
        fail(f"defaults.{key} 中有不在可选项里的值 {invalid}")
    if len(value) > 1 and NONE_OPTION in value:  # “遮挡”可以和其他附件同时选择
        fail(f"defaults.{key} 中的“{NONE_OPTION}”不能与其他值同时选择")
    return list(dict.fromkeys(value))
