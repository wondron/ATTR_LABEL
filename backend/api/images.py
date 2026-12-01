"""图像列表、预览、事件流与删除。"""

from __future__ import annotations

import asyncio
import json
import mimetypes
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, BinaryIO, Literal
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from tempfile import SpooledTemporaryFile

from backend.api.deps import client_session_for_request, repository_for_generation
from backend.api.errors import ImageSnapshotResponse, _raise_repository_http
from backend.repositories.annotation_repository import (
    AnnotationRepository,
    DeleteImageError,
    ImageNotFoundError,
    InvalidImageIdError,
    RepositoryError,
)
from backend.services.watcher import DirectoryChange, DirectorySyncService, FileStamp, ImageRecord

router = APIRouter()

def _matches_stamp(metadata: os.stat_result, stamp: FileStamp, *, compare_ctime: bool = True) -> bool:
    return (
        metadata.st_size == stamp.size
        and metadata.st_mtime_ns == stamp.mtime_ns
        and (not compare_ctime or metadata.st_ctime_ns == stamp.ctime_ns)
        and metadata.st_ino == stamp.inode
    )


def _ready_image_paths(snapshot: dict[str, ImageRecord]) -> list[Path]:
    """复用路径索引并检查文件元数据，不读取或解码图片内容。"""
    paths = []
    for record in snapshot.values():
        try:
            metadata = record.path.stat()
        except OSError:
            continue
        if _matches_stamp(metadata, record.stamp):
            paths.append(record.path)
    return paths


def _image_not_ready() -> HTTPException:
    return HTTPException(
        status_code=425,
        detail={"code": "image_not_ready", "message": "照片仍在写入或尚未通过完整性检查，请稍后重试。"},
        headers={"Retry-After": "1", "Cache-Control": "no-store"},
    )


def _copy_image_snapshot(record: ImageRecord) -> BinaryIO:
    """固定一次已验证的图片内容，避免响应发送时原文件被覆盖造成破图。"""
    snapshot = SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b")
    try:
        if not _matches_stamp(record.path.stat(), record.stamp):
            raise _image_not_ready()
        with record.path.open("rb") as source:
            # Windows path.stat/fstat can report different ctime meanings;
            # retain full path checks and check descriptor identity/size/mtime.
            if not _matches_stamp(os.fstat(source.fileno()), record.stamp, compare_ctime=os.name != "nt"):
                raise _image_not_ready()
            shutil.copyfileobj(source, snapshot, length=256 * 1024)
            if not _matches_stamp(os.fstat(source.fileno()), record.stamp, compare_ctime=os.name != "nt"):
                raise _image_not_ready()
        if not _matches_stamp(record.path.stat(), record.stamp):
            raise _image_not_ready()
        snapshot.seek(0)
        return snapshot
    except BaseException:
        snapshot.close()
        raise

@router.get("/images")
async def get_images(
    http_request: Request,
    status: Literal["all", "labeled", "unlabeled", "invalid"] = "all",
    search: str = "",
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100000, ge=1, le=100000),
    directory_generation: int | None = Query(default=None, ge=0),
) -> JSONResponse:
    client_session = client_session_for_request(http_request)
    current_repository, current_generation = repository_for_generation(
        client_session,
        directory_generation
    )
    records = list(client_session.directory_sync.ready_snapshot().values())

    try:
        # 索引后被覆盖或删除的图像由 list_indexed_images 跳过，等待索引刷新。
        all_items = await asyncio.to_thread(
            current_repository.list_indexed_images, records
        )
    except RepositoryError as exc:
        _raise_repository_http(exc)

    summary = {
        "total": len(all_items),
        "labeled": sum(bool(item["annotation_exists"]) for item in all_items),
        "unlabeled": sum(not item["annotation_exists"] for item in all_items),
        "invalid": sum(item["annotation_valid"] is False for item in all_items),
    }

    filtered = all_items
    if status == "labeled":
        filtered = [item for item in filtered if item["annotation_exists"]]
    elif status == "unlabeled":
        filtered = [item for item in filtered if not item["annotation_exists"]]
    elif status == "invalid":
        filtered = [item for item in filtered if item["annotation_valid"] is False]

    normalized_search = search.strip().casefold()
    if normalized_search:
        filtered = [
            item
            for item in filtered
            if normalized_search in item["image_id"].casefold()
        ]

    total_filtered = len(filtered)
    generation_query = f"&directory_generation={current_generation}"
    # Listed rows are shared cache entries; add the URL to copies.
    page = [
        {
            **item,
            "image_url": "/api/v1/image?image_id="
            + quote(item["image_id"], safe="")
            + generation_query,
        }
        for item in filtered[offset : offset + limit]
    ]

    return JSONResponse({
        "items": page,
        "offset": offset,
        "limit": limit,
        "filtered_total": total_filtered,
        "summary": summary,
        "directory_generation": current_generation,
    })

@router.get("/image-events")
async def get_image_events(
    request: Request,
    directory_generation: int = Query(ge=0),
) -> StreamingResponse:
    """Stream settled image-directory changes for the selected directory."""

    client_session = client_session_for_request(request)
    _, current_generation = repository_for_generation(
        client_session,
        directory_generation,
    )
    # Captured together with the generation: a later folder switch sets
    # this event, which ends the stream with "directory-changed".
    directory_sync = client_session.directory_sync
    directory_changed = client_session.directory_changed

    def encode_event(
        event_name: str,
        payload: dict[str, Any],
        event_id: int | None = None,
    ) -> str:
        lines: list[str] = []
        if event_id is not None:
            lines.append(f"id: {event_id}")
        lines.append(f"event: {event_name}")
        lines.append(
            "data: "
            + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        )
        return "\n".join(lines) + "\n\n"

    async def stream_events() -> AsyncIterator[str]:
        client_session.active_streams += 1
        client_session.touch()
        subscriber_id, event_queue = directory_sync.subscribe(
            directory_sync.generation
        )
        shutdown_waiter = asyncio.create_task(request.app.state.shutdown_requested.wait())
        switch_waiter = asyncio.create_task(directory_changed.wait())
        change_waiter: asyncio.Task[DirectoryChange] | None = None
        try:
            yield "retry: 2000\n" + encode_event(
                "ready",
                {
                    "type": "ready",
                    "sequence": directory_sync.current_sequence,
                    "directory_generation": current_generation,
                },
            )
            while not request.app.state.shutdown_requested.is_set():
                if directory_changed.is_set():
                    yield encode_event(
                        "directory-changed",
                        {
                            "type": "directory-changed",
                            "sequence": directory_sync.current_sequence,
                            "directory_generation": current_generation,
                            "current_directory_generation": (
                                client_session.directory_generation
                            ),
                        },
                    )
                    break
                change_waiter = asyncio.create_task(event_queue.get())
                done, _ = await asyncio.wait(
                    (change_waiter, shutdown_waiter, switch_waiter),
                    timeout=15.0,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if shutdown_waiter in done:
                    break
                if switch_waiter in done and change_waiter not in done:
                    change_waiter.cancel()
                    await asyncio.gather(change_waiter, return_exceptions=True)
                    change_waiter = None
                    continue
                if change_waiter not in done:
                    change_waiter.cancel()
                    await asyncio.gather(change_waiter, return_exceptions=True)
                    change_waiter = None
                    if await request.is_disconnected():
                        break
                    yield encode_event(
                        "heartbeat",
                        {
                            "type": "heartbeat",
                            "directory_generation": current_generation,
                            "timestamp": datetime.now(timezone.utc)
                            .isoformat(timespec="seconds")
                            .replace("+00:00", "Z"),
                        },
                    )
                    continue

                change = change_waiter.result()
                change_waiter = None
                event_name = {
                    "created": "image-created",
                    "modified": "image-modified",
                    "moved": "image-moved",
                    "deleted": "image-deleted",
                }.get(change.kind, change.kind)
                payload = change.as_dict()
                # The shared watcher runs at generation 0; clients compare
                # against the generation of their own folder selection.
                payload["directory_generation"] = current_generation
                yield encode_event(
                    event_name,
                    payload,
                    event_id=change.sequence,
                )
        finally:
            waiters: list[asyncio.Task[Any]] = [shutdown_waiter, switch_waiter]
            if change_waiter is not None:
                waiters.append(change_waiter)
            for waiter in waiters:
                waiter.cancel()
            try:
                await asyncio.gather(*waiters, return_exceptions=True)
            finally:
                directory_sync.unsubscribe(subscriber_id)
                client_session.active_streams -= 1
                client_session.touch()

    return StreamingResponse(
        stream_events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )

@router.delete("/image")
async def delete_image(
    http_request: Request,
    image_id: str = Query(min_length=1),
    directory_generation: int = Query(ge=0),
) -> dict[str, Any]:
    client_session = client_session_for_request(http_request)
    # 在锁内重新校验 generation，等待期间切换目录的请求不能继续删除。
    async with client_session.directory_switch_lock:
        current_repository, current_generation = repository_for_generation(
            client_session,
            directory_generation,
        )
        async with http_request.app.state.data_mutation_lock:
            try:
                result = await asyncio.to_thread(
                    current_repository.delete_image,
                    image_id,
                )
            except DeleteImageError as exc:
                status_code = {
                    "shared_annotation": 409,
                    "image_not_found": 404,
                }.get(exc.code, 500)
                raise HTTPException(
                    status_code=status_code,
                    detail={
                        "code": exc.code,
                        "message": str(exc),
                        **exc.state,
                        "directory_generation": current_generation,
                    },
                ) from exc
            except RepositoryError as exc:
                _raise_repository_http(exc)
            except OSError as exc:
                raise HTTPException(
                    status_code=500,
                    detail={
                        "code": "delete_failed",
                        "message": f"删除失败：{exc}",
                    },
                ) from exc
        return {**result, "directory_generation": current_generation}

@router.get("/image")
async def get_image(
    http_request: Request,
    image_id: str = Query(min_length=1),
    directory_generation: int | None = Query(default=None, ge=0),
    download: bool = Query(default=False),
) -> ImageSnapshotResponse:
    client_session = client_session_for_request(http_request)
    current_repository, current_generation = repository_for_generation(
        client_session,
        directory_generation,
    )
    directory_sync = client_session.directory_sync
    try:
        image_path = current_repository.resolve_image(image_id)
        canonical_id = current_repository.image_id_for_path(image_path)
    except RepositoryError as exc:
        _raise_repository_http(exc)

    record = directory_sync.ready_snapshot().get(canonical_id)
    if record is None or record.path != image_path:
        raise _image_not_ready()
    # 只有访问该图片时才读取内容，目录列表和统计只使用路径索引。
    if not await directory_sync.validate_image(canonical_id):
        raise _image_not_ready()
    try:
        snapshot = await asyncio.to_thread(_copy_image_snapshot, record)
    except FileNotFoundError as exc:
        raise _image_not_ready() from exc
    except OSError as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "image_unreadable", "message": f"暂时无法读取照片：{exc}"},
            headers={"Cache-Control": "no-store"},
        ) from exc
    try:
        repository_for_generation(client_session, current_generation)
    except HTTPException:
        snapshot.close()
        raise

    media_type, _ = mimetypes.guess_type(str(image_path))
    extra_headers = None
    if download:
        name = image_path.name
        quoted = quote(name)
        if quoted != name:
            disposition = f"attachment; filename*=utf-8''{quoted}"
        else:
            disposition = f'attachment; filename="{name}"'
        extra_headers = {
            "Content-Disposition": disposition,
            "Cache-Control": "no-store",
        }
    return ImageSnapshotResponse(
        snapshot,
        record.stamp.size,
        media_type or "application/octet-stream",
        headers=extra_headers,
    )
