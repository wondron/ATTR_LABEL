from __future__ import annotations

import sys
import unittest
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from annotation_app.config import ACCESSORY_TYPES
from annotation_app.models import AnnotationValues, SaveAnnotationRequest
from annotation_app.parsers import parse_label_tsv


class AnnotationParsingTests(unittest.TestCase):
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
        self.assertIsNone(annotations["main_food_quality"])
        self.assertIsNone(annotations["water_quality"])

    def test_small_frying_basket_uses_correct_spelling_only(self) -> None:
        annotations = AnnotationValues.model_validate(
            {"accessory_type": ["小炸篮"]}
        )

        self.assertEqual(annotations.accessory_type, ["小炸篮"])
        self.assertIn("小炸篮", ACCESSORY_TYPES)

        frontend = (PACKAGE_ROOT / "annotation_app" / "static" / "app.js").read_text(
            encoding="utf-8"
        )
        self.assertIn("小炸篮", frontend)


if __name__ == "__main__":
    unittest.main()
