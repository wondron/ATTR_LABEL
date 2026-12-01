"""已标注数据导出 API。"""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Query, Request

from backend.api.deps import client_session_for_request, repository_for_generation
from backend.api.errors import ExportFileResponse, _raise_repository_http
from backend.repositories.annotation_repository import RepositoryError
from backend.services.export import NoAnnotatedDataError, create_export_archive

router = APIRouter()

@router.get("/export")
async def export_annotations(
    http_request: Request,
    directory_generation: int = Query(ge=0),
) -> ExportFileResponse:
    client_session = client_session_for_request(http_request)
    current_repository, current_generation = repository_for_generation(
        client_session,
        directory_generation,
    )
    directory_sync = client_session.directory_sync
    try:
        archive = await asyncio.to_thread(
            create_export_archive,
            current_repository,
            directory_sync.is_ready,
        )
    except NoAnnotatedDataError as exc:
        raise HTTPException(
            status_code=404,
            detail={"code": "no_annotated_data", "message": str(exc)},
        ) from exc
    except RepositoryError as exc:
        _raise_repository_http(exc)
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail={"code": "export_failed", "message": f"导出失败：{exc}"},
        ) from exc
    return ExportFileResponse(archive)
