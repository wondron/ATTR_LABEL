"""拍摄计划请求模型与限制常量。"""

from __future__ import annotations

import unicodedata
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.core.constants import ACCESSORY_TYPES, CONTAINER_TYPES


MAX_PORTION_COUNT = 100
MAX_FOODS = 1_000
MAX_FOOD_NAME_LENGTH = 200
MAX_PLAN_ROWS = 100_000
MAX_SAMPLE_DRAWS = 1_000_000
MAX_AVAILABLE_PER_FOOD = 1_000_000_000

SHOOTING_PLAN_LIMITS = {
    "portion_count": MAX_PORTION_COUNT,
    "max_foods": MAX_FOODS,
    "max_food_name_length": MAX_FOOD_NAME_LENGTH,
    "max_rows": MAX_PLAN_ROWS,
    "max_sampled_photos": MAX_SAMPLE_DRAWS,
    "max_available_per_food": MAX_AVAILABLE_PER_FOOD,
}

def _cases_per_food(request: ShootingPlanRequest) -> int:
    return (
        len(request.containers)
        * len(request.accessories)
        * (request.rack_level_max - request.rack_level_min + 1)
        * request.portion_count
    )


class ShootingPlanRequest(BaseModel):
    """所有食物共用参数；目标张数对每一种食物独立生效。"""

    model_config = ConfigDict(extra="forbid")

    foods: list[str] = Field(min_length=1, max_length=MAX_FOODS)
    containers: list[str] = Field(min_length=1, max_length=len(CONTAINER_TYPES))
    accessories: list[str] = Field(min_length=1, max_length=len(ACCESSORY_TYPES))
    rack_level_min: int = Field(ge=0, le=5, strict=True)
    rack_level_max: int = Field(ge=0, le=5, strict=True)
    portion_count: int = Field(ge=1, le=MAX_PORTION_COUNT, strict=True)
    photos_per_case: int = Field(ge=1, strict=True)
    target_per_food: int | None = Field(default=None, ge=1, strict=True)

    @field_validator("foods")
    @classmethod
    def validate_foods(cls, values: list[str]) -> list[str]:
        result: list[str] = []
        seen: set[str] = set()
        for value in values:
            # TXT 使用制表符分列，换行及不可见控制字符都不能进入食物名。
            if any(
                unicodedata.category(character) in {"Cc", "Cf", "Cs", "Zl", "Zp"}
                for character in value
            ):
                raise ValueError("食物名称不能包含制表符、换行或其他控制字符。")
            value = value.strip()
            if not value:
                raise ValueError("食物名称不能为空。")
            if len(value) > MAX_FOOD_NAME_LENGTH:
                raise ValueError(f"每个食物名称最多 {MAX_FOOD_NAME_LENGTH} 个字符。")
            if value not in seen:
                seen.add(value)
                result.append(value)
        return result

    @field_validator("containers")
    @classmethod
    def validate_containers(cls, values: list[str]) -> list[str]:
        return _validate_options(values, CONTAINER_TYPES, "容器")

    @field_validator("accessories")
    @classmethod
    def validate_accessories(cls, values: list[str]) -> list[str]:
        return _validate_options(values, ACCESSORY_TYPES, "配件")

    @model_validator(mode="after")
    def validate_range_and_target(self) -> ShootingPlanRequest:
        if self.rack_level_min > self.rack_level_max:
            raise ValueError("层位下限不能大于层位上限。")
        available = _cases_per_food(self) * self.photos_per_case
        if available > MAX_AVAILABLE_PER_FOOD:
            raise ValueError(
                f"每种食物全量张数不能超过 {MAX_AVAILABLE_PER_FOOD:,}，"
                "请减少组合或每种情况的张数。"
            )
        if self.target_per_food is not None and self.target_per_food > available:
            raise ValueError(
                f"每种食物目标张数不能超过全量张数 {available:,}。"
            )
        return self

def _validate_options(values: list[str], options: tuple[str, ...], label: str) -> list[str]:
    result = list(dict.fromkeys(value.strip() for value in values))
    invalid = [value for value in result if value not in options]
    if invalid:
        raise ValueError(f"{label}类型无效，请从现有选项中选择。")
    return result
