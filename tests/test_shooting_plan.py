from __future__ import annotations

from collections import Counter
import random
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from backend.schemas.shooting_plan import (
    MAX_AVAILABLE_PER_FOOD,
    MAX_FOOD_NAME_LENGTH,
    ShootingPlanRequest,
)
from backend.services.shooting_plan import build_shooting_plan


class ShootingPlanTests(unittest.TestCase):
    def request(self, **changes) -> ShootingPlanRequest:
        values = {
            "foods": ["苹果", "鸡翅"],
            "containers": ["无", "玻璃容器"],
            "accessories": ["无", "烤盘"],
            "rack_level_min": 1,
            "rack_level_max": 2,
            "portion_count": 3,
            "photos_per_case": 4,
        }
        values.update(changes)
        return ShootingPlanRequest.model_validate(values)

    def test_full_plan_includes_all_combinations_and_independent_quantities(self) -> None:
        result = build_shooting_plan(self.request())
        self.assertEqual(result["summary"], {
            "food_count": 2, "cases_per_food": 24, "available_per_food": 96,
            "selected_per_food": 96, "total_photos": 192, "total_rows": 48,
            "sampled": False,
        })
        self.assertTrue(all(row["count"] == 4 for row in result["rows"]))
        self.assertEqual({row["portion_label"] for row in result["rows"]}, {"小", "中", "大"})
        self.assertEqual({row["rack_level"] for row in result["rows"]}, {1, 2})
        self.assertEqual({row["container_type"] for row in result["rows"]}, {"无", "玻璃容器"})

    def test_target_is_per_food_and_can_cut_through_repeated_cases(self) -> None:
        result = build_shooting_plan(self.request(target_per_food=7), rng=random.Random(12))
        totals: Counter[str] = Counter()
        for row in result["rows"]:
            totals[row["food_name"]] += row["count"]
            self.assertGreaterEqual(row["count"], 1)
            self.assertLessEqual(row["count"], 4)
        self.assertEqual(totals, {"苹果": 7, "鸡翅": 7})
        self.assertEqual(result["summary"]["total_photos"], 14)
        self.assertTrue(result["summary"]["sampled"])
        self.assertLess(result["summary"]["total_rows"], 48)

    def test_seed_reproduces_draws_and_each_food_is_sampled_independently(self) -> None:
        request = self.request(target_per_food=17)
        first = build_shooting_plan(request, rng=random.Random(987))
        second = build_shooting_plan(request, rng=random.Random(987))
        self.assertEqual(first, second)
        signatures = {}
        for food in request.foods:
            signatures[food] = [
                (row["container_type"], row["accessory_type"], row["rack_level"], row["portion_index"], row["count"])
                for row in first["rows"] if row["food_name"] == food
            ]
        self.assertNotEqual(signatures["苹果"], signatures["鸡翅"])

    def test_single_case_sampling_counts_photos_instead_of_whole_cases(self) -> None:
        result = build_shooting_plan(self.request(
            containers=["无"], accessories=["无"], rack_level_min=0,
            rack_level_max=0, portion_count=1, photos_per_case=10,
            target_per_food=3,
        ), rng=random.Random(1))
        self.assertEqual([row["count"] for row in result["rows"]], [3, 3])

    def test_high_ratio_sampling_uses_complement_and_keeps_exact_totals(self) -> None:
        rng = random.Random(3)
        original_sample = rng.sample
        with patch.object(rng, "sample", wraps=original_sample) as sample:
            result = build_shooting_plan(self.request(target_per_food=95), rng=rng)
        self.assertEqual([call.args[1] for call in sample.call_args_list], [1, 1])
        self.assertEqual(sum(row["count"] for row in result["rows"]), 190)
        self.assertEqual(Counter(row["count"] for row in result["rows"]), {4: 46, 3: 2})

    def test_target_equal_to_available_matches_full_plan_without_random_work(self) -> None:
        full = build_shooting_plan(self.request())
        rng = random.Random(2)
        with patch.object(rng, "sample", side_effect=AssertionError("不应抽样")):
            exact = build_shooting_plan(self.request(target_per_food=96), rng=rng)
        self.assertEqual(full, exact)

    def test_order_follows_names_containers_accessories_levels_and_portions(self) -> None:
        result = build_shooting_plan(self.request(
            foods=["食物10", "苹果", "食物2", "鸡翅"], portion_count=12,
        ))
        rows = result["rows"]
        self.assertEqual(list(dict.fromkeys(row["food_name"] for row in rows)), ["鸡翅", "苹果", "食物2", "食物10"])
        first_food = [row for row in rows if row["food_name"] == "鸡翅"]
        self.assertEqual(list(dict.fromkeys(row["container_type"] for row in first_food)), ["玻璃容器", "无"])
        first_container = [row for row in first_food if row["container_type"] == "玻璃容器"]
        self.assertEqual(list(dict.fromkeys(row["accessory_type"] for row in first_container)), ["烤盘", "无"])
        first_accessory = [row for row in first_container if row["accessory_type"] == "烤盘"]
        self.assertEqual([row["rack_level"] for row in first_accessory], [1] * 12 + [2] * 12)
        self.assertEqual([row["portion_label"] for row in first_accessory[:12]], [str(number) for number in range(1, 13)])

    def test_food_names_are_trimmed_and_all_selections_are_deduplicated(self) -> None:
        request = self.request(
            foods=[" 苹果 ", "苹果", "鸡翅"],
            containers=["无", "无", "玻璃容器"],
            accessories=[" 无 ", "无", "烤盘"],
        )
        self.assertEqual(request.foods, ["苹果", "鸡翅"])
        self.assertEqual(request.containers, ["无", "玻璃容器"])
        self.assertEqual(request.accessories, ["无", "烤盘"])
        self.assertEqual(build_shooting_plan(request)["summary"]["cases_per_food"], 24)

    def test_txt_is_complete_tab_separated_and_uses_sorted_rows(self) -> None:
        result = build_shooting_plan(self.request(target_per_food=7), rng=random.Random(1))
        text = result["text"]
        self.assertTrue(text.startswith("拍摄计划\n"))
        self.assertIn("每种食物计划张数：7（随机抽样）", text)
        self.assertIn("拍摄总张数：14", text)
        header = "食物名称\t容器\t配件\t层位\t分量规格\t拍摄张数\n"
        self.assertIn(header, text)
        data_lines = text.split(header, 1)[1].splitlines()
        self.assertEqual(len(data_lines), len(result["rows"]))
        for line, row in zip(data_lines, result["rows"]):
            self.assertEqual(line.split("\t"), [str(row[field]) for field in (
                "food_name", "container_type", "accessory_type", "rack_level", "portion_label", "count",
            )])
        self.assertTrue(text.endswith("\n"))

    def test_target_above_available_and_reversed_levels_are_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "不能超过全量张数 96"):
            self.request(target_per_food=97)
        with self.assertRaisesRegex(ValueError, "层位下限不能大于"):
            self.request(rack_level_min=4, rack_level_max=2)

    def test_rejects_invalid_values_and_extra_fields(self) -> None:
        invalid_values = [
            {"foods": []}, {"foods": [" "]}, {"foods": ["鸡\t翅"]},
            {"foods": ["鸡\n翅"]}, {"foods": ["鸡\x7f翅"]},
            {"foods": ["鸡\u2028翅"]}, {"foods": ["鸡\u200b翅"]},
            {"foods": ["鸡" * (MAX_FOOD_NAME_LENGTH + 1)]},
            {"containers": []}, {"containers": ["未定义容器"]},
            {"accessories": []}, {"accessories": ["未定义配件"]},
            {"rack_level_min": -1}, {"rack_level_max": 6},
            {"portion_count": 0}, {"portion_count": 101},
            {"photos_per_case": 0}, {"target_per_food": 0},
            {"photos_per_case": True}, {"portion_count": "3"},
            {"rack_level_min": 1.0}, {"target_per_food": False},
            {"unrecognized": 1},
        ]
        for values in invalid_values:
            with self.subTest(values=values), self.assertRaises(ValueError):
                self.request(**values)

    def test_capacity_errors_precede_expensive_work(self) -> None:
        with self.assertRaisesRegex(ValueError, "全量张数不能超过"):
            self.request(photos_per_case=MAX_AVAILABLE_PER_FOOD)
        with patch("backend.services.shooting_plan.MAX_PLAN_ROWS", 10):
            with self.assertRaisesRegex(ValueError, "超过 10 行"):
                build_shooting_plan(self.request())
        with patch("backend.services.shooting_plan.MAX_SAMPLE_DRAWS", 10):
            with self.assertRaisesRegex(ValueError, "随机抽样需要处理"):
                build_shooting_plan(self.request(target_per_food=7))

    def test_large_repetition_count_does_not_expand_photos(self) -> None:
        result = build_shooting_plan(self.request(
            containers=["无"], accessories=["无"], rack_level_min=0,
            rack_level_max=0, portion_count=1, photos_per_case=100_000_000,
            target_per_food=7,
        ), rng=random.Random(4))
        self.assertEqual(len(result["rows"]), 2)
        self.assertEqual(result["summary"]["total_photos"], 14)


if __name__ == "__main__":
    unittest.main()
