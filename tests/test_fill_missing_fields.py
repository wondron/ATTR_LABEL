"""scripts/fill_missing_fields.py：用 config/labels.json 的默认值补全旧标注缺少的字段。"""

from __future__ import annotations

import dataclasses
import importlib.util
import io
import json
import os
import stat
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock
from zipfile import ZipFile

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from backend.core.label_config import FIELD_NAMES
from backend.schemas.annotations import AnnotationValues

SPEC = importlib.util.spec_from_file_location(
    "fill_missing_fields_under_test", PACKAGE_ROOT / "scripts" / "fill_missing_fields.py"
)
FILL = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = FILL  # dataclass 解析字符串注解时需要模块已注册
SPEC.loader.exec_module(FILL)

# 早期只有这七个字段，没有 recipe_name、recipe_ingredients、main_food_quality、water_quality、device_model、data_type
OLD_ANNOTATIONS = {
    "food_name": "包子", "food_count": 2, "quality": 663.7, "container_type": ["无"],
    "accessory_type": ["烤盘"], "rack_level": ["5"], "food_size": None,
}
NEW_FIELDS = ["recipe_name", "recipe_ingredients", "main_food_quality", "water_quality", "device_model", "data_type"]


class FillMissingFieldsTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name) / "标注数据"
        self.data.mkdir()
        self.backups = Path(temp.name) / "logs"
        patcher = mock.patch.object(FILL, "BACKUP_DIR", self.backups)
        patcher.start()
        self.addCleanup(patcher.stop)

    def labeled(self, relative: str, annotations: object, *, prefix: bytes = b"", **document: object) -> Path:
        image = self.data / relative
        image.parent.mkdir(parents=True, exist_ok=True)
        image.write_bytes(b"not decoded by this script")
        sidecar = image.with_suffix(".json")
        content = {"image": image.name, "annotation_version": "1.3", "updated_at": "2026-01-01T00:00:00.000Z",
                   "annotations": annotations, **document}
        sidecar.write_bytes(prefix + json.dumps(content, ensure_ascii=False).encode("utf-8"))
        return sidecar

    def run_fill(self, *args: str) -> tuple[int, str]:
        output = io.StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            code = FILL.main([str(self.data), *args])
        return code, output.getvalue()

    @staticmethod
    def read(sidecar: Path) -> dict:
        return json.loads(sidecar.read_text(encoding="utf-8"))

    def test_preview_reports_each_field_and_changes_nothing(self) -> None:
        old = self.labeled("a.jpg", OLD_ANNOTATIONS)
        before = old.read_bytes()
        code, output = self.run_fill()
        self.assertEqual(code, 0)
        self.assertIn("需要补全 1 个", output)
        self.assertIn("device_model：1 个，补为 null", output)
        self.assertIn('recipe_name：1 个，补为 "无"', output)
        self.assertNotIn("food_name：", output)
        self.assertNotIn("注意", output)
        self.assertIn("没有改动任何文件", output)
        self.assertEqual(old.read_bytes(), before)
        self.assertFalse(self.backups.exists())

    def test_write_adds_only_missing_fields_and_is_idempotent(self) -> None:
        old = self.labeled("子目录/a.jpg", {"unknown_key": 1, **OLD_ANNOTATIONS}, note="保留")
        explicit_null = self.labeled("b.jpg", {**OLD_ANNOTATIONS, "device_model": "C9277A", "container_type": None})
        before = self.read(old)
        readable_before = AnnotationValues.model_validate(before["annotations"])

        code, output = self.run_fill("--write")
        self.assertEqual(code, 0, output)
        after = self.read(old)
        added = {name: after["annotations"].pop(name) for name in NEW_FIELDS}
        self.assertEqual(added, {
            "recipe_name": "无", "recipe_ingredients": None, "main_food_quality": None, "water_quality": None,
            "device_model": None, "data_type": "无",
        })
        self.assertEqual(after, before)  # 其余内容（含 updated_at、版本、未知字段）不变
        self.assertEqual(list(self.read(old)["annotations"]), [*FIELD_NAMES, "unknown_key"])
        self.assertEqual(AnnotationValues.model_validate(self.read(old)["annotations"]), readable_before)
        kept = self.read(explicit_null)["annotations"]
        self.assertEqual((kept["device_model"], kept["container_type"]), ("C9277A", None))

        written = old.read_bytes()
        self.assertTrue(written.endswith(b"}\n"))
        code, output = self.run_fill("--write")
        self.assertEqual(code, 0)
        self.assertIn("没有需要补全的 JSON", output)
        self.assertEqual(old.read_bytes(), written)
        self.assertEqual([path.name for path in self.data.rglob("*.tmp")], [])

    def test_values_come_from_the_config_and_a_changed_meaning_is_pointed_out(self) -> None:
        old = self.labeled("a.jpg", OLD_ANNOTATIONS)
        config = dataclasses.replace(FILL.LABEL_CONFIG, defaults={**FILL.LABEL_CONFIG.defaults, "device_model": "C9277A"})
        with mock.patch.object(FILL, "LABEL_CONFIG", config):
            _, preview = self.run_fill()
            self.run_fill("--write")
        self.assertIn('device_model：1 个，补为 "C9277A"', preview)
        self.assertIn("注意：标注台现在把缺少的 device_model 当作 null", preview)
        self.assertEqual(self.read(old)["annotations"]["device_model"], "C9277A")

    def test_field_option_limits_what_is_filled(self) -> None:
        sidecar = self.labeled("a.jpg", {"food_name": "包子"})
        self.run_fill("--write", "--field", "device_model", "--field", "recipe_name")
        self.assertEqual(self.read(sidecar)["annotations"], {"food_name": "包子", "recipe_name": "无", "device_model": None})

    def test_files_that_are_not_annotations_are_reported_and_left_alone(self) -> None:
        broken = self.labeled("broken.jpg", OLD_ANNOTATIONS)
        broken.write_bytes(b"{")
        flat = self.labeled("flat.jpg", OLD_ANNOTATIONS)
        flat.write_text(json.dumps(OLD_ANNOTATIONS, ensure_ascii=False), encoding="utf-8")
        other = self.data / "没有图片.json"
        other.write_text(json.dumps({"annotations": {}}), encoding="utf-8")
        before = {path: path.read_bytes() for path in (broken, flat, other)}
        code, output = self.run_fill("--write")
        self.assertEqual(code, 0)
        self.assertIn("无法读取 2 个", output)
        self.assertIn("broken.json", output)
        self.assertIn("flat.json：缺少 annotations 对象", output)
        self.assertIn("另有 1 个 JSON 旁边没有同名图片", output)
        self.assertEqual({path: path.read_bytes() for path in before}, before)

    def test_backup_restores_the_original_bytes_and_bom_is_accepted(self) -> None:
        with_bom = self.labeled("子目录/a.jpg", OLD_ANNOTATIONS, prefix=b"\xef\xbb\xbf")
        self.labeled("b.jpg", {name: None for name in FIELD_NAMES})
        original = with_bom.read_bytes()
        if os.name != "nt":
            with_bom.chmod(0o664)
        self.assertEqual(self.run_fill("--write")[0], 0)
        self.assertIn("device_model", self.read(with_bom)["annotations"])
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(with_bom.stat().st_mode), 0o664)
        (backup,) = self.backups.iterdir()
        with ZipFile(backup) as archive:
            self.assertEqual(archive.namelist(), ["子目录/a.json"])  # 只备份要改的文件
            archive.extractall(self.data)
        self.assertEqual(with_bom.read_bytes(), original)

    def test_an_annotation_saved_meanwhile_is_not_overwritten(self) -> None:
        first = self.labeled("a.jpg", OLD_ANNOTATIONS)
        second = self.labeled("b.jpg", OLD_ANNOTATIONS)
        third = self.labeled("c.jpg", OLD_ANNOTATIONS)
        saved = json.dumps({"annotations": {"food_name": "别人刚保存的"}}, ensure_ascii=False).encode("utf-8")
        back_up = FILL.back_up

        def others_work_during_backup(*args: object) -> Path:
            path = back_up(*args)
            first.write_bytes(saved)
            third.unlink()
            return path

        with mock.patch.object(FILL, "back_up", others_work_during_backup):
            code, output = self.run_fill("--write")
        self.assertEqual(code, 1)
        self.assertIn("已补全 1 个 JSON", output)
        self.assertIn("a.json：运行期间被改动，已跳过", output)
        self.assertIn("c.json", output)
        self.assertEqual(first.read_bytes(), saved)
        self.assertFalse(third.exists())
        self.assertIn("device_model", self.read(second)["annotations"])
        self.assertEqual(list(self.data.rglob("*.tmp")), [])

    def test_odd_files_do_not_stop_the_rest(self) -> None:
        odd_text = self.labeled("a.jpg", OLD_ANNOTATIONS)
        odd_text.write_bytes(rb'{"note": "\ud800", "annotations": {}}')  # 孤立的代理项，无法编码为 UTF-8
        odd_name = self.labeled("x.jpg", OLD_ANNOTATIONS)
        odd_name.with_suffix(".jpg").rename(self.data / "\udcb0\udcfc.jpg")  # 相当于 Linux 上 GBK 编码的文件名
        odd_name = odd_name.rename(self.data / "\udcb0\udcfc.json")
        normal = self.labeled("b.jpg", OLD_ANNOTATIONS)
        before = {path: path.read_bytes() for path in (odd_text, odd_name)}
        code, output = self.run_fill("--write")
        self.assertEqual(code, 1)
        self.assertIn("  - a.json：", output)
        self.assertIn(".json：文件名不是 UTF-8 编码", output)
        self.assertEqual({path: path.read_bytes() for path in before}, before)
        self.assertIn("device_model", self.read(normal)["annotations"])
        self.assertEqual(list(self.data.rglob("*.tmp")), [])

    def test_nothing_changes_when_the_backup_cannot_be_written(self) -> None:
        old = self.labeled("a.jpg", OLD_ANNOTATIONS)
        before = old.read_bytes()
        self.backups.write_bytes(b"")  # 同名文件占用，建不了备份目录
        with self.assertRaises(SystemExit) as raised:
            self.run_fill("--write")
        self.assertEqual(raised.exception.code, 1)
        self.assertEqual(old.read_bytes(), before)

    def test_missing_directory_is_rejected(self) -> None:
        with redirect_stderr(io.StringIO()) as errors, self.assertRaises(SystemExit) as raised:
            FILL.main([str(self.data / "不存在")])
        self.assertEqual(raised.exception.code, 2)
        self.assertIn("所选文件夹不存在", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
