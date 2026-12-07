"""scripts/monitor.sh：用假的 resource_monitor.py 检查启动、状态和停止。"""

from __future__ import annotations

import json
import os
import shutil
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


FAKE_MONITOR = """\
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
if os.environ.get("FAKE_MONITOR_FAILS"):
    print("错误：缺少 psutil。", file=sys.stderr, flush=True)
    raise SystemExit(2)
print(f"资源监控已启动（PID {os.getpid()}）：{sys.argv[-1]}", flush=True)
time.sleep(60)
"""


@unittest.skipIf(BASH is None, "需要 Bash")
class MonitorScriptTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="label-monitor-", ignore_cleanup_errors=True)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        for name in ("scripts", "config", "capture"):
            (self.root / name).mkdir()
        shutil.copy2(PACKAGE_ROOT / "scripts" / "monitor.sh", self.root / "scripts" / "monitor.sh")
        (self.root / "scripts" / "resource_monitor.py").write_text(FAKE_MONITOR, encoding="utf-8", newline="\n")
        self.environment = os.environ.copy()
        for key in ("CONDA_ENV_NAME", "CONDA_BASE_DIR", "PYTHON_BIN", "ENV_FILE"):
            self.environment.pop(key, None)
        self.environment["CAPTURE_DIR"] = str(self.root / "capture")
        self.environment["PATH"] = str(Path(sys.executable).parent) + os.pathsep + self.environment.get("PATH", "")
        self.addCleanup(self.run_script, "stop")

    def run_script(self, *args: str, **updates: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [BASH, str(self.root / "scripts" / "monitor.sh").replace("\\", "/"), *args],
            # 从别的目录调用，确认脚本不依赖当前目录。
            cwd=tempfile.gettempdir(),
            env={**self.environment, **updates},
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
            check=False,
        )

    def captured(self) -> dict:
        return json.loads((self.root / "capture" / "run.json").read_text(encoding="utf-8"))

    def assert_exit(self, completed: subprocess.CompletedProcess, code: int) -> None:
        self.assertEqual(completed.returncode, code, completed.stdout + "\n" + completed.stderr)

    def test_start_status_stop_lifecycle(self) -> None:
        self.assert_exit(self.run_script("status"), 1)

        started = self.run_script("start")
        self.assert_exit(started, 0)
        pid_file = self.root / "logs" / "monitor.pid"
        pid = pid_file.read_text(encoding="utf-8").strip()
        self.assertIn(f"资源监控已启动（PID {pid}）", started.stdout)
        run = self.captured()
        self.assertEqual(run["args"][0], "--log-dir")
        self.assertEqual(Path(run["args"][1]).resolve(), self.root / "logs" / "monitor")
        self.assertEqual(Path(run["cwd"]).resolve(), self.root)
        # Windows 上实际运行的是同目录的 pythonw.exe。
        self.assertEqual(Path(run["python"]).resolve().parent, Path(sys.executable).resolve().parent)

        status = self.run_script("status")
        self.assert_exit(status, 0)
        self.assertIn(f"资源监控正在运行（PID {pid}）", status.stdout)
        again = self.run_script("start")
        self.assert_exit(again, 0)
        self.assertIn(f"资源监控已在运行（PID {pid}）", again.stdout)

        self.assert_exit(self.run_script("stop"), 0)
        self.assertFalse(pid_file.exists())
        self.assert_exit(self.run_script("status"), 1)
        self.assert_exit(self.run_script("stop"), 0)

    def test_start_failure_reports_output_and_leaves_no_pid_file(self) -> None:
        completed = self.run_script("start", FAKE_MONITOR_FAILS="1")
        self.assert_exit(completed, 1)
        self.assertIn("资源监控启动失败", completed.stderr)
        self.assertIn("缺少 psutil", completed.stderr)
        self.assertFalse((self.root / "logs" / "monitor.pid").exists())

    def test_stop_does_not_kill_unrelated_process_reusing_the_pid(self) -> None:
        other = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        self.addCleanup(other.wait)
        self.addCleanup(other.kill)
        (self.root / "logs").mkdir()
        (self.root / "logs" / "monitor.pid").write_text(f"{other.pid}\n", encoding="utf-8")
        self.assert_exit(self.run_script("status"), 1)
        self.assert_exit(self.run_script("stop"), 0)
        self.assertIsNone(other.poll())

    def test_uses_the_same_python_settings_as_the_backend(self) -> None:
        (self.root / "config" / "config.yaml").write_text(
            f'PYTHON_BIN: "{Path(sys.executable).as_posix()}"  # 解释器\n', encoding="utf-8"
        )
        self.environment["PATH"] = os.environ.get("PATH", "")
        self.assert_exit(self.run_script("start"), 0)
        self.assertEqual(Path(self.captured()["python"]).resolve().parent, Path(sys.executable).resolve().parent)

        missing = self.run_script("restart", ENV_FILE="config/不存在.yaml")
        self.assertEqual(missing.returncode, 2)
        self.assertIn("指定的配置文件不存在或不可读", missing.stderr)

        wrong = self.run_script("restart", PYTHON_BIN="/没有这个/python")
        self.assertEqual(wrong.returncode, 2)
        self.assertIn("找不到 Python", wrong.stderr)


if __name__ == "__main__":
    unittest.main()
