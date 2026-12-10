"""菜谱食材列表的写法：只能有中文和空格，食材之间用空格分开，例如“苹果 香蕉 葡萄”。

前端 frontend/src/domain/ingredients.ts 使用同一套字符范围，两边须同时修改。
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

# 中日韩统一表意文字（基本区、扩展 A～H）和兼容表意文字；不含“〇”“々”、部首和标点。
CHINESE_CHARACTERS = "㐀-䶿一-鿿豈-﫿\U00020000-\U000323af"
# 看起来是空格的字符（含全角空格、不换行空格），统一换成一个半角空格。只列 Python 与 JavaScript
# 都视为空白的字符，两边的判定才一致。
SPACE_CHARACTERS = " \t\n\r\f\v   -     　"

_SPACES = re.compile(f"[{SPACE_CHARACTERS}]+")
_NOT_ALLOWED = re.compile(f"[^{CHINESE_CHARACTERS}{SPACE_CHARACTERS}]")
MAX_SHOWN_CHARACTERS = 5


def describe_character(char: str) -> str:
    """错误信息中的字符：看得见的加引号，看不见的（控制、格式字符）写成码位。"""
    if unicodedata.category(char)[0] in "CZ":
        return f"不可见字符 U+{ord(char):04X}"
    return f"“{char}”"


def invalid_ingredient_characters(text: str) -> list[str]:
    """按出现顺序返回不允许的字符，去重。"""
    return list(dict.fromkeys(_NOT_ALLOWED.findall(text)))


def normalize_recipe_ingredients(value: Any) -> str | None:
    """规范为“苹果 香蕉 葡萄”的写法；空白统一为一个半角空格，空字符串保存为 null。"""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("recipe_ingredients 必须是字符串或 null。")
    text = _SPACES.sub(" ", value).strip()
    if not text:
        return None
    invalid = invalid_ingredient_characters(text)
    if invalid:
        shown = "".join(describe_character(char) for char in invalid[:MAX_SHOWN_CHARACTERS])
        raise ValueError(f"recipe_ingredients 只能有中文和空格，不能有{shown}：{value!r}")
    return text
