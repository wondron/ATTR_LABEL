"""config/labels.json：型号、容器、附件类别和默认值的外部配置。"""

from __future__ import annotations

import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from backend.core import constants
from backend.core.label_config import DEFAULT_LABEL_CONFIG_PATH, LabelConfigError, load_label_config


class LabelConfigTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "labels.json"
        self.base = json.loads(DEFAULT_LABEL_CONFIG_PATH.read_text(encoding="utf-8"))

    def load(self, raw: object, *, encoding: str = "utf-8"):
        self.path.write_text(json.dumps(raw, ensure_ascii=False), encoding=encoding)
        return load_label_config(self.path)

    def test_default_config_keeps_previous_constants(self) -> None:
        self.assertEqual(constants.DEVICE_MODELS, ("C9277A", "CQ09-i9", "C87-i7Pro", "CT7A-C2U"))
        self.assertEqual(constants.DEVICE_CHOICES, ("C9277A", "CQ09-i9", "C87-i7Pro", "CT7A-C2U", "未知", "无"))
        self.assertEqual(
            constants.CONTAINER_TYPES,
            ("无", "玻璃容器", "塑料容器", "陶瓷容器", "泡沫容器", "金属容器", "木质/竹制容器", "纸质容器", "珐琅锅", "保鲜膜", "铝箔纸"),
        )
        self.assertEqual(
            constants.ACCESSORY_TYPES,
            ("无", "玻璃蒸烤盘", "脆烤盘", "微波专用烤架", "烤架", "炸烤网架", "烤盘", "有孔蒸盘", "无孔蒸盘",
             "小炸篮", "转轴烤叉", "旋转烤串", "炸烤盘", "遮挡"),
        )
        self.assertEqual(constants.RACK_LEVELS, ("无", "0", "1", "2", "3", "4", "5"))
        self.assertEqual(
            constants.DEVICE_RACK_RULES,
            {"C9277A": (5, True), "CQ09-i9": (3, True), "C87-i7Pro": (5, True), "CT7A-C2U": (2, True)},
        )
        defaults = {field["name"]: field["default"] for field in constants.FIELD_DEFINITIONS}
        self.assertEqual(defaults, {
            "food_name": "无", "recipe_name": "无", "recipe_ingredients": None, "food_count": None, "quality": None,
            "main_food_quality": None, "water_quality": None, "device_model": None,
            "container_type": ["无"], "accessory_type": ["无"], "rack_level": ["无"], "food_size": None,
            "data_type": "无",
        })
        options = {field["name"]: field.get("options") for field in constants.FIELD_DEFINITIONS}
        self.assertEqual(options["device_model"], list(constants.DEVICE_CHOICES))
        self.assertEqual(options["rack_level"], list(constants.RACK_LEVELS))
        self.assertEqual(constants.DATA_TYPES, ("无", "计划外"))
        self.assertEqual(options["data_type"], ["无", "计划外"])

    def test_new_models_classes_and_defaults_come_from_the_file(self) -> None:
        raw = copy.deepcopy(self.base)
        raw["device_models"].append({"name": "C99X", "rack_count": 7, "floor_usable": False})
        raw["container_types"].append("硅胶容器")
        raw["accessory_types"].append("蒸笼")
        raw["defaults"] = {"device_model": "C99X", "container_type": ["硅胶容器"], "accessory_type": ["烤架", "遮挡"],
                           "rack_level": ["7"], "quality": 250}
        config = self.load(raw)
        self.assertEqual(config.device_choices[-3:], ("C99X", "未知", "无"))
        self.assertEqual(config.rack_rules["C99X"], (7, False))
        self.assertEqual(config.rack_levels, ("无", "0", "1", "2", "3", "4", "5", "6", "7"))  # 按最大层数扩展
        self.assertEqual(config.container_options[0], "无")
        self.assertEqual(config.container_options[-1], "硅胶容器")
        self.assertEqual(config.accessory_options[-2:], ("蒸笼", "遮挡"))  # “遮挡”始终在末尾
        self.assertEqual(config.defaults["device_model"], "C99X")
        self.assertEqual(config.defaults["container_type"], ["硅胶容器"])
        self.assertEqual(config.defaults["accessory_type"], ["烤架", "遮挡"])  # “遮挡”可以和其他附件同时选
        self.assertEqual(config.defaults["quality"], 250.0)
        self.assertEqual(config.defaults["food_name"], "无")  # 没写的字段用内置默认值

    def test_data_types_are_optional_and_their_defaults_are_checked(self) -> None:
        raw = copy.deepcopy(self.base)
        raw["data_types"].append("补拍")
        raw["defaults"].update(data_type="补拍", recipe_ingredients="  苹果　香蕉 ")
        config = self.load(raw)
        self.assertEqual(config.data_type_options, ("无", "计划外", "补拍"))
        self.assertEqual(config.defaults["data_type"], "补拍")
        self.assertEqual(config.defaults["recipe_ingredients"], "苹果 香蕉")  # 空白统一为一个半角空格

        raw = copy.deepcopy(self.base)
        del raw["data_types"]
        raw["defaults"].pop("data_type", None)
        config = self.load(raw)  # 旧配置没有 data_types 时只有内置的“无”
        self.assertEqual(config.data_type_options, ("无",))
        self.assertEqual(config.defaults["data_type"], "无")
        self.assertIsNone(config.defaults["recipe_ingredients"])

    def test_invalid_files_are_rejected_with_a_clear_reason(self) -> None:
        def mutated(edit):
            raw = copy.deepcopy(self.base)
            edit(raw)
            return raw

        cases = {
            "未知的配置项": mutated(lambda r: r.update(device_model=[])),
            "内置的取值“无”": mutated(lambda r: r["container_types"].insert(0, "无")),
            "内置的取值“遮挡”": mutated(lambda r: r["accessory_types"].append("遮挡")),
            "内置的取值“未知”": mutated(lambda r: r["device_models"].append({"name": "未知", "rack_count": 2})),
            "重复的名称“烤盘”": mutated(lambda r: r["accessory_types"].append("烤盘")),
            "rack_count 必须是": mutated(lambda r: r["device_models"][0].update(rack_count=0)),
            "floor_usable 必须是": mutated(lambda r: r["device_models"][0].update(floor_usable="yes")),
            "有未知字段": mutated(lambda r: r["device_models"][0].update(cavity_group="G5A")),
            "container_types 必须是非空": mutated(lambda r: r.update(container_types=[])),
            "defaults 中有未知字段": mutated(lambda r: r["defaults"].update(is_oven=True)),
            "defaults.device_model 必须是": mutated(lambda r: r["defaults"].update(device_model="X100")),
            "不在可选项里的值": mutated(lambda r: r["defaults"].update(rack_level=["9"])),
            "不能与其他值同时选择": mutated(lambda r: r["defaults"].update(accessory_type=["无", "遮挡"])),
            "defaults.food_count": mutated(lambda r: r["defaults"].update(food_count=-1)),
            "defaults.quality": mutated(lambda r: r["defaults"].update(quality="重")),
            "data_types 不能使用工具内置的取值“无”": mutated(lambda r: r["data_types"].append("无")),
            "data_types 中有重复": mutated(lambda r: r["data_types"].append("计划外")),
            "data_types 必须是名称列表": mutated(lambda r: r.update(data_types="计划外")),
            "defaults.data_type 必须是": mutated(lambda r: r["defaults"].update(data_type="补拍")),
            "defaults.recipe_ingredients": mutated(lambda r: r["defaults"].update(recipe_ingredients="苹果,香蕉")),
        }
        for message, raw in cases.items():
            with self.subTest(message=message), self.assertRaisesRegex(LabelConfigError, message):
                self.load(raw)

    def test_missing_or_broken_file_and_bom(self) -> None:
        with self.assertRaisesRegex(LabelConfigError, "找不到标注选项配置"):
            load_label_config(self.path.parent / "missing.json")
        self.path.write_text("{bad", encoding="utf-8")
        with self.assertRaisesRegex(LabelConfigError, "不是有效的 UTF-8 JSON"):
            load_label_config(self.path)
        self.assertEqual(self.load(self.base, encoding="utf-8-sig").device_names, constants.DEVICE_MODELS)


if __name__ == "__main__":
    unittest.main()
