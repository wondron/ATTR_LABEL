"""应用配置 API（不是部署 YAML）。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from backend.api.deps import client_session_for_request
from backend.core.constants import (
    ANNOTATION_VERSION,
    FIELD_DEFINITIONS,
    MAX_DOWNLOAD_BYTES,
    MAX_DOWNLOAD_IMAGES,
)

router = APIRouter()

@router.get("/config")
async def get_config(http_request: Request) -> dict[str, Any]:
    client_session = client_session_for_request(http_request)
    current_repository = client_session.repository
    current_generation = client_session.directory_generation
    return {
        "annotation_version": ANNOTATION_VERSION,
        "data_dir": current_repository.data_dir.as_posix(),
        "allowed_data_roots": [
            root.as_posix() for root in http_request.app.state.allowed_data_roots
        ],
        "directory_generation": current_generation,
        "fields": list(FIELD_DEFINITIONS),
        "download_limits": {
            "max_images": MAX_DOWNLOAD_IMAGES,
            "max_bytes": MAX_DOWNLOAD_BYTES,
        },
    }
