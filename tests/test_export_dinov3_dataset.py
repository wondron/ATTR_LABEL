"""scripts/export_dinov3_dataset.py：标注台数据转换为 dinov3_machine 训练数据。"""

from __future__ import annotations

import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from PIL import Image

SPEC = importlib.util.spec_from_file_location(
    "export_dinov3_dataset_under_test", PACKAGE_ROOT / "scripts" / "export_dinov3_dataset.py"
)
EXPORT = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = EXPORT  # dataclass 解析字符串注解时需要模块已注册
SPEC.loader.exec_module(EXPORT)


class ExportDinov3DatasetTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.src = Path(temp.name) / "label-data"
        self.dst = Path(temp.name) / "train-data"
        self.src.mkdir()
        self.color = 0

    # ---------- 构造标注台数据 ----------
    def image(self, relative: str, *, fmt: str = "JPEG", content: bytes | None = None) -> Path:
        path = self.src / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        if content is not None:
            path.write_bytes(content)
            return path
        self.color += 1  # 每张图内容不同，避免被当成重复图片绑定划分
        Image.new("RGB", (24, 16), (self.color % 256, self.color * 7 % 256, self.color * 13 % 256)).save(path, format=fmt)
        return path

    def labeled(self, relative: str, **fields: object) -> Path:
        path = self.image(relative)
        self.write_json(path, **fields)
        return path

    @staticmethod
    def write_json(image: Path, **fields: object) -> None:
        annotations = {
            "food_name": "板栗", "device_model": "C9277A", "container_type": ["无"],
            "accessory_type": ["烤盘"], "rack_level": ["1"], **fields,
        }
        document = {
            "image": image.name, "image_name": image.name, "image_root": image.parent.as_posix(),
            "annotation_version": "1.7", "updated_at": "2026-12-01T00:00:00.000Z", "annotations": annotations,
        }
        image.with_suffix(".json").write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")

    # ---------- 运行与读取结果 ----------
    def run_export(self, *args: str, date: str = "20261201") -> tuple[int, str]:
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = EXPORT.main(["--src", str(self.src), "--dst", str(self.dst), "--date", date, *args])
        return code, stdout.getvalue() + stderr.getvalue()

    def outputs(self, date: str = "20261201") -> dict[str, tuple[str, dict]]:
        result = {}
        for split in ("train", "val", "test"):
            for path in sorted((self.dst / date / split).glob("*.json")):
                document = json.loads(path.read_text(encoding="utf-8"))
                self.assertTrue((path.parent / document["image"]).is_file())
                result[document["source"]["image"]] = (split, document)
        return result

    def report(self, date: str = "20261201") -> dict:
        return json.loads((self.dst / date / "conversion_report.json").read_text(encoding="utf-8"))

    def skipped_codes(self, date: str = "20261201") -> dict[str, str]:
        return {item["image"]: item["code"] for item in self.report(date)["skipped"]}

    # ---------- 测试 ----------
    def test_fields_follow_dinov3_training_semantics(self) -> None:
        self.labeled("a/occluded.jpg", accessory_type=["遮挡"], container_type=["铝箔纸"], rack_level=["2"])
        self.labeled("a/two_layers.jpg", device_model="C87-i7Pro", food_name="鸡翅", accessory_type=["烤架"],
                     container_type=["铝箔纸"], rack_level=["1", "3"])
        self.labeled("b/floor.jpg", device_model="CQ09-i9", food_name="无", accessory_type=["烤盘"],
                     container_type=["陶瓷容器"], rack_level=["0"])
        self.labeled("b/empty.jpg", device_model="CT7A-C2U", food_name="无", accessory_type=["无"],
                     container_type=["无"], rack_level=["无"])
        self.labeled("b/food_occluded.jpg", food_name="遮挡", accessory_type=["烤架"], rack_level=["2"])
        # 旧版写法由标注台的解析器规范化：层位“底板层”、容器别名“铝箔”
        self.labeled("b/legacy.jpg", rack_level="底板层", container_type="铝箔")

        code, _ = self.run_export("--val-ratio", "0", "--test-ratio", "0")
        self.assertEqual(code, 0)
        out = self.outputs()
        self.assertEqual({split for split, _ in out.values()}, {"train"})

        _, doc = out["a/occluded.jpg"]
        self.assertNotIn("annotations", doc)  # dinov3_machine 有 annotations 时会改读它
        self.assertEqual(
            {key: doc[key] for key in ("is_oven", "device_model", "food_exist", "container_type", "accessory_type", "rack_level")},
            {"is_oven": True, "device_model": "C9277A", "food_exist": True, "container_type": ["铝箔纸"],
             "accessory_type": ["遮挡"], "rack_level": 2},
        )
        _, doc = out["a/two_layers.jpg"]
        self.assertEqual((doc["rack_level"], doc["source"]["rack_levels"]), (3, ["1", "3"]))  # 只识别最上层
        _, doc = out["b/floor.jpg"]
        self.assertEqual((doc["rack_level"], doc["food_exist"]), (0, False))
        _, doc = out["b/empty.jpg"]
        self.assertEqual((doc["container_type"], doc["accessory_type"], doc["rack_level"]), ([], [], None))
        _, doc = out["b/food_occluded.jpg"]
        self.assertNotIn("food_exist", doc)
        self.assertEqual(doc["food_name"], "遮挡")  # dinov3_machine 按未标注处理
        _, doc = out["b/legacy.jpg"]
        self.assertEqual((doc["rack_level"], doc["container_type"]), (0, ["铝箔纸"]))

        summary = json.loads((self.dst / "20261201" / "split_summary.json").read_text(encoding="utf-8"))
        self.assertEqual(summary["train"]["total"], 6)
        self.assertEqual(summary["train"]["multi_rack_top_level"], 1)
        self.assertEqual(summary["train"]["accessory_occluded"], 1)

    def test_unknown_and_none_device_values_map_directly(self) -> None:
        self.labeled("x/other_brand.jpg", device_model="未知", rack_level=["2"])
        self.labeled("x/table.jpg", device_model="无", accessory_type=["无"], rack_level=["无"])
        self.labeled("x/legacy_alias.jpg", device_model="未知型号")
        self.labeled("随机/explicit.jpg", device_model="未知")  # 标注的取值优先于目录规则

        code, _ = self.run_export("--non-oven-dir", "随机")
        self.assertEqual(code, 0)
        out = self.outputs()
        _, doc = out["x/other_brand.jpg"]
        self.assertEqual((doc["is_oven"], doc["device_model"], doc["rack_level"]), (True, "未知", None))
        self.assertIn("x/other_brand.jpg", [item["image"] for item in self.report()["warnings"]])  # 层位被忽略
        _, doc = out["x/table.jpg"]
        self.assertEqual((doc["is_oven"], doc["device_model"], doc["accessory_type"]), (False, None, []))
        self.assertEqual(out["x/legacy_alias.jpg"][1]["device_model"], "未知")
        self.assertEqual((out["随机/explicit.jpg"][1]["is_oven"], out["随机/explicit.jpg"][1]["device_model"]), (True, "未知"))
        summary = json.loads((self.dst / "20261201" / "split_summary.json").read_text(encoding="utf-8"))
        total = {key: sum(summary[split][key] for split in ("train", "val", "test")) for key in ("non_oven", "external_unknown")}
        self.assertEqual(total, {"non_oven": 1, "external_unknown": 3})

    def test_unspecified_devices_need_explicit_directories(self) -> None:
        self.labeled("随机/non_oven.jpg", device_model=None, rack_level=["2"])
        self.labeled("随机/company.jpg", device_model="C87-i7Pro")  # 目录规则只用于型号为空的图片
        self.labeled("外部/external.jpg", device_model=None, rack_level=["无"])
        self.labeled("待核实/unknown.jpg", device_model=None)
        self.labeled("c/c1.jpg")

        code, output = self.run_export(date="20261201")
        self.assertEqual(code, 0)
        self.assertIn("--non-oven-dir", output)
        codes = self.skipped_codes("20261201")
        self.assertEqual(
            {image: codes[image] for image in ("随机/non_oven.jpg", "外部/external.jpg", "待核实/unknown.jpg")},
            dict.fromkeys(("随机/non_oven.jpg", "外部/external.jpg", "待核实/unknown.jpg"), "device_unspecified"),
        )

        code, _ = self.run_export("--non-oven-dir", "随机", "--external-dir", "外部", date="20261202")
        self.assertEqual(code, 0)
        out = self.outputs("20261202")
        _, doc = out["随机/non_oven.jpg"]
        self.assertEqual((doc["is_oven"], doc["device_model"], doc["rack_level"]), (False, None, None))
        self.assertIn("随机/non_oven.jpg", [item["image"] for item in self.report("20261202")["warnings"]])
        _, doc = out["外部/external.jpg"]
        self.assertEqual((doc["is_oven"], doc["device_model"], doc["rack_level"]), (True, "未知", None))
        _, doc = out["随机/company.jpg"]
        self.assertEqual((doc["is_oven"], doc["device_model"]), (True, "C87-i7Pro"))
        self.assertEqual(self.skipped_codes("20261202"), {"待核实/unknown.jpg": "device_unspecified"})

        code, _ = self.run_export("--non-oven-dir", "随机", "--unspecified", "non_oven", date="20261203")
        self.assertEqual(code, 0)
        out = self.outputs("20261203")
        self.assertFalse(out["待核实/unknown.jpg"][1]["is_oven"])
        self.assertFalse(out["外部/external.jpg"][1]["is_oven"])

        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as raised:
            EXPORT.main(["--src", str(self.src), "--dst", str(self.dst), "--non-oven-dir", "随机", "--external-dir", "随机"])
        self.assertEqual(raised.exception.code, 2)

    def test_rack_levels_must_match_the_device(self) -> None:
        self.labeled("c9277a_ok.jpg", device_model="C9277A", rack_level=["2"])
        self.labeled("ct7a_floor.jpg", device_model="CT7A-C2U", rack_level=["0", "2"])
        self.labeled("ct7a_high.jpg", device_model="CT7A-C2U", rack_level=["3"])
        self.labeled("cq09_high.jpg", device_model="CQ09-i9", rack_level=["4"])
        self.labeled("c9277a_top.jpg", device_model="C9277A", rack_level=["5"])

        self.run_export(date="20261201")
        self.assertEqual(self.skipped_codes("20261201"), {"ct7a_high.jpg": "rack_mismatch", "cq09_high.jpg": "rack_mismatch"})
        out = self.outputs("20261201")
        self.assertEqual(out["c9277a_top.jpg"][1]["rack_level"], 5)
        self.assertEqual(out["ct7a_floor.jpg"][1]["rack_level"], 2)

        self.run_export("--rack-mismatch", "unlabel", date="20261202")
        out = self.outputs("20261202")
        self.assertIsNone(out["ct7a_high.jpg"][1]["rack_level"])
        self.assertEqual(len(self.report("20261202")["warnings"]), 2)

        # labels.json 中的型号都能放底板；不能放底板的情况用 --device-profile 检查
        profile = self.dst.parent / "device_profile.json"
        profile.write_text(json.dumps({
            "_说明": "没有 CQ09-i9",
            "C9277A": {"rack_count": 3, "floor_usable": True},
            "CT7A-C2U": {"rack_count": 3, "floor_usable": False},
        }), encoding="utf-8")
        self.run_export("--device-profile", str(profile), date="20261203")
        self.assertEqual(
            self.skipped_codes("20261203"),
            {"ct7a_floor.jpg": "rack_mismatch", "cq09_high.jpg": "unknown_device", "c9277a_top.jpg": "rack_mismatch"},
        )

    def test_rack_is_the_accessory_level_and_inconsistencies_are_only_warned(self) -> None:
        cases = {
            # 图片: (附件, 层位, 导出的层位, 警告)
            "r/no_accessory.jpg": (["无"], ["无"], None, None),  # 没有附件，碗直接放在底板上
            "r/no_accessory_zero.jpg": (["无"], ["0"], 0, "rack_without_accessory"),
            "r/tray_on_floor.jpg": (["烤盘"], ["0"], 0, None),  # 附件平放在底板上
            "r/tray_no_rack.jpg": (["烤盘"], ["无"], None, "rack_missing"),
            "r/foil_clear.jpg": (["遮挡"], ["2"], 2, None),  # 附件被锡纸盖住，看得出在第 2 层
            "r/foil_unclear.jpg": (["遮挡"], ["无"], None, None),  # 被盖住，也看不出层位
            "r/lower_covered.jpg": (["烤架", "遮挡"], ["1", "3"], 3, None),  # 上层烤架看得清，下层附件认不出类型
            # 转轴烤叉、旋转烤串只看是否出现，判定层位时不算附件
            "r/fork_only.jpg": (["转轴烤叉"], ["无"], None, None),
            "r/fork_and_skewer.jpg": (["转轴烤叉", "旋转烤串"], ["无"], None, None),
            "r/skewer_with_rack.jpg": (["旋转烤串"], ["2"], 2, "rack_without_accessory"),
            "r/fork_and_tray.jpg": (["转轴烤叉", "烤盘"], ["1"], 1, None),  # 层位按其他附件判定
            "r/fork_and_tray_no_rack.jpg": (["转轴烤叉", "烤盘"], ["无"], None, "rack_missing"),
            "r/skewer_and_covered.jpg": (["旋转烤串", "遮挡"], ["无"], None, None),
        }
        for relative, (accessory, rack, _, _) in cases.items():
            self.labeled(relative, container_type=["陶瓷容器"], accessory_type=accessory, rack_level=rack)
        self.labeled("r/table.jpg", device_model="无", accessory_type=["无"], rack_level=["无"])

        code, output = self.run_export("--val-ratio", "0", "--test-ratio", "0")
        self.assertEqual(code, 0)
        out, report = self.outputs(), self.report()
        warned = {item["image"]: item["code"] for item in report["warnings"]}
        for relative, (_, _, exported, warning) in cases.items():
            with self.subTest(image=relative):
                self.assertEqual(out[relative][1]["rack_level"], exported)  # 只警告，照常导出
                self.assertEqual(warned.get(relative), warning)
        self.assertEqual(out["r/lower_covered.jpg"][1]["accessory_type"], ["烤架", "遮挡"])  # 两项都导出
        self.assertEqual(set(out["r/fork_and_tray.jpg"][1]["accessory_type"]), {"转轴烤叉", "烤盘"})  # 转轴类照常导出
        self.assertNotIn("r/table.jpg", warned)
        self.assertEqual(report["warnings_by_reason"], {"rack_without_accessory": 2, "rack_missing": 2})
        self.assertIn("警告 · 附件为“无”或只有转轴烤叉、旋转烤串，却选了层位", output)

    def test_unusable_files_are_reported_and_source_is_untouched(self) -> None:
        self.image("u/no_json.jpg")
        bad = self.image("u/bad_json.jpg")
        bad.with_suffix(".json").write_text("{bad", encoding="utf-8")
        self.labeled("u/bad_device.jpg", device_model="X100")  # 不在型号选项中，标注台校验不通过
        self.labeled("u/same.jpg")
        self.image("u/same.png", fmt="PNG")
        truncated = io.BytesIO()
        Image.new("RGB", (64, 64), "#884422").save(truncated, format="JPEG")
        self.write_json(self.image("u/truncated.jpg", content=truncated.getvalue()[:-40]))
        self.write_json(self.image("u/animation.gif", fmt="GIF"))
        self.labeled("u/good.jpg")
        before = {path: path.read_bytes() for path in self.src.rglob("*") if path.is_file()}

        code, _ = self.run_export()
        self.assertEqual(code, 0)
        self.assertEqual({path: path.read_bytes() for path in self.src.rglob("*") if path.is_file()}, before)
        self.assertEqual(
            self.skipped_codes(),
            {
                "u/no_json.jpg": "unlabeled",
                "u/bad_json.jpg": "invalid_annotation",
                "u/bad_device.jpg": "invalid_annotation",
                "u/same.jpg": "ambiguous_sidecar",
                "u/same.png": "ambiguous_sidecar",
                "u/truncated.jpg": "corrupt_image",
                "u/animation.gif": "unsupported_format",
            },
        )
        messages = {item["image"]: item["message"] for item in self.report()["skipped"]}
        self.assertIn("device_model", messages["u/bad_device.jpg"])
        self.assertEqual(list(self.outputs()), ["u/good.jpg"])

    def test_each_skip_and_warning_is_logged_and_progress_goes_to_stderr(self) -> None:
        self.labeled("log/good.jpg")
        self.labeled("log/no_device.jpg", device_model=None)
        self.image("log/no_json.jpg")
        self.labeled("log/tray_no_rack.jpg", rack_level=["无"])
        checking = ["扫描目录", "检查标注和图片", "查找重复图片"]
        copying = ["复制 train", "复制 val", "复制 test"]
        for options, stages in ((["--dry-run"], checking), ([], checking + copying)):
            with self.subTest(options=options):
                stdout, stderr = io.StringIO(), io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr):
                    code = EXPORT.main(["--src", str(self.src), "--dst", str(self.dst), "--date", "20261201", *options])
                self.assertEqual(code, 0)
                self.assertEqual(
                    [line for line in stdout.getvalue().splitlines() if line.startswith("[")],
                    [
                        "[跳过] log/no_device.jpg：设备型号未指定（待核实）：请在标注台选择具体型号、“未知”或“无”",
                        "[跳过] log/no_json.jpg：未标注（没有同名 JSON）",
                        "[警告] log/tray_no_rack.jpg：附件看得见但层位为“无”，层位不参与训练：附件 烤盘",
                    ],
                )
                for stage in stages:
                    self.assertIn(f"{stage}: ", stderr.getvalue())
                    self.assertNotIn(f"{stage}: ", stdout.getvalue())  # 重定向标准输出得到的日志里没有进度条

    def test_split_is_seeded_stratified_and_keeps_identical_images_together(self) -> None:
        for index in range(20):
            self.labeled(f"g5a/{index:02d}.jpg", device_model="C9277A")
            self.labeled(f"g5b/{index:02d}.jpg", device_model="C87-i7Pro")
        duplicate = self.labeled("dup1/same_name.jpg")
        copy = self.src / "dup2" / "same_name.jpg"
        copy.parent.mkdir()
        copy.write_bytes(duplicate.read_bytes())
        self.write_json(copy)

        self.assertEqual(self.run_export("--seed", "7", date="20261201")[0], 0)
        self.assertEqual(self.run_export("--seed", "7", date="20261202")[0], 0)
        first, second = self.outputs("20261201"), self.outputs("20261202")
        self.assertEqual(
            {image: split for image, (split, _) in first.items()},
            {image: split for image, (split, _) in second.items()},
        )
        self.assertEqual(first["dup1/same_name.jpg"][0], first["dup2/same_name.jpg"][0])
        self.assertNotEqual(first["dup1/same_name.jpg"][1]["image"], first["dup2/same_name.jpg"][1]["image"])
        summary = json.loads((self.dst / "20261201" / "split_summary.json").read_text(encoding="utf-8"))
        self.assertEqual([summary[split]["device_model"].get("C87-i7Pro") for split in ("train", "val", "test")], [16, 2, 2])

    def test_outputs_are_never_overwritten_and_paths_are_checked(self) -> None:
        self.labeled("a.jpg")
        self.assertEqual(self.run_export("--dry-run")[0], 0)
        self.assertFalse(self.dst.exists())

        self.assertEqual(self.run_export()[0], 0)
        first = self.dst / "20261201"
        marker = first / "keep.txt"
        marker.write_text("previous", encoding="utf-8")
        self.assertEqual(self.run_export()[0], 0)
        self.assertEqual(marker.read_text(encoding="utf-8"), "previous")
        self.assertEqual(len([path for path in self.dst.iterdir() if path.name.startswith("20261201")]), 2)

        for argv in (
            ["--dst", str(self.src / "inside")],
            ["--dst", str(self.dst), "--val-ratio", "0.6", "--test-ratio", "0.4"],
            ["--dst", str(self.dst), "--date", "2026-12-01"],
        ):
            with self.subTest(argv=argv), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as raised:
                EXPORT.main(["--src", str(self.src), *argv])
            self.assertEqual(raised.exception.code, 2)

        empty = self.dst.parent / "empty-src"
        empty.mkdir()
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(EXPORT.main(["--src", str(empty), "--dst", str(self.dst / "x")]), 1)


if __name__ == "__main__":
    unittest.main()
