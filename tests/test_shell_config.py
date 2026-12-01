from __future__ import annotations

import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
GIT_BASH = Path(r"D:\99-tools\Git\bin\bash.exe")
if GIT_BASH.is_file():
    BASH = str(GIT_BASH)
else:
    BASH = shutil.which("bash")


def _quote_yaml(value: Path) -> str:
    return '"' + str(value).replace("\\", "/") + '"'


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
        self.assertIn("'-m'", dev_script)
        self.assertIn("'backend'", dev_script)
        self.assertIn("'--data-dir'", dev_script)
        self.assertIn("'--host'", dev_script)
        self.assertIn("'--port'", dev_script)
        self.assertIn("'--no-browser'", dev_script)
        self.assertIn("vite", dev_script)
        self.assertIn("'SIGINT'", dev_script)
        self.assertIn("'SIGTERM'", dev_script)
        self.assertIn("'SIGHUP'", dev_script)
        self.assertIn("taskkill", dev_script)
        self.assertIn("config.yaml", dev_script)
        self.assertNotIn("nohup", dev_script)
        self.assertNotIn("annotation.pid", dev_script)
        self.assertNotIn("annotation.log", dev_script)

    def _prepare_dev_tree(self, root: Path) -> tuple[Path, Path, Path]:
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
        backend_pkg = root / "backend"
        backend_pkg.mkdir()
        (backend_pkg / "__init__.py").write_text("", encoding="utf-8", newline="\n")
        (backend_pkg / "__main__.py").write_text(
            "import os\n"
            "import sys\n"
            "from pathlib import Path\n"
            "target = Path(os.environ['CAPTURE_DIR'])\n"
            "target.joinpath('args').write_bytes("
            "b'\\0'.join(item.encode() for item in sys.argv))\n"
            "target.joinpath('roots').write_text(\n"
            "    os.environ.get('LABEL_ALLOWED_DATA_ROOTS', ''),\n"
            "    encoding='utf-8',\n"
            ")\n"
            "target.joinpath('python').write_text(sys.executable, encoding='utf-8')\n",
            encoding="utf-8",
            newline="\n",
        )
        vite_bin.write_text(
            "setInterval(() => {}, 1000);\n",
            encoding="utf-8",
            newline="\n",
        )
        (root / "capture").mkdir()
        return configured_data, selected_data, allowed_root

    def _dev_env(self, root: Path, **updates: str) -> dict[str, str]:
        environment = os.environ.copy()
        for key in (
            "LABEL_DATA_DIR",
            "LABEL_ALLOWED_DATA_ROOTS",
            "LABEL_HOST",
            "LABEL_PORT",
            "CONDA_ENV_NAME",
            "CONDA_BASE_DIR",
            "PYTHON_BIN",
            "ENV_FILE",
        ):
            environment.pop(key, None)
        environment["CAPTURE_DIR"] = str(root / "capture")
        environment.update(updates)
        return environment

    def _run_dev(self, root: Path, environment: dict[str, str], *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [NODE, str(root / "frontend" / "scripts" / "dev.mjs"), *args],
            cwd=str(root / "frontend"),
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            check=False,
        )

    def test_dev_script_uses_yaml_and_exports_allowed_roots(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-dev-config-") as temporary:
            root = Path(temporary)
            configured_data, selected_data, allowed_root = self._prepare_dev_tree(root)
            config_file = root / "custom.yaml"
            config_file.write_text(
                "\n".join(
                    (
                        f"LABEL_DATA_DIR: {_quote_yaml(configured_data)}",
                        f"LABEL_ALLOWED_DATA_ROOTS: {_quote_yaml(allowed_root)}",
                        "LABEL_HOST: 127.0.0.1",
                        "LABEL_PORT: 9001",
                        "",
                    )
                ),
                encoding="utf-8",
                newline="\n",
            )
            environment = self._dev_env(
                root,
                ENV_FILE=str(config_file),
                PYTHON_BIN=sys.executable,
            )
            completed = self._run_dev(root, environment, str(selected_data))
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            arguments = (root / "capture" / "args").read_bytes().split(b"\0")
            self.assertEqual(
                [item.decode() for item in arguments],
                [
                    str(root / "backend" / "__main__.py"),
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
                str(allowed_root).replace("\\", "/"),
            )

    def test_dev_script_loads_config_yaml_by_default_and_ignores_dotenv(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-dev-default-") as temporary:
            root = Path(temporary)
            configured_data, selected_data, allowed_root = self._prepare_dev_tree(root)
            (root / ".env").write_text(
                "LABEL_PORT=8888\nLABEL_HOST=0.0.0.0\n",
                encoding="utf-8",
                newline="\n",
            )
            (root / "config").mkdir()
            (root / "config" / "config.yaml").write_text(
                "\n".join(
                    (
                        f"LABEL_DATA_DIR: {_quote_yaml(configured_data)}",
                        f"LABEL_ALLOWED_DATA_ROOTS: {_quote_yaml(allowed_root)}",
                        "LABEL_HOST: 127.0.0.1",
                        "LABEL_PORT: 9001",
                        "",
                    )
                ),
                encoding="utf-8",
                newline="\n",
            )
            environment = self._dev_env(root, PYTHON_BIN=sys.executable)
            completed = self._run_dev(root, environment, str(selected_data))
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            arguments = (root / "capture" / "args").read_bytes().split(b"\0")
            self.assertEqual(arguments[arguments.index(b"--port") + 1], b"9001")
            self.assertEqual(arguments[arguments.index(b"--host") + 1], b"127.0.0.1")

    def test_dev_script_missing_env_file_exits_2(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-dev-missing-") as temporary:
            root = Path(temporary)
            _, selected_data, _ = self._prepare_dev_tree(root)
            missing = root / "missing-config.yaml"
            environment = self._dev_env(
                root,
                ENV_FILE=str(missing),
                PYTHON_BIN=sys.executable,
            )
            completed = self._run_dev(root, environment, str(selected_data))
            self.assertEqual(completed.returncode, 2)
            stderr = completed.stderr or ""
            self.assertIn("指定的配置文件不存在或不可读：", stderr)
            self.assertIn(str(missing), stderr.replace("/", "\\") + stderr)

    def test_dev_script_nonempty_env_is_not_overwritten(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-dev-env-") as temporary:
            root = Path(temporary)
            configured_data, selected_data, allowed_root = self._prepare_dev_tree(root)
            (root / "config").mkdir()
            (root / "config" / "config.yaml").write_text(
                "\n".join(
                    (
                        f"LABEL_DATA_DIR: {_quote_yaml(configured_data)}",
                        f"LABEL_ALLOWED_DATA_ROOTS: {_quote_yaml(allowed_root)}",
                        "LABEL_HOST: 0.0.0.0",
                        "LABEL_PORT: 9001",
                        "",
                    )
                ),
                encoding="utf-8",
                newline="\n",
            )
            environment = self._dev_env(
                root,
                PYTHON_BIN=sys.executable,
                LABEL_HOST="127.0.0.1",
                LABEL_PORT="9002",
            )
            completed = self._run_dev(root, environment, str(selected_data))
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            arguments = (root / "capture" / "args").read_bytes().split(b"\0")
            self.assertEqual(arguments[arguments.index(b"--host") + 1], b"127.0.0.1")
            self.assertEqual(arguments[arguments.index(b"--port") + 1], b"9002")

    def test_dev_script_defaults_to_current_python_without_conda(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-dev-python-") as temporary:
            root = Path(temporary)
            configured_data, selected_data, allowed_root = self._prepare_dev_tree(root)
            fake_conda = root / "conda-root"
            (fake_conda / "envs" / "label-env").mkdir(parents=True)
            (root / "config").mkdir()
            (root / "config" / "config.yaml").write_text(
                "\n".join(
                    (
                        f"LABEL_DATA_DIR: {_quote_yaml(configured_data)}",
                        f"LABEL_ALLOWED_DATA_ROOTS: {_quote_yaml(allowed_root)}",
                        f"CONDA_BASE_DIR: {_quote_yaml(fake_conda)}",
                        "LABEL_HOST: 127.0.0.1",
                        "LABEL_PORT: 9001",
                        "",
                    )
                ),
                encoding="utf-8",
                newline="\n",
            )
            environment = self._dev_env(root)
            python_dir = str(Path(sys.executable).parent)
            environment["PATH"] = python_dir + os.pathsep + environment.get("PATH", "")
            completed = self._run_dev(root, environment, str(selected_data))
            self.assertEqual(
                completed.returncode,
                0,
                (completed.stderr or "") + "\n" + (completed.stdout or ""),
            )
            used = (root / "capture" / "python").read_text(encoding="utf-8")
            self.assertEqual(Path(used).resolve(), Path(sys.executable).resolve())
            self.assertNotIn("conda-root", used.replace("\\", "/"))

    def test_dev_script_points_vite_proxy_at_the_backend_address(self) -> None:
        cases = (
            ("127.0.0.1", "http://127.0.0.1:9101"),
            ("0.0.0.0", "http://127.0.0.1:9101"),
            ("::1", "http://[::1]:9101"),
        )
        for host, expected in cases:
            with self.subTest(host=host), tempfile.TemporaryDirectory(prefix="label-dev-proxy-") as temporary:
                root = Path(temporary)
                _, selected_data, _ = self._prepare_dev_tree(root)
                # 假 Vite 记录收到的代理目标；假后端等它写完再退出，避免两个进程竞争。
                (root / "frontend" / "node_modules" / "vite" / "bin" / "vite.js").write_text(
                    "import('node:fs').then((fs) => fs.writeFileSync("
                    "`${process.env.CAPTURE_DIR}/vite_target`, process.env.LABEL_API_TARGET || ''));\n"
                    "setInterval(() => {}, 1000);\n",
                    encoding="utf-8",
                    newline="\n",
                )
                (root / "backend" / "__main__.py").write_text(
                    "import os\n"
                    "import time\n"
                    "from pathlib import Path\n"
                    "target = Path(os.environ['CAPTURE_DIR']) / 'vite_target'\n"
                    "deadline = time.time() + 10\n"
                    "while not target.exists() and time.time() < deadline:\n"
                    "    time.sleep(0.05)\n",
                    encoding="utf-8",
                    newline="\n",
                )
                environment = self._dev_env(
                    root, PYTHON_BIN=sys.executable, LABEL_HOST=host, LABEL_PORT="9101",
                )
                completed = self._run_dev(root, environment, str(selected_data))
                self.assertEqual(
                    completed.returncode,
                    0,
                    (completed.stderr or "") + "\n" + (completed.stdout or ""),
                )
                self.assertEqual(
                    (root / "capture" / "vite_target").read_text(encoding="utf-8"), expected,
                )
        vite_config = (PACKAGE_ROOT / "frontend" / "vite.config.ts").read_text(encoding="utf-8")
        self.assertIn("process.env.LABEL_API_TARGET", vite_config)
        self.assertNotIn("target: 'http://127.0.0.1:8577'", vite_config)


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
