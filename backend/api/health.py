"""健康检查 API。"""

from __future__ import annotations

import os
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import Response

router = APIRouter()

@router.get("/health")
async def get_health(
    http_request: Request,
    response: Response,
) -> dict[str, Any]:
    client_session = getattr(
        http_request.state,
        "client_directory_session",
        None,
    )
    if client_session is None or not client_session.started:
        current_repository = http_request.app.state.repository
        current_generation = 0
        directory_sync = http_request.app.state.directory_sync
    else:
        current_repository = client_session.repository
        current_generation = client_session.directory_generation
        directory_sync = client_session.directory_sync
    exists = current_repository.data_dir.is_dir()
    readable = os.access(current_repository.data_dir, os.R_OK)
    writable = os.access(current_repository.data_dir, os.W_OK)
    searchable = os.access(current_repository.data_dir, os.X_OK)
    healthy = exists and readable and writable and searchable
    response.status_code = 200 if healthy else 503
    return {
        "status": "ok" if healthy else "degraded",
        "data_dir": current_repository.data_dir.as_posix(),
        "directory_generation": current_generation,
        "initial_scan_complete": directory_sync.initial_scan_complete,
        "data_dir_exists": exists,
        "data_dir_readable": readable,
        "data_dir_writable": writable,
        "data_dir_searchable": searchable,
    }
