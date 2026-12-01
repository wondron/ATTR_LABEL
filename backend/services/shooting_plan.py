"""独立生成拍摄计划；分量规格与图片标注中的食物尺寸互不关联。"""

from __future__ import annotations

from collections import Counter
import random
import re
from typing import Any

from backend.core.constants import ACCESSORY_TYPES, CONTAINER_TYPES
from backend.schemas.shooting_plan import (
    MAX_AVAILABLE_PER_FOOD,
    MAX_FOOD_NAME_LENGTH,
    MAX_FOODS,
    MAX_PLAN_ROWS,
    MAX_PORTION_COUNT,
    MAX_SAMPLE_DRAWS,
    SHOOTING_PLAN_LIMITS,
    ShootingPlanRequest,
    _cases_per_food,
)


def _name_sort_key(value: str) -> tuple[Any, ...]:
    """GBK 字节序近似常用汉字拼音序，数字片段按数值排序。"""
    normalized = value.casefold()
    parts = tuple(
        (0, int(part)) if part.isascii() and part.isdigit()
        else (1, part.encode("gbk", errors="backslashreplace"))
        for part in re.split(r"([0-9]+)", normalized)
        if part
    )
    return parts, normalized, value


def _portion_labels(count: int) -> list[str]:
    return ["小", "中", "大"] if count == 3 else [str(index) for index in range(1, count + 1)]


def _build_text(rows: list[dict[str, Any]], summary: dict[str, Any]) -> str:
    mode = "随机抽样" if summary["sampled"] else "全量"
    lines = [
        "拍摄计划",
        f"食物种类：{summary['food_count']}",
        f"每种食物完整情况数：{summary['cases_per_food']}",
        f"每种食物全量张数：{summary['available_per_food']}",
        f"每种食物计划张数：{summary['selected_per_food']}（{mode}）",
        f"拍摄总张数：{summary['total_photos']}",
        f"计划情况数：{summary['total_rows']}",
        "",
        "食物名称\t容器\t配件\t层位\t分量规格\t拍摄张数",
    ]
    for row in rows:
        lines.append("\t".join(str(row[field]) for field in (
            "food_name", "container_type", "accessory_type", "rack_level",
            "portion_label", "count",
        )))
    return "\n".join(lines) + "\n"


def build_shooting_plan(
    request: ShootingPlanRequest, *, rng: random.Random | None = None,
) -> dict[str, Any]:
    """按单张照片无放回抽样，并把相同情况合并为拍摄张数。

    每张照片用整数编号表示，除以每情况张数即可定位组合。因此即使
    全量照片很多，也不必为每张照片创建一个对象。高比例抽样只抽取
    未被选择的照片，得到与直接无放回抽样相同的均匀分布。
    """
    foods = sorted(request.foods, key=_name_sort_key)
    containers = sorted(request.containers, key=_name_sort_key)
    accessories = sorted(request.accessories, key=_name_sort_key)
    level_count = request.rack_level_max - request.rack_level_min + 1
    labels = _portion_labels(request.portion_count)
    cases_per_food = _cases_per_food(request)
    available = cases_per_food * request.photos_per_case
    selected = request.target_per_food if request.target_per_food is not None else available
    sampled = selected < available
    food_count = len(foods)

    # 每行最多容纳 photos_per_case 张；这个下界不依赖随机结果。
    minimum_rows = ((selected + request.photos_per_case - 1) // request.photos_per_case) * food_count
    if minimum_rows > MAX_PLAN_ROWS:
        raise ValueError(
            f"计划结果超过 {MAX_PLAN_ROWS:,} 行，请减少食物、组合或目标张数。"
        )
    draws = min(selected, available - selected) * food_count if sampled else 0
    if draws > MAX_SAMPLE_DRAWS:
        raise ValueError(
            f"本次随机抽样需要处理 {draws:,} 张，超过 {MAX_SAMPLE_DRAWS:,} 张的容量限制；"
            "请减少食物、目标张数，或使用全量计划。"
        )

    generator = rng if rng is not None else random
    rows: list[dict[str, Any]] = []
    for food in foods:
        if not sampled:
            counts = ((case_index, request.photos_per_case) for case_index in range(cases_per_food))
        elif selected <= available // 2:
            selected_counts = Counter(
                photo_index // request.photos_per_case
                for photo_index in generator.sample(range(available), selected)
            )
            counts = iter(sorted(selected_counts.items()))
        else:
            omitted_counts = Counter(
                photo_index // request.photos_per_case
                for photo_index in generator.sample(range(available), available - selected)
            )
            counts = (
                (case_index, request.photos_per_case - omitted_counts.get(case_index, 0))
                for case_index in range(cases_per_food)
            )

        for case_index, count in counts:
            if count == 0:
                continue
            if len(rows) >= MAX_PLAN_ROWS:
                raise ValueError(
                    f"计划结果超过 {MAX_PLAN_ROWS:,} 行，请减少食物、组合或目标张数。"
                )
            dimension_index, portion_index = divmod(case_index, request.portion_count)
            dimension_index, rack_index = divmod(dimension_index, level_count)
            container_index, accessory_index = divmod(dimension_index, len(accessories))
            rows.append({
                "food_name": food,
                "container_type": containers[container_index],
                "accessory_type": accessories[accessory_index],
                "rack_level": request.rack_level_min + rack_index,
                "portion_label": labels[portion_index],
                "portion_index": portion_index + 1,
                "count": count,
            })

    summary = {
        "food_count": food_count,
        "cases_per_food": cases_per_food,
        "available_per_food": available,
        "selected_per_food": selected,
        "total_photos": selected * food_count,
        "total_rows": len(rows),
        "sampled": sampled,
    }
    return {"rows": rows, "summary": summary, "text": _build_text(rows, summary)}
