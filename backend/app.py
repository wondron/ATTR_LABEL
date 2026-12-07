"""FastAPI 应用工厂：组装会话、中间件、路由与静态挂载。"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles

from backend.api.directories import (
    _configured_allowed_data_roots,
    _resolve_allowed_data_roots,
)
from backend.api.pages import router as pages_router
from backend.api.router import api_router
from backend.api.session import (
    ClientDirectorySession,
    SharedDirectoryRegistry,
    bind_client_directory_session,
    lifespan,
)
from backend.core.constants import DEFAULT_DATA_DIR, STATIC_DIR
from backend.repositories.annotation_repository import AnnotationRepository
from backend.services.monitor_records import MONITOR_DIR
from backend.services.watcher import DirectorySyncService


async def disable_ui_asset_cache(
    request: Request,
    call_next: Any,
) -> Response:
    """避免升级后浏览器继续运行与后端不兼容的旧前端文件。"""
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/static/assets/"):
        response.headers["Cache-Control"] = (
            "public, max-age=31536000, immutable"
        )
        for header_name in ("Pragma", "Expires"):
            if header_name in response.headers:
                del response.headers[header_name]
    elif (
        path == "/"
        or path == "/shooting-plan"
        or path == "/monitor"
        or path.startswith("/static/")
        or path.startswith("/api/v1/shooting-plan")
        or path == "/api/v1/data-directories"
        or path == "/api/v1/monitor"
    ):
        response.headers["Cache-Control"] = "no-store, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


def create_app(
    data_dir: str | Path | None = None,
    *,
    allowed_data_roots: tuple[str | Path, ...] | None = None,
    wait_for_initial_scan: bool = True,
    static_dir: str | Path | None = None,
    monitor_dir: str | Path | None = None,
) -> FastAPI:
    resolved_static_dir = Path(static_dir) if static_dir is not None else STATIC_DIR
    initial_repository = AnnotationRepository(data_dir or DEFAULT_DATA_DIR)
    if allowed_data_roots is None:
        resolved_allowed_roots = _configured_allowed_data_roots()
    else:
        resolved_allowed_roots = _resolve_allowed_data_roots(
            list(allowed_data_roots)
        )
    effective_allowed_roots = resolved_allowed_roots or (
        initial_repository.data_dir,
    )
    # Watches the initial folder for the whole app lifetime; browser sessions
    # on that folder share it through the registry.
    health_directory_sync = DirectorySyncService()
    shared_directories = SharedDirectoryRegistry(
        wait_for_initial_scan=wait_for_initial_scan
    )
    shutdown_requested = asyncio.Event()
    client_sessions: dict[str, ClientDirectorySession] = {}
    retired_client_sessions: dict[str, ClientDirectorySession] = {}
    client_sessions_lock = asyncio.Lock()

    app = FastAPI(
        title="多属性图像标注工具",
        version="1.0.0",
        lifespan=lifespan,
    )
    # These initial-directory attributes remain useful to health checks and
    # operational tooling. Interactive requests use client_sessions instead.
    app.state.repository = initial_repository
    app.state.directory_generation = 0
    app.state.allowed_data_roots = effective_allowed_roots
    app.state.directory_sync = health_directory_sync
    app.state.shutdown_requested = shutdown_requested
    app.state.client_sessions = client_sessions
    app.state.retired_client_sessions = retired_client_sessions
    app.state.client_sessions_lock = client_sessions_lock
    app.state.shared_directories = shared_directories
    app.state.data_mutation_lock = asyncio.Lock()
    app.state.static_dir = Path(resolved_static_dir)
    # 资源监控（scripts/monitor.sh）写记录的目录
    app.state.monitor_dir = Path(monitor_dir) if monitor_dir is not None else MONITOR_DIR

    app.middleware("http")(bind_client_directory_session)
    app.middleware("http")(disable_ui_asset_cache)
    app.include_router(api_router, prefix="/api/v1")
    app.include_router(pages_router)
    app.mount(
        "/static",
        StaticFiles(directory=str(resolved_static_dir), check_dir=False),
        name="static",
    )
    return app
