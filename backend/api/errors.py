"""HTTP 错误映射与文件/ZIP 响应类。"""

from __future__ import annotations

from typing import BinaryIO, NoReturn

from fastapi import HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from starlette.types import Receive, Scope, Send

from backend.repositories.annotation_repository import (
    DeleteImageError,
    ImageNotFoundError,
    InvalidAnnotationFileError,
    InvalidImageIdError,
    RepositoryError,
    RevisionConflictError,
)
from backend.services.export import ExportArchive

class ImageSnapshotResponse(StreamingResponse):
    def __init__(
        self,
        snapshot: BinaryIO,
        size: int,
        media_type: str,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.snapshot = snapshot
        response_headers = {
            "Cache-Control": "no-cache",
            "Content-Length": str(size),
        }
        if headers:
            response_headers.update(headers)
        super().__init__(
            iter(lambda: snapshot.read(256 * 1024), b""),
            media_type=media_type,
            headers=response_headers,
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.snapshot.close()


class TemporaryZipResponse(FileResponse):
    """包括客户端断开/发送失败在内，都清理临时 ZIP 目录。"""

    def __init__(
        self,
        archive: ExportArchive,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.archive = archive
        response_headers = {"Cache-Control": "no-store"}
        if headers:
            response_headers.update(headers)
        super().__init__(
            archive.path,
            media_type="application/zip",
            filename=archive.filename,
            headers=response_headers,
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.archive.cleanup()


ExportFileResponse = TemporaryZipResponse

def _raise_repository_http(exc: RepositoryError) -> NoReturn:
    if isinstance(exc, InvalidImageIdError):
        status_code = 400
        code = "invalid_image_id"
    elif isinstance(exc, ImageNotFoundError):
        status_code = 404
        code = "image_not_found"
    elif isinstance(exc, InvalidAnnotationFileError):
        status_code = 422
        code = "invalid_annotation_file"
    elif isinstance(exc, RevisionConflictError):
        raise HTTPException(
            status_code=409,
            detail={
                "code": "revision_conflict",
                "message": str(exc),
                "current_revision": exc.current_revision,
            },
        ) from exc
    else:
        status_code = 500
        code = "repository_error"

    raise HTTPException(
        status_code=status_code,
        detail={"code": code, "message": str(exc)},
    ) from exc
