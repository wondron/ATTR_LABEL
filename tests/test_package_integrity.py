from __future__ import annotations

import sys
import unittest
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from annotation_app.config import DEFAULT_DATA_DIR


class LinuxPackageIntegrityTests(unittest.TestCase):
    def test_runtime_files_and_dependencies_are_complete(self) -> None:
        required_files = (
            ".env.example",
            "frontend/scripts/dev.mjs",
            "run_annotation_ui.py",
            "verify_package.py",
            "annotation_app/main.py",
            "annotation_app/statistics.py",
            "annotation_app/watcher.py",
            "frontend/package.json",
            "frontend/package-lock.json",
            "frontend/index.html",
            "frontend/shooting-plan.html",
            "build_frontend.sh",
            "scripts/check_frontend_build.sh",
        )
        missing = [name for name in required_files if not (PACKAGE_ROOT / name).is_file()]
        self.assertEqual(missing, [])
        self.assertFalse((PACKAGE_ROOT / "start.sh").exists())
        self.assertFalse((PACKAGE_ROOT / "restart.sh").exists())
        gitignore = (PACKAGE_ROOT / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("annotation_app/static/", gitignore)

        requirements = (PACKAGE_ROOT / "requirements.txt").read_text(
            encoding="utf-8"
        )
        self.assertIn("watchdog>=", requirements)
        self.assertNotIn("requests", requirements)

    def test_remaining_shell_scripts_and_startup_files_are_consistent(self) -> None:
        for name in (
            "build_frontend.sh",
            "scripts/check_frontend_build.sh",
        ):
            raw = (PACKAGE_ROOT / name).read_bytes()
            self.assertTrue(raw.startswith(b"#!/usr/bin/env bash\n"), name)
            self.assertNotIn(b"\r\n", raw, name)

        env_example_raw = (PACKAGE_ROOT / ".env.example").read_bytes()
        self.assertNotIn(b"\r\n", env_example_raw)

        dev_script_raw = (PACKAGE_ROOT / "frontend" / "scripts" / "dev.mjs").read_bytes()
        self.assertNotIn(b"\r\n", dev_script_raw)
        dev_script = dev_script_raw.decode("utf-8")
        self.assertNotIn("nohup", dev_script)
        self.assertNotIn("annotation.pid", dev_script)
        self.assertNotIn("annotation.log", dev_script)
        self.assertIn("process.env.LABEL_HOST || '127.0.0.1'", dev_script)
        self.assertIn("process.env.LABEL_PORT || '8577'", dev_script)

        env_example = (PACKAGE_ROOT / ".env.example").read_text(encoding="utf-8")
        launcher = (PACKAGE_ROOT / "run_annotation_ui.py").read_text(
            encoding="utf-8"
        )
        package_json = (PACKAGE_ROOT / "frontend" / "package.json").read_text(
            encoding="utf-8"
        )

        self.assertIn('"dev": "node ./scripts/dev.mjs"', package_json)
        for variable in (
            "CONDA_BASE_DIR",
            "CONDA_ENV_NAME",
            "LABEL_DATA_DIR",
            "LABEL_ALLOWED_DATA_ROOTS",
            "LABEL_HOST",
            "LABEL_PORT",
        ):
            self.assertRegex(env_example, rf"(?m)^{variable}=")
        self.assertRegex(env_example, r"(?m)^LABEL_HOST=127\.0\.0\.1$")
        self.assertRegex(env_example, r"(?m)^LABEL_PORT=8577$")
        self.assertIn('DEFAULT_HOST = "0.0.0.0"', launcher)
        self.assertIn("DEFAULT_PORT = 8577", launcher)
        self.assertIn("wait_for_initial_scan=False", launcher)

        self.assertEqual(DEFAULT_DATA_DIR, PACKAGE_ROOT / "10-temp_label")

    def test_readme_documents_dev_server_and_remote_access(self) -> None:
        readme = (PACKAGE_ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("cd frontend && npm run dev", readme)
        self.assertIn("http://127.0.0.1:5173/", readme)
        self.assertIn("127.0.0.1:8577", readme)
        self.assertIn("不要再运行已删除的 `start.sh` 或 `restart.sh`。", readme)
        self.assertIn(
            "已删除 `start.sh`、`restart.sh` 以及 `annotation.pid` / `annotation.log` 的 nohup 托管流程",
            readme,
        )
        self.assertIn(".env.example", readme)
        self.assertIn(".env", readme)
        self.assertIn("LABEL_HOST=127.0.0.1", readme)
        self.assertIn("LABEL_PORT=8577", readme)
        self.assertIn("LABEL_ALLOWED_DATA_ROOTS", readme)
        self.assertIn("不能向整个公网开放", readme)
        self.assertNotIn("chmod +x start.sh restart.sh", readme)
        self.assertNotIn("./restart.sh", readme)
        self.assertNotIn("http://<服务器IP>:<LABEL_PORT>/", readme)
        self.assertNotIn("tee /etc/systemd/system", readme)
        self.assertNotIn("/etc/default/multi-attribute-label", readme)
        self.assertNotIn("空（不限制）", readme)


if __name__ == "__main__":
    unittest.main()
