from __future__ import annotations

import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from annotation_app.config import ACCESSORY_TYPES, CONTAINER_TYPES
from annotation_app.main import create_app
from annotation_app.watcher import DirectorySyncService
from frontend_build_fixture import (
    SHOOTING_PLAN_ASSET_PATH,
    assert_page_and_hashed_asset,
    write_fake_frontend_build,
)


class ShootingPlanApiTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        temp_root = Path(temporary.name)
        self.root = temp_root / "data"
        self.root.mkdir()
        self.static_dir = write_fake_frontend_build(temp_root / "fake-static")
        self.app = create_app(self.root, static_dir=self.static_dir)
        # These endpoints are independent of the annotation-directory lifecycle.
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    @staticmethod
    def payload(**changes: object) -> dict[str, object]:
        payload: dict[str, object] = {
            "foods": ["鸡翅", "土豆"],
            "containers": ["无", "玻璃容器"],
            "accessories": ["无", "烤盘"],
            "rack_level_min": 1,
            "rack_level_max": 2,
            "portion_count": 3,
            "photos_per_case": 5,
            "target_per_food": None,
        }
        return {**payload, **changes}

    def generate(self, **changes: object):
        return self.client.post(
            "/api/v1/shooting-plan", json=self.payload(**changes)
        )

    def test_page_and_assets_are_available_without_annotation_session(self) -> None:
        with patch.object(
            DirectorySyncService,
            "start",
            new=AsyncMock(side_effect=AssertionError("不应启动标注目录扫描")),
        ):
            page = self.client.get("/shooting-plan")
            assert_page_and_hashed_asset(
                self,
                self.client,
                "/shooting-plan",
                SHOOTING_PLAN_ASSET_PATH,
                expected_text="拍摄计划",
            )
            self.assertNotIn("set-cookie", page.headers)
            self.assertEqual(len(self.app.state.client_sessions), 0)

    def test_config_reuses_annotation_choices_and_publishes_limits(self) -> None:
        response = self.client.get("/api/v1/shooting-plan/config")
        self.assertEqual(response.status_code, 200, response.text)
        config = response.json()
        self.assertEqual(config["containers"], list(CONTAINER_TYPES))
        self.assertEqual(config["accessories"], list(ACCESSORY_TYPES))
        self.assertEqual(config["rack_levels"], list(range(6)))
        for name in ("portion_count", "max_rows", "max_sampled_photos"):
            self.assertGreater(config["limits"][name], 0, name)

    def test_random_target_is_applied_to_each_food(self) -> None:
        response = self.generate(target_per_food=7)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        per_food: Counter[str] = Counter()
        combinations = set()
        for row in result["rows"]:
            per_food[row["food_name"]] += row["count"]
            self.assertGreaterEqual(row["count"], 1)
            self.assertLessEqual(row["count"], 5)
            combinations.add(tuple(row[key] for key in (
                "food_name", "container_type", "accessory_type",
                "rack_level", "portion_index",
            )))
        self.assertEqual(per_food, {"鸡翅": 7, "土豆": 7})
        self.assertEqual(len(combinations), len(result["rows"]))
        self.assertEqual(result["summary"]["available_per_food"], 120)
        self.assertEqual(result["summary"]["selected_per_food"], 7)
        self.assertEqual(result["summary"]["total_photos"], 14)
        self.assertEqual(result["summary"]["total_rows"], len(result["rows"]))
        self.assertTrue(result["summary"]["sampled"])
        self.assertIn("鸡翅", result["text"])
        self.assertIn("土豆", result["text"])

    def test_omitted_target_retains_all_cases_for_each_food(self) -> None:
        payload = self.payload()
        payload.pop("target_per_food")
        response = self.client.post("/api/v1/shooting-plan", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["summary"]["cases_per_food"], 24)
        self.assertEqual(result["summary"]["selected_per_food"], 120)
        self.assertEqual(result["summary"]["total_photos"], 240)
        self.assertEqual(len(result["rows"]), 48)
        self.assertFalse(result["summary"]["sampled"])
        self.assertTrue(all(row["count"] == 5 for row in result["rows"]))
        self.assertEqual(
            {row["portion_label"] for row in result["rows"]}, {"小", "中", "大"}
        )

    def test_target_above_per_food_capacity_returns_explanatory_error(self) -> None:
        response = self.generate(target_per_food=121)
        self.assertEqual(response.status_code, 422, response.text)
        detail = response.json()["detail"]
        message = (
            detail["message"] if isinstance(detail, dict)
            else " ".join(error["msg"] for error in detail)
        )
        self.assertIn("每种食物", message)
        self.assertIn("120", message)

    def test_invalid_configuration_returns_validation_error(self) -> None:
        for invalid in (
            {"target_per_food": 0},
            {"rack_level_min": 3, "rack_level_max": 1},
            {"containers": ["不存在的容器"]},
            {"foods": []},
        ):
            with self.subTest(invalid=invalid):
                response = self.generate(**invalid)
                self.assertEqual(response.status_code, 422, response.text)
                self.assertIn("detail", response.json())

    def test_generation_neither_starts_scanning_nor_changes_annotation_files(self) -> None:
        sidecar = self.root / "existing.json"
        sidecar.write_text('{"annotations": {"food_name": "原有标注"}}', encoding="utf-8")
        before = {path.name: path.read_bytes() for path in self.root.iterdir()}
        with patch.object(
            DirectorySyncService,
            "start",
            new=AsyncMock(side_effect=AssertionError("不应启动标注目录扫描")),
        ):
            config = self.client.get("/api/v1/shooting-plan/config")
            response = self.generate(target_per_food=7)
        self.assertEqual(config.status_code, 200, config.text)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("set-cookie", response.headers)
        self.assertEqual(len(self.app.state.client_sessions), 0)
        after = {path.name: path.read_bytes() for path in self.root.iterdir()}
        self.assertEqual(before, after)


if __name__ == "__main__":
    unittest.main()
