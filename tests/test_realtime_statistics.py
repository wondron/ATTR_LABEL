from __future__ import annotations

import asyncio
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from fastapi.testclient import TestClient
from PIL import Image

if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from backend.core.constants import MISSING_REVISION
from backend import create_app
from backend.schemas.annotations import AnnotationValues
from backend.repositories.annotation_repository import AnnotationRepository
from backend.services.watcher import DirectorySyncService
from frontend_build_fixture import (
    INDEX_ASSET_PATH,
    assert_page_and_hashed_asset,
    write_fake_frontend_build,
)


def sample_annotations(food_name: str = "包子") -> dict[str, object]:
    return {
        "food_name": food_name,
        "recipe_name": f"蒸{food_name}",
        "food_count": 2,
        "quality": 123.5,
        "main_food_quality": 75.25,
        "water_quality": 25.5,
        "device_model": "C9277A",
        "container_type": ["陶瓷容器"],
        "accessory_type": ["烤盘"],
        "rack_level": ["2"],
        "food_size": 8,
    }


class LinuxStatisticsTests(unittest.TestCase):
    def test_filtered_statistics_use_selected_ids_for_totals_and_distributions(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary).resolve()
            for name in ("a.jpg", "b.jpg", "nested/a.jpg", "unlabeled.jpg", "broken.jpg"):
                image_path = data_dir / name
                image_path.parent.mkdir(parents=True, exist_ok=True)
                Image.new("RGB", (8, 8), "red").save(image_path)
            for name, food_name, count in (
                ("a.json", "包子", 2),
                ("b.json", "鸡蛋", 3),
                ("nested/a.json", "包子", 0),
            ):
                annotations = {**sample_annotations(food_name), "food_count": count}
                if name == "nested/a.json":
                    del annotations["recipe_name"]
                (data_dir / name).write_text(
                    json.dumps({"annotations": annotations}, ensure_ascii=False),
                    encoding="utf-8",
                )
            (data_dir / "broken.json").write_text("{invalid", encoding="utf-8")

            with TestClient(create_app(data_dir)) as client:
                response = client.post(
                    "/api/v1/statistics",
                    params={"directory_generation": 0},
                    json={"image_ids": [
                        "a.jpg", "nested/a.jpg", "unlabeled.jpg", "broken.jpg",
                        "a.jpg", "missing.jpg", "../outside.jpg",
                    ]},
                )
                self.assertEqual(response.status_code, 200, response.text)
                payload = response.json()
                self.assertEqual(payload["summary"], {
                    "total": 4, "labeled": 3, "valid": 2,
                    "unlabeled": 1, "invalid": 1,
                })
                fields = {field["name"]: field for field in payload["fields"]}
                self.assertEqual(fields["food_name"]["values"], [{
                    "value": "包子", "label": "包子", "count": 2,
                    "percentage": 100.0, "is_missing": False,
                }])
                self.assertEqual(fields["recipe_name"]["label"], "菜谱名称")
                self.assertEqual(
                    {item["value"]: (item["count"], item["percentage"])
                     for item in fields["recipe_name"]["values"]},
                    {"蒸包子": (1, 50.0), "无": (1, 50.0)},
                )
                self.assertEqual(
                    {item["value"]: (item["count"], item["percentage"])
                     for item in fields["food_count"]["values"] if item["count"]},
                    {0: (1, 50.0), 2: (1, 50.0)},
                )

                empty = client.post(
                    "/api/v1/statistics",
                    params={"directory_generation": 0},
                    json={"image_ids": []},
                )
                self.assertEqual(empty.status_code, 200, empty.text)
                self.assertTrue(all(value == 0 for value in empty.json()["summary"].values()))
                self.assertTrue(all(field["valid_annotations"] == 0 for field in empty.json()["fields"]))

                missing_scope = client.post(
                    "/api/v1/statistics", params={"directory_generation": 0}, json={}
                )
                self.assertEqual(missing_scope.status_code, 422)
                stale = client.post(
                    "/api/v1/statistics", params={"directory_generation": 1},
                    json={"image_ids": ["a.jpg"]},
                )
                self.assertEqual(stale.status_code, 409, stale.text)
                self.assertEqual(stale.json()["detail"]["code"], "data_directory_changed")

    def test_statistics_and_frontend_realtime_contract(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            data_dir = root / "data"
            data_dir.mkdir()
            for name in ("a.jpg", "b.jpg", "c.jpg"):
                Image.new("RGB", (8, 8), "red").save(data_dir / name)
            (data_dir / "b.json").write_text("{invalid", encoding="utf-8")

            static_dir = write_fake_frontend_build(root / "fake-static")
            with TestClient(
                create_app(
                    data_dir,
                    allowed_data_roots=(data_dir,),
                    static_dir=static_dir,
                )
            ) as client:
                saved = client.put(
                    "/api/v1/annotation",
                    params={"image_id": "a.jpg", "directory_generation": 0},
                    json={
                        "revision": MISSING_REVISION,
                        "annotations": sample_annotations(),
                    },
                )
                self.assertEqual(saved.status_code, 200, saved.text)

                response = client.get(
                    "/api/v1/statistics",
                    params={"directory_generation": 0},
                )
                self.assertEqual(response.status_code, 200, response.text)
                payload = response.json()
                self.assertEqual(
                    payload["summary"],
                    {
                        "total": 3,
                        "labeled": 2,
                        "valid": 1,
                        "unlabeled": 1,
                        "invalid": 1,
                    },
                )
                self.assertEqual(payload["directory_generation"], 0)
                self.assertEqual(len(payload["fields"]), 11)
                recipe_name = next(
                    field for field in payload["fields"] if field["name"] == "recipe_name"
                )
                self.assertEqual(recipe_name["label"], "菜谱名称")
                self.assertEqual(recipe_name["values"][0]["value"], "蒸包子")
                self.assertEqual(recipe_name["values"][0]["count"], 1)
                main_food_quality = next(
                    field for field in payload["fields"] if field["name"] == "main_food_quality"
                )
                self.assertEqual(main_food_quality["label"], "主食材重量（g）")
                self.assertEqual(main_food_quality["values"][0]["value"], 75.25)
                self.assertEqual(main_food_quality["values"][0]["count"], 1)
                water_quality = next(
                    field for field in payload["fields"] if field["name"] == "water_quality"
                )
                self.assertEqual(water_quality["label"], "含水质量（g）")
                self.assertEqual(water_quality["values"][0]["value"], 25.5)
                self.assertEqual(water_quality["values"][0]["count"], 1)
                food_name = next(
                    field
                    for field in payload["fields"]
                    if field["name"] == "food_name"
                )
                self.assertEqual(
                    food_name["values"],
                    [
                        {
                            "value": "包子",
                            "label": "包子",
                            "count": 1,
                            "percentage": 100.0,
                            "is_missing": False,
                        }
                    ],
                )

                stale = client.get(
                    "/api/v1/statistics",
                    params={"directory_generation": 1},
                )
                self.assertEqual(stale.status_code, 409, stale.text)
                self.assertEqual(
                    stale.json()["detail"]["code"],
                    "data_directory_changed",
                )

                assert_page_and_hashed_asset(
                    self,
                    client,
                    "/",
                    INDEX_ASSET_PATH,
                    expected_text='id="app"',
                )
                def collected_paths(routes, prefix: str = "") -> set[str]:
                    paths: set[str] = set()
                    for route in routes:
                        path = getattr(route, "path", None)
                        if path is not None:
                            paths.add(prefix + path)
                        original = getattr(route, "original_router", None)
                        context = getattr(route, "include_context", None)
                        if original is not None:
                            extra = ""
                            if context is not None:
                                extra = getattr(context, "prefix", "") or ""
                            paths.update(collected_paths(original.routes, prefix + extra))
                    return paths

                routes = collected_paths(client.app.routes)

            self.assertIn("/api/v1/statistics", routes)
            self.assertIn("/api/v1/image-events", routes)


class DirectorySyncServiceTests(unittest.TestCase):
    def test_switch_invalidates_old_subscriber_and_new_image_is_announced(self) -> None:
        async def scenario(old_dir: Path, new_dir: Path) -> None:
            service = DirectorySyncService(
                debounce_seconds=0.02,
                stability_interval=0.05,
                stable_samples=2,
                observer_reconcile_interval=1.0,
                fallback_poll_interval=0.25,
            )
            await service.start(old_dir, 4)
            old_token, old_queue = service.subscribe(4)
            try:
                await service.switch_directory(new_dir, 5)
                invalidation = await asyncio.wait_for(old_queue.get(), timeout=2)
                self.assertEqual(invalidation.kind, "directory-changed")
                self.assertEqual(invalidation.directory_generation, 4)
                self.assertEqual(
                    invalidation.details["current_directory_generation"],
                    5,
                )

                new_token, new_queue = service.subscribe(5)
                try:
                    image_path = new_dir / "新增 图片.jpg"
                    Image.new("RGB", (8, 8), "red").save(image_path)
                    deadline = asyncio.get_running_loop().time() + 6
                    announced = None
                    while announced is None:
                        remaining = deadline - asyncio.get_running_loop().time()
                        if remaining <= 0:
                            self.fail("实时目录监听未发布新增图片事件。")
                        change = await asyncio.wait_for(
                            new_queue.get(), timeout=remaining
                        )
                        if change.kind == "created":
                            announced = change
                    self.assertEqual(announced.image_id, image_path.name)
                    self.assertEqual(announced.directory_generation, 5)
                finally:
                    service.unsubscribe(new_token)
            finally:
                service.unsubscribe(old_token)
                await service.stop()

        with (
            tempfile.TemporaryDirectory() as old_temporary,
            tempfile.TemporaryDirectory() as new_temporary,
        ):
            asyncio.run(
                scenario(
                    Path(old_temporary).resolve(),
                    Path(new_temporary).resolve(),
                )
            )


@unittest.skipUnless(os.name == "posix", "文件权限语义仅在 POSIX 上验证")
class LinuxSidecarPermissionTests(unittest.TestCase):
    def test_new_file_honours_umask_and_replace_preserves_mode(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary).resolve()
            image = data_dir / "permission.jpg"
            Image.new("RGB", (8, 8), "red").save(image)
            repository = AnnotationRepository.open_existing(data_dir)
            values = AnnotationValues.model_validate(sample_annotations())

            original_umask = os.umask(0o002)
            try:
                _, first_revision = repository.save_annotation(
                    image.name,
                    values,
                    MISSING_REVISION,
                )
            finally:
                os.umask(original_umask)

            sidecar = image.with_suffix(".json")
            self.assertEqual(stat.S_IMODE(sidecar.stat().st_mode), 0o664)

            sidecar.chmod(0o640)
            repository.save_annotation(image.name, values, first_revision)
            self.assertEqual(stat.S_IMODE(sidecar.stat().st_mode), 0o640)


if __name__ == "__main__":
    unittest.main()
