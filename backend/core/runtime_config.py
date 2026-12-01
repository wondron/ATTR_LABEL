"""与 dev.mjs / build_frontend.sh 语义一致的扁平 YAML 配置加载。"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path
from typing import NoReturn

from backend.core.constants import PROJECT_ROOT


def die(message: str) -> NoReturn:
    print(f"错误：{message}", file=sys.stderr)
    raise SystemExit(2)


def is_readable_file(path: Path) -> bool:
    try:
        return path.is_file() and os.access(path, os.R_OK)
    except OSError:
        return False


def resolve_from_project(value: str | Path) -> Path:
    path = Path(value)
    if path.is_absolute():
        return path
    return PROJECT_ROOT / path


def strip_unquoted_inline_comment(line: str) -> str:
    in_single = False
    in_double = False
    for index, char in enumerate(line):
        if char == "'" and not in_double:
            in_single = not in_single
        elif char == '"' and not in_single:
            in_double = not in_double
        elif (
            char == "#"
            and not in_single
            and not in_double
            and (index == 0 or line[index - 1].isspace())
        ):
            return line[:index].rstrip()
    return line


def parse_yaml_file(file_path: Path) -> dict[str, str]:
    parsed: dict[str, str] = {}
    text = file_path.read_text(encoding="utf-8")
    for line_no, raw_line in enumerate(text.splitlines(), start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line in {"---", "..."}:
            continue
        line = strip_unquoted_inline_comment(line)
        if not line:
            continue
        match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$", line)
        if not match:
            die(f"配置文件格式无效（第 {line_no} 行，需要扁平的 KEY: value）：{file_path}")
        value = match.group(2).strip()
        if len(value) >= 2 and (
            (value.startswith('"') and value.endswith('"'))
            or (value.startswith("'") and value.endswith("'"))
        ):
            value = value[1:-1]
        parsed[match.group(1)] = value
    return parsed


def apply_file_env(file_env: dict[str, str]) -> None:
    for key, value in file_env.items():
        current = os.environ.get(key)
        if current is None or current == "":
            os.environ[key] = value


def select_config_file() -> Path | None:
    specified = os.environ.get("ENV_FILE")
    if specified is not None and specified != "":
        file_path = resolve_from_project(specified)
        if not is_readable_file(file_path):
            die(f"指定的配置文件不存在或不可读：{file_path}")
        return file_path
    config_yaml = PROJECT_ROOT / "config" / "config.yaml"
    if is_readable_file(config_yaml):
        return config_yaml
    return None


def load_runtime_config() -> Path | None:
    """把选中的一份 YAML 填入进程环境。返回已加载路径，未加载文件则为 None。"""
    loaded = select_config_file()
    if loaded is not None:
        apply_file_env(parse_yaml_file(loaded))
    return loaded
