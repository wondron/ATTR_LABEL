"""应用常量与前端字段配置。型号、容器、附件类别、数据类型和各字段默认值来自 config/labels.json。"""

from __future__ import annotations

from pathlib import Path

from backend.core.label_config import (  # noqa: F401  内置取值随常量一并导出
    ACCESSORY_OCCLUDED,
    DEVICE_NONE,
    DEVICE_UNKNOWN,
    NONE_OPTION,
    load_label_config,
)


BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
DEFAULT_DATA_DIR = PROJECT_ROOT / "10-temp_label"
STATIC_DIR = BACKEND_DIR / "static"
ANNOTATION_VERSION = "1.7"
MISSING_REVISION = "__missing__"
MAX_DOWNLOAD_IMAGES = 2000
MAX_DOWNLOAD_BYTES = 2 * 1024 ** 3

IMAGE_SUFFIXES = {
    ".bmp",
    ".gif",
    ".jpeg",
    ".jpg",
    ".png",
    ".tif",
    ".tiff",
    ".webp",
}

# 标注选项：修改 config/labels.json 后重启服务生效。历史标签名称由解析器兼容转换。
LABEL_CONFIG = load_label_config()
CONTAINER_TYPES = LABEL_CONFIG.container_options  # “无”+ 配置中的容器类别
ACCESSORY_TYPES = LABEL_CONFIG.accessory_options  # “无”+ 配置中的附件类别 +“遮挡”
RACK_LEVELS = LABEL_CONFIG.rack_levels  # “无”+ 0..最大层数
DEVICE_MODELS = LABEL_CONFIG.device_names
# 型号字段除具体型号外还有“未知”（其他厂商的一体机）和“无”（不是一体机内部）；null 表示“未指定”（待核实）。
DEVICE_CHOICES = LABEL_CONFIG.device_choices
DEVICE_RACK_RULES = LABEL_CONFIG.rack_rules  # 型号 → (导轨层数, 能否直接放底板)
DATA_TYPES = LABEL_CONFIG.data_type_options  # “无”+ 配置中的数据类型（如“计划外”）
_DEFAULTS = LABEL_CONFIG.defaults

FIELD_DEFINITIONS = (
    {
        "name": "food_name",
        "label": "食物名称",
        "type": "text",
        "json_type": "string",
        "multiple": False,
        "default": _DEFAULTS["food_name"],
    },
    {
        "name": "recipe_name",
        "label": "菜谱名称",
        "type": "text",
        "json_type": "string",
        "multiple": False,
        "default": _DEFAULTS["recipe_name"],
    },
    {
        # 只能有中文和空格，食材之间用一个空格分开，例如“苹果 香蕉 葡萄”
        "name": "recipe_ingredients",
        "label": "菜谱食材列表",
        "type": "text",
        "json_type": "string | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["recipe_ingredients"],
    },
    {
        "name": "food_count",
        "label": "食物数量",
        "type": "integer",
        "json_type": "int | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["food_count"],
    },
    {
        "name": "quality",
        "label": "总重量（g）",
        "type": "number",
        "json_type": "float | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["quality"],
    },
    {
        "name": "main_food_quality",
        "label": "主食材重量（g）",
        "type": "number",
        "json_type": "float | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["main_food_quality"],
    },
    {
        "name": "water_quality",
        "label": "含水质量（g）",
        "type": "number",
        "json_type": "float | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["water_quality"],
    },
    {
        "name": "device_model",
        "label": "设备型号",
        "type": "select",
        "json_type": "string | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["device_model"],
        "options": list(DEVICE_CHOICES),
    },
    {
        "name": "container_type",
        "label": "容器类型",
        "type": "select",
        "json_type": "list[string]",
        "multiple": True,
        "default": list(_DEFAULTS["container_type"]),
        "options": list(CONTAINER_TYPES),
    },
    {
        "name": "accessory_type",
        "label": "附件类型",
        "type": "select",
        "json_type": "list[string]",
        "multiple": True,
        "default": list(_DEFAULTS["accessory_type"]),
        "options": list(ACCESSORY_TYPES),
    },
    {
        "name": "rack_level",
        "label": "层位",
        "type": "select",
        "json_type": "list[string]",
        "multiple": True,
        "default": list(_DEFAULTS["rack_level"]),
        "options": list(RACK_LEVELS),
    },
    {
        "name": "food_size",
        "label": "食物尺寸",
        "type": "integer",
        "json_type": "int | null",
        "multiple": False,
        "nullable": True,
        "default": _DEFAULTS["food_size"],
    },
    {
        "name": "data_type",
        "label": "数据类型",
        "type": "select",
        "json_type": "string",
        "multiple": False,
        "default": _DEFAULTS["data_type"],
        "options": list(DATA_TYPES),
    },
)
