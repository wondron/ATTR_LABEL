"""官方 CLI：python -m backend。"""

from __future__ import annotations

import argparse
import os
import sys
import threading
import webbrowser
from pathlib import Path
from typing import Sequence

import uvicorn

from backend import create_app
from backend.core.constants import DEFAULT_DATA_DIR, PROJECT_ROOT
from backend.core.daily_log import redirect_output_to_daily_logs
from backend.core.runtime_config import die, load_runtime_config, resolve_from_project
from backend.server import AnnotationServer

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8577


def build_arg_parser(
    *,
    default_host: str,
    default_port: int,
) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="启动本地多属性图像标注界面。")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=None,
        help="图像及 JSON 标注目录（默认：配置中的 LABEL_DATA_DIR 或项目下的 10-temp_label）",
    )
    parser.add_argument("--host", default=default_host, help=f"监听地址（默认：{default_host}）")
    parser.add_argument("--port", type=int, default=default_port, help=f"监听端口（默认：{default_port}）")
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="启动服务后不自动打开浏览器",
    )
    parser.add_argument(
        "--log-dir",
        type=Path,
        default=None,
        help="把输出按日期写入该目录下的 backend-YYYY-MM-DD.log（默认：输出到终端）",
    )
    return parser


def _browser_url(host: str, port: int) -> str:
    browser_host = host
    if host in {"0.0.0.0", "::", "[::]"}:
        browser_host = "127.0.0.1"
    if ":" in browser_host and not browser_host.startswith("["):
        browser_host = f"[{browser_host}]"
    return f"http://{browser_host}:{port}/"


def _default_port() -> int:
    raw_port = os.environ.get("LABEL_PORT") or str(DEFAULT_PORT)
    if not raw_port.isdigit() or len(raw_port) > 5:
        die(f"端口无效：{raw_port}")
    port = int(raw_port)
    if port < 1 or port > 65535:
        die(f"端口无效：{raw_port}")
    return port


def _resolve_data_dir(explicit: Path | None) -> Path:
    if explicit is not None:
        data_dir = explicit if explicit.is_absolute() else resolve_from_project(explicit)
    else:
        configured = os.environ.get("LABEL_DATA_DIR") or "10-temp_label"
        data_dir = resolve_from_project(configured)
    if not data_dir.exists():
        die(f"数据目录不存在：{data_dir}")
    return data_dir


def main(argv: Sequence[str] | None = None) -> int:
    load_runtime_config()
    default_host = os.environ.get("LABEL_HOST") or DEFAULT_HOST
    if default_host == "":
        default_host = DEFAULT_HOST
    parser = build_arg_parser(default_host=default_host, default_port=_default_port())
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("--port 必须在 1 到 65535 之间。")
    if args.log_dir is not None:
        redirect_output_to_daily_logs(resolve_from_project(args.log_dir))

    data_dir = _resolve_data_dir(args.data_dir)
    application = create_app(data_dir=data_dir, wait_for_initial_scan=False)
    url = _browser_url(args.host, args.port)
    if not args.no_browser:
        timer = threading.Timer(1.0, webbrowser.open, args=(url,))
        timer.daemon = True
        timer.start()

    print(f"标注界面：{url}")
    print(f"图像目录：{application.state.repository.data_dir}")
    server = AnnotationServer(
        uvicorn.Config(
            application,
            host=args.host,
            port=args.port,
            timeout_graceful_shutdown=5,
        )
    )
    server.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
