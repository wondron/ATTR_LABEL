from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")


@unittest.skipIf(NODE is None, "需要 Node.js")
class DevStartupConfigTests(unittest.TestCase):
    def test_dev_script_resolves_conda_and_shuts_down_without_nohup(self) -> None:
        dev_script = (PACKAGE_ROOT / "frontend" / "scripts" / "dev.mjs").read_text(
            encoding="utf-8"
        )
        self.assertIn("process.env.ENV_FILE", dev_script)
        self.assertIn("process.env.PYTHON_BIN", dev_script)
        self.assertIn("process.env.CONDA_ENV_NAME", dev_script)
        self.assertIn("process.env.CONDA_BASE_DIR", dev_script)
        self.assertIn("path.join(baseDir, 'envs', condaEnv, 'python.exe')", dev_script)
        self.assertIn("path.join(baseDir, 'envs', condaEnv, 'bin', 'python')", dev_script)
        self.assertIn("process.env.LABEL_HOST || '127.0.0.1'", dev_script)
        self.assertIn("process.env.LABEL_PORT || '8577'", dev_script)
        self.assertIn("run_annotation_ui.py", dev_script)
        self.assertIn("'--data-dir'", dev_script)
        self.assertIn("'--host'", dev_script)
        self.assertIn("'--port'", dev_script)
        self.assertIn("'--no-browser'", dev_script)
        self.assertIn("vite", dev_script)
        self.assertIn("'SIGINT'", dev_script)
        self.assertIn("'SIGTERM'", dev_script)
        self.assertIn("'SIGHUP'", dev_script)
        self.assertIn("taskkill", dev_script)
        self.assertNotIn("nohup", dev_script)
        self.assertNotIn("annotation.pid", dev_script)
        self.assertNotIn("annotation.log", dev_script)

    def test_dev_script_uses_dotenv_and_exports_allowed_roots(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-dev-config-") as temporary:
            root = Path(temporary)
            configured_data = root / "默认 数据"
            selected_data = root / "本次 数据"
            allowed_root = root / "允许 根目录"
            for directory in (configured_data, selected_data, allowed_root):
                directory.mkdir()

            frontend_dir = root / "frontend"
            scripts_dir = frontend_dir / "scripts"
            vite_bin = frontend_dir / "node_modules" / "vite" / "bin" / "vite.js"
            scripts_dir.mkdir(parents=True)
            vite_bin.parent.mkdir(parents=True)
            shutil.copy2(
                PACKAGE_ROOT / "frontend" / "scripts" / "dev.mjs",
                scripts_dir / "dev.mjs",
            )
            (root / "run_annotation_ui.py").write_text(
                "import os\n"
                "import sys\n"
                "from pathlib import Path\n"
                "target = Path(os.environ['CAPTURE_DIR'])\n"
                "target.joinpath('args').write_bytes(b'\\0'.join(item.encode() for item in sys.argv))\n"
                "target.joinpath('roots').write_text(\n"
                "    os.environ.get('LABEL_ALLOWED_DATA_ROOTS', ''),\n"
                "    encoding='utf-8',\n"
                ")\n",
                encoding="utf-8",
                newline="\n",
            )
            vite_bin.write_text(
                "setInterval(() => {}, 1000);\n",
                encoding="utf-8",
                newline="\n",
            )

            def quote(value: Path) -> str:
                return '"' + str(value) + '"'

            config_file = root / ".env"
            config_file.write_text(
                "\n".join(
                    (
                        f"LABEL_DATA_DIR={quote(configured_data)}",
                        f"LABEL_ALLOWED_DATA_ROOTS={quote(allowed_root)}",
                        "LABEL_HOST=127.0.0.1",
                        "LABEL_PORT=9001",
                        "",
                    )
                ),
                encoding="utf-8",
                newline="\n",
            )

            environment = os.environ.copy()
            for key in (
                "LABEL_DATA_DIR",
                "LABEL_ALLOWED_DATA_ROOTS",
                "LABEL_HOST",
                "LABEL_PORT",
                "CONDA_ENV_NAME",
                "CONDA_BASE_DIR",
            ):
                environment.pop(key, None)
            environment.update(
                {
                    "CAPTURE_DIR": str(root / "capture"),
                    "ENV_FILE": str(config_file),
                    "PYTHON_BIN": sys.executable,
                }
            )
            (root / "capture").mkdir()

            completed = subprocess.run(
                [NODE, str(scripts_dir / "dev.mjs"), str(selected_data)],
                cwd=str(frontend_dir),
                env=environment,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=15,
                check=False,
            )
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            arguments = (root / "capture" / "args").read_bytes().split(b"\0")
            self.assertEqual(
                [item.decode() for item in arguments],
                [
                    str(root / "run_annotation_ui.py"),
                    "--data-dir",
                    str(selected_data),
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "9001",
                    "--no-browser",
                ],
            )
            self.assertEqual(
                (root / "capture" / "roots").read_text(encoding="utf-8"),
                str(allowed_root),
            )


if __name__ == "__main__":
    unittest.main()
