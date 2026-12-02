from __future__ import annotations

import datetime
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
GIT_BASH = Path(r"D:\99-tools\Git\bin\bash.exe")
if GIT_BASH.is_file():
    BASH = str(GIT_BASH)
else:
    BASH = shutil.which("bash")


def _quote_yaml(value: Path) -> str:
    return '"' + str(value).replace("\\", "/") + '"'


FAKE_BACKEND = """\
import json
import os
import sys
import time
from pathlib import Path

capture = Path(os.environ["CAPTURE_DIR"])
capture.joinpath("run.json").write_text(
    json.dumps({"args": sys.argv[1:], "python": sys.executable, "cwd": os.getcwd()}),
    encoding="utf-8",
)
if os.environ.get("FAKE_BACKEND_FAILS"):
    print("端口被占用", flush=True)
    raise SystemExit(1)
print(f"INFO:     Started server process [{os.getpid()}]", flush=True)
print("INFO:     Uvicorn running on http://127.0.0.1:9001 (Press CTRL+C to quit)", flush=True)
time.sleep(60)
"""


@unittest.skipIf(BASH is None, "需要 Bash")
class BackendScriptTests(unittest.TestCase):
    """scripts/backend.sh：用假的 backend 包代替真实服务。"""

    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(
            prefix="label-backend-", ignore_cleanup_errors=True
        )
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        for name in ("scripts", "backend", "config", "capture", "本次 数据"):
            (self.root / name).mkdir()
        shutil.copy2(PACKAGE_ROOT / "scripts" / "backend.sh", self.root / "scripts" / "backend.sh")
        (self.root / "backend" / "__init__.py").write_text("", encoding="utf-8")
        (self.root / "backend" / "__main__.py").write_text(
            FAKE_BACKEND, encoding="utf-8", newline="\n"
        )
        self.environment = os.environ.copy()
        for key in ("CONDA_ENV_NAME", "CONDA_BASE_DIR", "PYTHON_BIN", "ENV_FILE"):
            self.environment.pop(key, None)
        self.environment["CAPTURE_DIR"] = str(self.root / "capture")
        self.environment["PATH"] = (
            str(Path(sys.executable).parent) + os.pathsep + self.environment.get("PATH", "")
        )
        self.addCleanup(self.run_script, "stop")

    def run_script(self, *args: str, **updates: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [BASH, str(self.root / "scripts" / "backend.sh").replace("\\", "/"), *args],
            # 从别的目录调用，确认脚本不依赖当前目录。
            cwd=tempfile.gettempdir(),
            env={**self.environment, **updates},
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
            check=False,
        )

    def write_config(self, *lines: str) -> None:
        (self.root / "config" / "config.yaml").write_text(
            "\n".join((*lines, "")), encoding="utf-8", newline="\n"
        )

    def captured(self) -> dict:
        return json.loads((self.root / "capture" / "run.json").read_text(encoding="utf-8"))

    def assert_exit(self, completed: subprocess.CompletedProcess, code: int) -> None:
        self.assertEqual(completed.returncode, code, completed.stdout + "\n" + completed.stderr)

    def assert_uses_current_python(self) -> None:
        # Windows 上实际运行的是同目录的 pythonw.exe。
        self.assertEqual(
            Path(self.captured()["python"]).resolve().parent,
            Path(sys.executable).resolve().parent,
        )

    def test_start_status_stop_lifecycle(self) -> None:
        self.assert_exit(self.run_script("status"), 1)

        started = self.run_script("start", "本次 数据")
        self.assert_exit(started, 0)
        self.assertIn("http://127.0.0.1:9001", started.stdout)
        run = self.captured()
        log_dir = run["args"][2]
        self.assertEqual(run["args"], ["--no-browser", "--log-dir", log_dir, "--data-dir", "本次 数据"])
        self.assertEqual(Path(log_dir).resolve(), self.root / "logs")
        log_file = self.root / "logs" / f"backend-{datetime.date.today()}.log"
        self.assertIn("Uvicorn running on", log_file.read_text(encoding="utf-8"))
        self.assertIn(log_file.name, started.stdout)
        self.assertEqual(Path(run["cwd"]).resolve(), self.root)
        self.assert_uses_current_python()
        pid = (self.root / "logs" / "backend.pid").read_text(encoding="utf-8").strip()

        self.assert_exit(self.run_script("status"), 0)
        again = self.run_script("start")
        self.assert_exit(again, 0)
        self.assertIn(f"后端已在运行（PID {pid}）", again.stdout)

        self.assert_exit(self.run_script("stop"), 0)
        self.assertFalse((self.root / "logs" / "backend.pid").exists())
        self.assert_exit(self.run_script("status"), 1)
        self.assert_exit(self.run_script("stop"), 0)

    def test_ready_message_written_after_midnight_is_found(self) -> None:
        """启动途中跨过零点时，就绪信息写在第二天的文件里。"""
        (self.root / "backend" / "__main__.py").write_text(
            "import os, sys, time\n"
            "from pathlib import Path\n"
            "log_dir = Path(sys.argv[sys.argv.index('--log-dir') + 1])\n"
            "log_dir.joinpath('backend-9999-12-31.log').write_text(\n"
            "    f'INFO:     Started server process [{os.getpid()}]\\n'\n"
            "    'INFO:     Uvicorn running on http://127.0.0.1:9001 (Press CTRL+C to quit)\\n',\n"
            "    encoding='utf-8')\n"
            "time.sleep(60)\n",
            encoding="utf-8",
            newline="\n",
        )
        started = self.run_script("start")
        self.assert_exit(started, 0)
        self.assertIn("backend-9999-12-31.log", started.stdout)

    def test_start_failure_reports_log_and_leaves_no_pid_file(self) -> None:
        completed = self.run_script("start", FAKE_BACKEND_FAILS="1")
        self.assert_exit(completed, 1)
        self.assertIn("后端启动失败", completed.stderr)
        self.assertIn("端口被占用", completed.stderr)
        self.assertFalse((self.root / "logs" / "backend.pid").exists())

    def test_stop_does_not_kill_unrelated_process_reusing_the_pid(self) -> None:
        other = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        self.addCleanup(other.wait)
        self.addCleanup(other.kill)
        (self.root / "logs").mkdir()
        (self.root / "logs" / "backend.pid").write_text(f"{other.pid}\n", encoding="utf-8")
        self.assert_exit(self.run_script("status"), 1)
        self.assert_exit(self.run_script("stop"), 0)
        self.assertIsNone(other.poll())

    def test_python_bin_from_config_yaml_ignores_dotenv(self) -> None:
        (self.root / ".env").write_text("PYTHON_BIN=/from-dotenv\n", encoding="utf-8")
        self.write_config(f"PYTHON_BIN: {_quote_yaml(Path(sys.executable))}  # 解释器")
        self.assert_exit(self.run_script("start"), 0)
        self.assert_uses_current_python()

    def test_nonempty_env_overrides_config_yaml(self) -> None:
        self.write_config("PYTHON_BIN: /missing/python-from-yaml")
        failed = self.run_script("start")
        self.assert_exit(failed, 2)
        self.assertIn("/missing/python-from-yaml", failed.stderr)
        self.assert_exit(self.run_script("start", PYTHON_BIN=sys.executable), 0)

    def test_conda_settings(self) -> None:
        # 只写安装目录、没有环境名时不走 Conda。
        self.write_config("CONDA_BASE_DIR: /missing-conda")
        self.assert_exit(self.run_script("start"), 0)
        self.assert_uses_current_python()
        self.assert_exit(self.run_script("stop"), 0)

        self.write_config("CONDA_BASE_DIR: /missing-conda", "CONDA_ENV_NAME: label-env  # 环境名")
        missing = self.run_script("start")
        self.assert_exit(missing, 2)
        expected = "python.exe" if os.name == "nt" else "bin/python"
        self.assertIn(f"/missing-conda/envs/label-env/{expected}", missing.stderr)

        self.write_config("CONDA_ENV_NAME: label-env")
        incomplete = self.run_script("start")
        self.assert_exit(incomplete, 2)
        self.assertIn("CONDA_BASE_DIR 为空", incomplete.stderr)

    def test_missing_env_file_exits_2(self) -> None:
        self.write_config("LABEL_PORT: 9001")
        completed = self.run_script("start", ENV_FILE="missing-config.yaml")
        self.assert_exit(completed, 2)
        self.assertIn("指定的配置文件不存在或不可读：", completed.stderr)
        self.assertIn("missing-config.yaml", completed.stderr)


@unittest.skipIf(BASH is None, "需要 Bash")
class BuildFrontendConfigTests(unittest.TestCase):
    def _prepare_build_tree(self, root: Path) -> Path:
        shutil.copy2(PACKAGE_ROOT / "build_frontend.sh", root / "build_frontend.sh")
        (root / "frontend").mkdir()
        bin_dir = root / "bin"
        bin_dir.mkdir()
        capture = root / "capture"
        capture.mkdir()
        node_script = (
            "#!/usr/bin/env bash\n"
            "if [[ \"$1\" == \"-v\" ]]; then\n"
            "  echo v22.11.0\n"
            "  exit 0\n"
            "fi\n"
            "exit 0\n"
        )
        npm_script = (
            "#!/usr/bin/env bash\n"
            "{\n"
            "  printf 'ARGS=%s\\n' \"$*\"\n"
            "  printf 'PWD=%s\\n' \"$PWD\"\n"
            "  printf 'LABEL_HOST=%s\\n' \"${LABEL_HOST-}\"\n"
            "  printf 'LABEL_PORT=%s\\n' \"${LABEL_PORT-}\"\n"
            "  printf 'NODE_BIN_DIR=%s\\n' \"${NODE_BIN_DIR-}\"\n"
            "  printf 'CONDA_ENV_NAME=%s\\n' \"${CONDA_ENV_NAME-}\"\n"
            "  printf 'CONDA_BASE_DIR=%s\\n' \"${CONDA_BASE_DIR-}\"\n"
            "  printf 'MARK=%s\\n' \"${MARK-}\"\n"
            "  printf 'PATH=%s\\n' \"$PATH\"\n"
            "} >> \"${CAPTURE_DIR}/npm.env\"\n"
            "exit 0\n"
        )
        for name, body in (("node", node_script), ("npm", npm_script)):
            path = bin_dir / name
            path.write_text(body, encoding="utf-8", newline="\n")
            path.chmod(path.stat().st_mode | stat.S_IEXEC)
        return bin_dir

    def _build_env(self, root: Path, bin_dir: Path, **updates: str) -> dict[str, str]:
        environment = os.environ.copy()
        for key in (
            "LABEL_HOST",
            "LABEL_PORT",
            "NODE_BIN_DIR",
            "CONDA_ENV_NAME",
            "CONDA_BASE_DIR",
            "ENV_FILE",
            "MARK",
        ):
            environment.pop(key, None)
        unix_bin = str(bin_dir).replace("\\", "/")
        environment["PATH"] = unix_bin + os.pathsep + environment.get("PATH", "")
        environment["CAPTURE_DIR"] = str(root / "capture").replace("\\", "/")
        environment.update(updates)
        return environment

    def _run_build(self, root: Path, environment: dict[str, str]) -> subprocess.CompletedProcess:
        script = str(root / "build_frontend.sh").replace("\\", "/")
        return subprocess.run(
            [BASH, script],
            cwd=str(root),
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            check=False,
        )

    def test_build_frontend_loads_config_yaml_by_default_and_ignores_dotenv(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-build-default-") as temporary:
            root = Path(temporary)
            bin_dir = self._prepare_build_tree(root)
            (root / ".env").write_text("MARK: from-dotenv\nLABEL_PORT: 8888\n", encoding="utf-8", newline="\n")
            (root / "config").mkdir()
            (root / "config" / "config.yaml").write_text(
                "MARK: from-yaml\nLABEL_PORT: 9001\n",
                encoding="utf-8",
                newline="\n",
            )
            completed = self._run_build(root, self._build_env(root, bin_dir))
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            recorded = (root / "capture" / "npm.env").read_text(encoding="utf-8")
            self.assertIn("MARK=from-yaml", recorded)
            self.assertIn("LABEL_PORT=9001", recorded)
            self.assertNotIn("from-dotenv", recorded)
            self.assertNotIn("8888", recorded)

    def test_build_frontend_missing_env_file_exits_2(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-build-missing-") as temporary:
            root = Path(temporary)
            bin_dir = self._prepare_build_tree(root)
            environment = self._build_env(root, bin_dir, ENV_FILE="missing-config.yaml")
            completed = self._run_build(root, environment)
            self.assertEqual(completed.returncode, 2)
            stderr = completed.stderr or ""
            self.assertIn("指定的配置文件不存在或不可读：", stderr)
            self.assertIn("missing-config.yaml", stderr)

    def test_build_frontend_nonempty_env_is_not_overwritten(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-build-env-") as temporary:
            root = Path(temporary)
            bin_dir = self._prepare_build_tree(root)
            (root / "config").mkdir()
            (root / "config" / "config.yaml").write_text(
                "MARK: from-yaml\nLABEL_PORT: 9001\n",
                encoding="utf-8",
                newline="\n",
            )
            environment = self._build_env(
                root,
                bin_dir,
                MARK="from-env",
                LABEL_PORT="9002",
            )
            completed = self._run_build(root, environment)
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            recorded = (root / "capture" / "npm.env").read_text(encoding="utf-8")
            self.assertIn("MARK=from-env", recorded)
            self.assertIn("LABEL_PORT=9002", recorded)
            self.assertNotIn("from-yaml", recorded)

    def test_build_frontend_defaults_to_path_node_without_conda(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-build-path-") as temporary:
            root = Path(temporary)
            bin_dir = self._prepare_build_tree(root)
            conda_node = root / "conda-root" / "envs" / "label-env" / "bin"
            conda_node.mkdir(parents=True)
            conda_node_bin = conda_node / "node"
            conda_node_bin.write_text(
                "#!/usr/bin/env bash\necho should-not-use-conda >&2\nexit 9\n",
                encoding="utf-8",
                newline="\n",
            )
            conda_node_bin.chmod(conda_node_bin.stat().st_mode | stat.S_IEXEC)
            (root / "config").mkdir()
            (root / "config" / "config.yaml").write_text(
                f"CONDA_BASE_DIR: {_quote_yaml(root / 'conda-root')}\n"
                "MARK: no-conda-env\n",
                encoding="utf-8",
                newline="\n",
            )
            completed = self._run_build(root, self._build_env(root, bin_dir))
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            recorded = (root / "capture" / "npm.env").read_text(encoding="utf-8")
            self.assertIn("MARK=no-conda-env", recorded)
            self.assertNotIn("should-not-use-conda", completed.stderr or "")
            path_line = recorded.split("PATH=", 1)[-1].splitlines()[0]
            self.assertNotIn("conda-root", path_line.split(":")[0])
            self.assertNotIn("/conda-root/", path_line.replace("\\", "/"))

if __name__ == "__main__":
    unittest.main()
