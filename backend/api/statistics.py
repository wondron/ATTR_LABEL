"""属性统计 API。"""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Query, Request

from backend.api.deps import client_session_for_request, repository_for_generation
from backend.api.errors import _raise_repository_http
from backend.api.images import _ready_image_paths
from backend.core.constants import FIELD_DEFINITIONS
from backend.repositories.annotation_repository import RepositoryError
from backend.schemas.statistics import StatisticsScopeRequest
from backend.services.statistics import build_attribute_statistics

router = APIRouter()

async def statistics_for_scope(
    http_request: Request,
    directory_generation: int | None,
    image_ids: list[str] | None = None,
) -> dict[str, Any]:
    client_session = client_session_for_request(http_request)
    current_repository, current_generation = repository_for_generation(
        client_session,
        directory_generation
    )
    snapshot = client_session.directory_sync.ready_snapshot()
    if image_ids is not None:
        selected_ids = set(image_ids)
        snapshot = {
            image_id: record
            for image_id, record in snapshot.items()
            if image_id in selected_ids
        }

    def collect_statistics() -> dict[str, Any]:
        summary, documents = current_repository.collect_annotation_documents(_ready_image_paths(snapshot))
        return {
            "summary": summary,
            "fields": build_attribute_statistics(
                documents, FIELD_DEFINITIONS
            ),
        }

    try:
        payload = await asyncio.to_thread(collect_statistics)
    except RepositoryError as exc:
        _raise_repository_http(exc)

    payload["directory_generation"] = current_generation
    return payload

@router.get("/statistics")
async def get_statistics(
    http_request: Request,
    directory_generation: int | None = Query(default=None, ge=0),
) -> dict[str, Any]:
    return await statistics_for_scope(http_request, directory_generation)

@router.post("/statistics")
async def get_filtered_statistics(
    http_request: Request,
    scope: StatisticsScopeRequest,
    directory_generation: int = Query(ge=0),
) -> dict[str, Any]:
    return await statistics_for_scope(
        http_request, directory_generation, scope.image_ids
        )
