from __future__ import annotations

import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))


class BackendCliConfigTests(unittest.TestCase):
    def setUp(self) -> None:
        self._saved = {
            key: os.environ.get(key)
            for key in (
                "ENV_FILE",
                "LABEL_DATA_DIR",
                "LABEL_HOST",
                "LABEL_PORT",
                "LABEL_ALLOWED_DATA_ROOTS",
            )
        }

    def tearDown(self) -> None:
        for key, value in self._saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def _clear_runtime_env(self) -> None:
        for key in self._saved:
            os.environ.pop(key, None)

    def test_importing_create_app_does_not_require_yaml(self) -> None:
        self._clear_runtime_env()
        os.environ["ENV_FILE"] = str(PACKAGE_ROOT / "definitely-missing-config.yaml")
        from backend import create_app
        from backend.core.constants import DEFAULT_DATA_DIR, PROJECT_ROOT, STATIC_DIR

        self.assertEqual(PROJECT_ROOT, PACKAGE_ROOT)
        self.assertEqual(DEFAULT_DATA_DIR, PACKAGE_ROOT / "10-temp_label")
        self.assertEqual(STATIC_DIR, PACKAGE_ROOT / "backend" / "static")
        self.assertTrue(callable(create_app))

    def test_load_runtime_config_reads_env_file_and_prefers_nonempty_process_env(self) -> None:
        from backend.core.runtime_config import load_runtime_config

        with tempfile.TemporaryDirectory(prefix="label-cli-config-") as temporary:
            root = Path(temporary)
            config_file = root / "custom.yaml"
            config_file.write_text(
                "LABEL_HOST: 10.0.0.1\n"
                "LABEL_PORT: 9001\n"
                "LABEL_ALLOWED_DATA_ROOTS: /allowed\n",
                encoding="utf-8",
                newline="\n",
            )
            self._clear_runtime_env()
            os.environ["ENV_FILE"] = str(config_file)
            os.environ["LABEL_HOST"] = "127.0.0.1"
            loaded = load_runtime_config()
            self.assertEqual(loaded, config_file)
            self.assertEqual(os.environ["LABEL_HOST"], "127.0.0.1")
            self.assertEqual(os.environ["LABEL_PORT"], "9001")
            self.assertEqual(os.environ["LABEL_ALLOWED_DATA_ROOTS"], "/allowed")

    def test_load_runtime_config_ignores_dotenv_and_uses_config_yaml(self) -> None:
        from backend.core import runtime_config

        with tempfile.TemporaryDirectory(prefix="label-cli-default-") as temporary:
            root = Path(temporary)
            (root / ".env").write_text("LABEL_PORT=8888\n", encoding="utf-8", newline="\n")
            (root / "config").mkdir()
            config_yaml = root / "config" / "config.yaml"
            config_yaml.write_text("LABEL_PORT: 9002\n", encoding="utf-8", newline="\n")
            self._clear_runtime_env()
            original_root = runtime_config.PROJECT_ROOT
            runtime_config.PROJECT_ROOT = root
            try:
                loaded = runtime_config.load_runtime_config()
            finally:
                runtime_config.PROJECT_ROOT = original_root
            self.assertEqual(loaded, config_yaml)
            self.assertEqual(os.environ["LABEL_PORT"], "9002")

    def test_missing_env_file_exits_with_chinese_path(self) -> None:
        from backend.core.runtime_config import load_runtime_config

        missing = PACKAGE_ROOT / "missing-runtime-config.yaml"
        self._clear_runtime_env()
        os.environ["ENV_FILE"] = str(missing)
        stderr = io.StringIO()
        with self.assertRaises(SystemExit) as raised, redirect_stderr(stderr):
            load_runtime_config()
        self.assertEqual(raised.exception.code, 2)
        message = stderr.getvalue()
        self.assertIn("指定的配置文件不存在或不可读", message)
        self.assertIn(str(missing), message)

    def test_missing_data_dir_without_cli_override_exits_with_chinese_path(self) -> None:
        from backend.__main__ import DEFAULT_HOST, DEFAULT_PORT, _resolve_data_dir

        self.assertEqual(DEFAULT_HOST, "127.0.0.1")
        self.assertEqual(DEFAULT_PORT, 8577)
        missing = PACKAGE_ROOT / "definitely-missing-data-dir"
        self._clear_runtime_env()
        os.environ["LABEL_DATA_DIR"] = str(missing)
        stderr = io.StringIO()
        with self.assertRaises(SystemExit) as raised, redirect_stderr(stderr):
            _resolve_data_dir(None)
        self.assertEqual(raised.exception.code, 2)
        message = stderr.getvalue()
        self.assertIn("数据目录不存在", message)
        self.assertIn(str(missing), message)


if __name__ == "__main__":
    unittest.main()
