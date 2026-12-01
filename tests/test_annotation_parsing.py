from __future__ import annotations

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


if __name__ == "__main__":
    unittest.main()
