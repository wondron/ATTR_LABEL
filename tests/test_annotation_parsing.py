from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from backend.core.constants import ACCESSORY_TYPES, FIELD_DEFINITIONS
from backend.schemas.annotations import AnnotationValues, SaveAnnotationRequest
from backend.services.parsers import parse_label_tsv


class AnnotationParsingTests(unittest.TestCase):
    def test_recipe_name_normalizes_text_and_legacy_defaults(self) -> None:
        self.assertEqual(AnnotationValues().recipe_name, "无")
        for raw, expected in ((None, "无"), ("", "无"), (" \t ", "无"), ("  红烧排骨  ", "红烧排骨")):
            with self.subTest(raw=raw):
                annotations = AnnotationValues.model_validate({"recipe_name": raw})
                self.assertEqual(annotations.recipe_name, expected)
        for raw in (123, True, [], {}):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "recipe_name"):
                AnnotationValues.model_validate({"recipe_name": raw})

    def test_recipe_name_save_requires_json_string(self) -> None:
        for raw, expected in (("红烧排骨", "红烧排骨"), ("  蛋挞  ", "蛋挞"), ("", "无")):
            with self.subTest(raw=raw):
                request = SaveAnnotationRequest.model_validate({
                    "annotations": {"recipe_name": raw}, "revision": "__missing__",
                })
                self.assertEqual(request.annotations.recipe_name, expected)
        for raw in (None, 123, 1.5, True, [], {}):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "recipe_name"):
                SaveAnnotationRequest.model_validate({
                    "annotations": {"recipe_name": raw}, "revision": "__missing__",
                })

    def test_weight_fields_normalize_legacy_values_and_defaults(self) -> None:
        for field_name in ("main_food_quality", "water_quality"):
            self.assertIsNone(getattr(AnnotationValues(), field_name))
            for raw, expected in (("", None), (None, None), (0, 0.0), (125, 125.0), ("12.5", 12.5)):
                with self.subTest(field_name=field_name, raw=raw):
                    annotations = AnnotationValues.model_validate({field_name: raw})
                    actual = getattr(annotations, field_name)
                    self.assertEqual(actual, expected)
                    if expected is not None:
                        self.assertIsInstance(actual, float)

    def test_weight_fields_save_require_finite_json_number_or_null(self) -> None:
        for field_name in ("main_food_quality", "water_quality"):
            for raw in (None, 0, 12.5):
                with self.subTest(field_name=field_name, raw=raw):
                    request = SaveAnnotationRequest.model_validate({
                        "annotations": {field_name: raw}, "revision": "__missing__",
                    })
                    self.assertEqual(getattr(request.annotations, field_name), raw)
            for raw in ("12.5", "", True, [], float("nan"), float("inf")):
                with self.subTest(field_name=field_name, raw=raw), self.assertRaisesRegex(ValueError, field_name):
                    SaveAnnotationRequest.model_validate({
                        "annotations": {field_name: raw}, "revision": "__missing__",
                    })

    def test_legacy_seven_column_tsv_defaults_new_weight_field_to_null(self) -> None:
        annotations = parse_label_tsv(
            "food_name\tfood_count\tcontainer_type\taccessory_type\tquality\track_level\tfood_size\n"
            "包子\t2\t无\t烤盘\t125.5\t1\t8\n"
        )
        self.assertEqual(annotations["quality"], 125.5)
        self.assertEqual(annotations["recipe_name"], "无")
        self.assertIsNone(annotations["main_food_quality"])
        self.assertIsNone(annotations["water_quality"])

    def test_small_frying_basket_uses_correct_spelling_only(self) -> None:
        annotations = AnnotationValues.model_validate(
            {"accessory_type": ["小炸篮"]}
        )

        self.assertEqual(annotations.accessory_type, ["小炸篮"])
        self.assertIn("小炸篮", ACCESSORY_TYPES)

        frontend = (
            PACKAGE_ROOT / "frontend" / "src" / "domain" / "fields.ts"
        ).read_text(encoding="utf-8")
        self.assertIn("小炸篮", frontend)

    def test_device_model_distinguishes_unknown_none_and_unspecified(self) -> None:
        cases = (
            ("C9277A", "C9277A"),
            ("未知", "未知"),
            ("未知型号", "未知"),
            (" 无 ", "无"),
            (None, None),
            ("", None),
            ("null", None),
        )
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(AnnotationValues.model_validate({"device_model": raw}).device_model, expected)
        self.assertIsNone(AnnotationValues().device_model)  # 默认仍是“未指定”
        for raw in ("其他", "X100"):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "device_model"):
                AnnotationValues.model_validate({"device_model": raw})
        for raw in ("未知", "无"):
            with self.subTest(saved=raw):
                request = SaveAnnotationRequest.model_validate({
                    "annotations": {"device_model": raw}, "revision": "__missing__",
                })
                self.assertEqual(request.annotations.device_model, raw)
        device_field = next(field for field in FIELD_DEFINITIONS if field["name"] == "device_model")
        self.assertEqual(device_field["options"][-2:], ["未知", "无"])
        self.assertIsNone(device_field["default"])

    def test_recipe_ingredients_allow_only_chinese_separated_by_spaces(self) -> None:
        self.assertIsNone(AnnotationValues().recipe_ingredients)  # 默认为空
        cases = (
            (None, None),
            ("", None),
            ("  　 ", None),
            ("苹果 香蕉 葡萄", "苹果 香蕉 葡萄"),
            ("  苹果　香蕉\t\t葡萄  ", "苹果 香蕉 葡萄"),  # 全角空格、制表符和连续空格都算一个分隔
            ("西红柿", "西红柿"),
            ("𫚕鱼 䲟鱼", "𫚕鱼 䲟鱼"),  # 扩展区的汉字
        )
        for raw, expected in cases:
            with self.subTest(raw=raw):
                annotations = AnnotationValues.model_validate({"recipe_ingredients": raw})
                self.assertEqual(annotations.recipe_ingredients, expected)
        for raw, shown in (
            ("苹果,香蕉", "“,”"),
            ("苹果，香蕉", "“，”"),
            ("苹果、香蕉；葡萄。", "“、”“；”“。”"),
            ("apple 香蕉", "“a”“p”“l”“e”"),
            ("ＸＯ酱", "“Ｘ”“Ｏ”"),
            ("鸡蛋2", "“2”"),
            ("番茄(大)", "“(”“)”"),
            ("苹果​香蕉", "不可见字符 U+200B"),
        ):
            with self.subTest(raw=raw), self.assertRaisesRegex(
                ValueError, re.escape(f"recipe_ingredients 只能有中文和空格，不能有{shown}"),
            ):
                AnnotationValues.model_validate({"recipe_ingredients": raw})
        for raw in (123, True, ["苹果"]):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "recipe_ingredients"):
                AnnotationValues.model_validate({"recipe_ingredients": raw})

        request = SaveAnnotationRequest.model_validate({
            "annotations": {"recipe_ingredients": " 苹果  香蕉 "}, "revision": "__missing__",
        })
        self.assertEqual(request.annotations.recipe_ingredients, "苹果 香蕉")
        self.assertIsNone(SaveAnnotationRequest.model_validate({
            "annotations": {"recipe_ingredients": None}, "revision": "__missing__",
        }).annotations.recipe_ingredients)
        for raw in (123, ["苹果"]):
            with self.subTest(saved=raw), self.assertRaisesRegex(ValueError, "recipe_ingredients 必须是 字符串 或 null"):
                SaveAnnotationRequest.model_validate({
                    "annotations": {"recipe_ingredients": raw}, "revision": "__missing__",
                })
        field = next(field for field in FIELD_DEFINITIONS if field["name"] == "recipe_ingredients")
        self.assertEqual((field["label"], field["type"], field["default"]), ("菜谱食材列表", "text", None))

    def test_data_type_is_a_single_configured_choice_defaulting_to_none(self) -> None:
        self.assertEqual(AnnotationValues().data_type, "无")
        for raw, expected in ((None, "无"), ("", "无"), (" 无 ", "无"), ("计划外", "计划外"), (" 计划外 ", "计划外")):
            with self.subTest(raw=raw):
                self.assertEqual(AnnotationValues.model_validate({"data_type": raw}).data_type, expected)
        for raw in ("补拍", ["计划外"], 1):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "data_type"):
                AnnotationValues.model_validate({"data_type": raw})
        request = SaveAnnotationRequest.model_validate({
            "annotations": {"data_type": "计划外"}, "revision": "__missing__",
        })
        self.assertEqual(request.annotations.data_type, "计划外")
        for raw in (None, ["计划外"]):
            with self.subTest(saved=raw), self.assertRaisesRegex(ValueError, "data_type 必须是 字符串"):
                SaveAnnotationRequest.model_validate({"annotations": {"data_type": raw}, "revision": "__missing__"})
        field = next(field for field in FIELD_DEFINITIONS if field["name"] == "data_type")
        self.assertEqual(field["options"], ["无", "计划外"])
        self.assertEqual(field["default"], "无")
        self.assertFalse(field["multiple"])


if __name__ == "__main__":
    unittest.main()
