"""原图打包下载 API。"""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Header, HTTPException, Query, Request

from backend.api.deps import client_session_for_request, repository_for_generation
from backend.api.errors import TemporaryZipResponse, _raise_repository_http
from backend.core.constants import MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_IMAGES
from backend.repositories.annotation_repository import InvalidImageIdError
from backend.schemas.download import DownloadImagesRequest
from backend.services.image_download import (
    ImageChangedDuringDownloadError,
    NoDownloadableImagesError,
    create_download_archive,
    resolve_download_selection,
)

router = APIRouter()

@router.post("/images/download")
async def download_images(
    http_request: Request,
    body: DownloadImagesRequest,
    directory_generation: int = Query(ge=0),
    x_requested_with: str | None = Header(default=None),
) -> TemporaryZipResponse:
    if x_requested_with != "annotation-ui":
        raise HTTPException(
            status_code=403,
            detail={
                "code": "download_forbidden",
                "message": "图像只能由标注页面下载。",
            },
        )

    client_session = client_session_for_request(http_request)
    current_repository, current_generation = repository_for_generation(
        client_session,
        directory_generation,
    )
    directory_sync = client_session.directory_sync
    try:
        selection = await asyncio.to_thread(
            resolve_download_selection,
            current_repository,
            directory_sync,
            body.image_ids,
        )
    except InvalidImageIdError as exc:
        _raise_repository_http(exc)

    total_bytes = sum(item.size for item in selection.candidates)
    if total_bytes > MAX_DOWNLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail={
                "code": "download_too_large",
                "message": "所选图像合计超过 2 GB，请减少选择后重试。",
            },
        )

    skipped = list(selection.skipped)
    semaphore = asyncio.Semaphore(2)
    validated = [False] * len(selection.candidates)

    async def validate_candidate(index: int, candidate) -> None:
        async with semaphore:
            validated[index] = await directory_sync.validate_image(
                candidate.image_id
            )

    if selection.candidates:
        await asyncio.gather(
            *(
                validate_candidate(index, candidate)
                for index, candidate in enumerate(selection.candidates)
            )
        )

    packable = []
    for candidate, ok in zip(selection.candidates, validated):
        if ok:
            packable.append(candidate)
        else:
            skipped.append(
                (candidate.image_id, "仍在写入或未通过完整性检查")
            )

    if not packable:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "no_downloadable_images",
                "message": "所选图像均已删除或仍在写入，暂无可下载的图像。",
            },
        )

    try:
        result = await asyncio.to_thread(
            create_download_archive,
            current_repository,
            directory_sync,
            packable,
            skipped,
        )
    except NoDownloadableImagesError as exc:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "no_downloadable_images",
                "message": str(exc),
            },
        ) from exc
    except ImageChangedDuringDownloadError as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "image_changed_during_download",
                "message": str(exc),
            },
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail={
                "code": "download_failed",
                "message": f"下载失败：{exc}",
            },
        ) from exc

    try:
        repository_for_generation(client_session, current_generation)
    except HTTPException:
        result.archive.cleanup()
        raise

    return TemporaryZipResponse(
        result.archive,
        headers={
            "X-Download-Count": str(result.packed_count),
            "X-Download-Skipped": str(result.skipped_count),
        },
    )
