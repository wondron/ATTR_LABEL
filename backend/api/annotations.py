"""标注读取与保存 API。"""

from __future__ import annotations

import asyncio
from typing import Any
from fastapi import APIRouter, HTTPException, Query, Request

from backend.api.deps import client_session_for_request, repository_for_generation
from backend.api.errors import _raise_repository_http
from backend.repositories.annotation_repository import InvalidAnnotationFileError, InvalidImageIdError, RepositoryError
from backend.schemas.annotations import SaveAnnotationRequest

router = APIRouter()

@router.get("/annotation")
async def get_annotation(
    http_request: Request,
    image_id: str = Query(min_length=1),
    directory_generation: int | None = Query(default=None, ge=0),
) -> dict[str, Any]:
    client_session = client_session_for_request(http_request)
    current_repository, current_generation = repository_for_generation(
        client_session,
        directory_generation
    )
    try:
        document, revision = await asyncio.to_thread(
            current_repository.read_annotation, image_id
        )
    except InvalidAnnotationFileError as exc:
        try:
            current_revision = await asyncio.to_thread(
                current_repository.current_revision, image_id
            )
        except RepositoryError:
            current_revision = None
        raise HTTPException(
            status_code=422,
            detail={
                "code": "invalid_annotation_file",
                "message": str(exc),
                "current_revision": current_revision,
            },
        ) from exc
    except RepositoryError as exc:
        _raise_repository_http(exc)

    return {
        "exists": document is not None,
        "annotation": document.model_dump(mode="json") if document else None,
        "revision": revision,
        "directory_generation": current_generation,
    }

@router.put("/annotation")
async def put_annotation(
    http_request: Request,
    request: SaveAnnotationRequest,
    image_id: str = Query(min_length=1),
    directory_generation: int | None = Query(default=None, ge=0),
) -> dict[str, Any]:
    client_session = client_session_for_request(http_request)
    async with client_session.directory_switch_lock:
        current_repository, current_generation = repository_for_generation(
            client_session,
            directory_generation
        )
        try:
            image_path = current_repository.resolve_image(image_id)
            canonical_id = current_repository.image_id_for_path(image_path)
        except RepositoryError as exc:
            _raise_repository_http(exc)

        async with http_request.app.state.data_mutation_lock:
            try:
                document, revision = await asyncio.to_thread(
                    current_repository.save_annotation,
                    canonical_id,
                    request.annotations,
                    request.revision,
                )
            except RepositoryError as exc:
                _raise_repository_http(exc)

    return {
        "exists": True,
        "annotation": document.model_dump(mode="json"),
        "revision": revision,
        "directory_generation": current_generation,
    }
