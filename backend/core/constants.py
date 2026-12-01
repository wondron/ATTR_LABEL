"""应用常量与前端字段配置。"""

from __future__ import annotations

from pathlib import Path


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

# 当前容器类别；历史标签名称由解析器兼容转换。
CONTAINER_TYPES = (
    "无",
    "玻璃容器",
    "塑料容器",
    "陶瓷容器",
    "泡沫容器",
    "金属容器",
    "木质/竹制容器",
    "纸质容器",
    "珐琅锅",
    "保鲜膜",
    "铝箔纸",
)

ACCESSORY_TYPES = (
    "无",
    "玻璃蒸烤盘",
    "脆烤盘",
    "微波专用烤架",
    "烤架",
    "炸烤网架",
    "烤盘",
    "有孔蒸盘",
    "无孔蒸盘",
    "小炸篮",
    "转轴烤叉",
    "旋转烤串",
    "炸烤盘",
    "遮挡",
)

RACK_LEVELS = ("无", "0", "1", "2", "3", "4", "5")
DEVICE_MODELS = ("C9277A", "CQ09-i9", "C87-i7Pro", "DB677")
# 设备型号字段除具体型号外的两个取值；null 表示“未指定”（待核实），三者含义不同。
DEVICE_UNKNOWN = "未知"  # 其他厂商的一体机
DEVICE_NONE = "无"  # 不是一体机内部
DEVICE_CHOICES = (*DEVICE_MODELS, DEVICE_UNKNOWN, DEVICE_NONE)

FIELD_DEFINITIONS = (
    {
        "name": "food_name",
        "label": "食物名称",
        "type": "text",
        "json_type": "string",
        "multiple": False,
        "default": "无",
    },
    {
        "name": "recipe_name",
        "label": "菜谱名称",
        "type": "text",
        "json_type": "string",
        "multiple": False,
        "default": "无",
    },
    {
        "name": "food_count",
        "label": "食物数量",
        "type": "integer",
        "json_type": "int | null",
        "multiple": False,
        "nullable": True,
        "default": None,
    },
    {
        "name": "quality",
        "label": "总重量（g）",
        "type": "number",
        "json_type": "float | null",
        "multiple": False,
        "nullable": True,
        "default": None,
    },
    {
        "name": "main_food_quality",
        "label": "主食材重量（g）",
        "type": "number",
        "json_type": "float | null",
        "multiple": False,
        "nullable": True,
        "default": None,
    },
    {
        "name": "water_quality",
        "label": "含水质量（g）",
        "type": "number",
        "json_type": "float | null",
        "multiple": False,
        "nullable": True,
        "default": None,
    },
    {
        "name": "device_model",
        "label": "设备型号",
        "type": "select",
        "json_type": "string | null",
        "multiple": False,
        "nullable": True,
        "default": None,
        "options": list(DEVICE_CHOICES),
    },
    {
        "name": "container_type",
        "label": "容器类型",
        "type": "select",
        "json_type": "list[string]",
        "multiple": True,
        "default": ["无"],
        "options": list(CONTAINER_TYPES),
    },
    {
        "name": "accessory_type",
        "label": "附件类型",
        "type": "select",
        "json_type": "list[string]",
        "multiple": True,
        "default": ["无"],
        "options": list(ACCESSORY_TYPES),
    },
    {
        "name": "rack_level",
        "label": "层位",
        "type": "select",
        "json_type": "list[string]",
        "multiple": True,
        "default": ["无"],
        "options": list(RACK_LEVELS),
    },
    {
        "name": "food_size",
        "label": "食物尺寸",
        "type": "integer",
        "json_type": "int | null",
        "multiple": False,
        "nullable": True,
        "default": None,
    },
)
