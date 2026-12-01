"""FastAPI 应用工厂与本地标注 API。"""

from __future__ import annotations

import asyncio
import json
import mimetypes
import os
import secrets
import shutil
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from tempfile import SpooledTemporaryFile
from typing import Any, AsyncIterator, BinaryIO, Literal, NoReturn
from urllib.parse import quote

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    Response,
    StreamingResponse,
)
from fastapi.staticfiles import StaticFiles
from starlette.types import Receive, Scope, Send

from .config import (
    ACCESSORY_TYPES,
    ANNOTATION_VERSION,
    CONTAINER_TYPES,
    DEFAULT_DATA_DIR,
    FIELD_DEFINITIONS,
    MAX_DOWNLOAD_BYTES,
    MAX_DOWNLOAD_IMAGES,
    RACK_LEVELS,
    STATIC_DIR,
)
from .models import (
    DownloadImagesRequest,
    SaveAnnotationRequest,
    SelectDataDirectoryRequest,
    StatisticsScopeRequest,
)
from .export import ExportArchive, NoAnnotatedDataError, create_export_archive
from .image_download import (
    ImageChangedDuringDownloadError,
    NoDownloadableImagesError,
    create_download_archive,
    resolve_download_selection,
)
from .repository import (
    AnnotationRepository,
    DeleteImageError,
    ImageNotFoundError,
    InvalidAnnotationFileError,
    InvalidImageIdError,
    RepositoryError,
    RevisionConflictError,
)
from .statistics import build_attribute_statistics
from .shooting_plan import (
    SHOOTING_PLAN_LIMITS,
    ShootingPlanRequest,
    build_shooting_plan,
)
from .watcher import DirectoryChange, DirectorySyncService, FileStamp, ImageRecord


CLIENT_SESSION_COOKIE = "annotation_session_id"
CLIENT_SESSION_IDLE_SECONDS = 12 * 60 * 60
CLIENT_SESSION_REAP_INTERVAL_SECONDS = 5 * 60


@dataclass(slots=True, eq=False)
class SharedDirectory:
    """Repository caches and watcher shared by every session using one folder."""

    data_dir: Path
    repository: AnnotationRepository
    directory_sync: DirectorySyncService
    references: int = 0


class SharedDirectoryRegistry:
    """Run one directory watcher per folder, however many browsers use it.

    Each watcher keeps its own generation 0; per-browser directory generations
    live on ``ClientDirectorySession`` and never reach the shared watcher.
    """

    def __init__(self, *, wait_for_initial_scan: bool) -> None:
        self._wait_for_initial_scan = wait_for_initial_scan
        self._directories: dict[Path, SharedDirectory] = {}
        self._lock = asyncio.Lock()

    async def acquire(
        self,
        repository: AnnotationRepository,
        directory_sync: DirectorySyncService | None = None,
    ) -> SharedDirectory:
        """Return the running state for ``repository.data_dir``, starting it once."""
        async with self._lock:
            shared = self._directories.get(repository.data_dir)
            if shared is None:
                directory_sync = directory_sync or DirectorySyncService()
                await directory_sync.start(
                    repository.data_dir,
                    0,
                    wait_for_initial_scan=self._wait_for_initial_scan,
                )
                shared = SharedDirectory(repository.data_dir, repository, directory_sync)
                self._directories[repository.data_dir] = shared
            shared.references += 1
            return shared

    async def release(self, shared: SharedDirectory) -> None:
        async with self._lock:
            shared.references -= 1
            if shared.references > 0 or self._directories.get(shared.data_dir) is not shared:
                return
            del self._directories[shared.data_dir]
        await shared.directory_sync.stop()

    async def close(self) -> None:
        async with self._lock:
            remaining = list(self._directories.values())
            self._directories.clear()
        if remaining:
            await asyncio.gather(
                *(shared.directory_sync.stop() for shared in remaining),
                return_exceptions=True,
            )


@dataclass(slots=True, eq=False)
class ClientDirectorySession:
    """Directory selection owned by one browser session."""

    session_id: str
    registry: SharedDirectoryRegistry
    default_repository: AnnotationRepository
    shared: SharedDirectory | None = None
    directory_generation: int = 0
    directory_switch_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    start_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    # Set (and replaced) whenever this session switches folders, waking its
    # event streams so other tabs learn the old generation is stale.
    directory_changed: asyncio.Event = field(default_factory=asyncio.Event)
    active_streams: int = 0
    last_seen: float = field(default_factory=time.monotonic)

    @property
    def started(self) -> bool:
        return self.shared is not None

    @property
    def repository(self) -> AnnotationRepository:
        shared = self.shared
        return self.default_repository if shared is None else shared.repository

    @property
    def directory_sync(self) -> DirectorySyncService:
        shared = self.shared
        if shared is None:
            raise RuntimeError("browser session has not started watching a folder")
        return shared.directory_sync

    def touch(self) -> None:
        self.last_seen = time.monotonic()

    async def ensure_started(self) -> None:
        if self.shared is not None:
            return
        async with self.start_lock:
            if self.shared is None:
                self.shared = await self.registry.acquire(self.default_repository)

    async def switch_to(self, repository: AnnotationRepository, generation: int) -> None:
        """Watch ``repository``'s folder once its index is ready, then release the old one."""
        async with self.start_lock:
            previous = self.shared
            shared = await self.registry.acquire(repository)
            try:
                await shared.directory_sync.wait_for_initial_scan()
            except BaseException:
                await self.registry.release(shared)
                raise
            self.shared = shared
            self.directory_generation = generation
            changed, self.directory_changed = self.directory_changed, asyncio.Event()
            changed.set()
        if previous is not None:
            await self.registry.release(previous)

    async def stop(self) -> None:
        async with self.start_lock:
            shared, self.shared = self.shared, None
        if shared is not None:
            await self.registry.release(shared)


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


def _resolve_allowed_data_roots(values: list[str | Path]) -> tuple[Path, ...]:
    roots: list[Path] = []
    for raw_value in values:
        value = str(raw_value).strip()
        if not value:
            continue
        candidate = Path(value)
        if not candidate.is_absolute():
            raise ValueError(
                f"允许的数据根路径必须是绝对路径：{value}"
            )
        resolved = candidate.resolve(strict=True)
        if not resolved.is_dir():
            raise NotADirectoryError(f"允许的数据根路径不是文件夹：{resolved}")
        if not os.access(resolved, os.R_OK | os.X_OK):
            raise PermissionError(f"允许的数据根路径不可读取或进入：{resolved}")
        if resolved not in roots:
            roots.append(resolved)
    return tuple(roots)


def _configured_allowed_data_roots() -> tuple[Path, ...]:
    """读取可由网页切换到的数据根目录；空值由应用收紧到初始目录。"""
    raw = os.environ.get("LABEL_ALLOWED_DATA_ROOTS", "")
    return _resolve_allowed_data_roots(raw.split(os.pathsep))


def _path_is_within(candidate: Path, roots: tuple[Path, ...]) -> bool:
    return not roots or any(
        candidate == root or candidate.is_relative_to(root)
        for root in roots
    )


def _directory_display_name(path: Path) -> str:
    """生成适合文件夹选择器显示的名称，兼容 ``/`` 和盘符根目录。"""
    return path.name or path.as_posix()


def _containing_browse_root(
    candidate: Path,
    browse_roots: tuple[Path, ...],
) -> Path | None:
    """返回包含 candidate 的最具体浏览根目录。"""
    containing = (
        root
        for root in browse_roots
        if candidate == root or candidate.is_relative_to(root)
    )
    return max(containing, key=lambda root: len(root.parts), default=None)


def _directory_breadcrumbs(candidate: Path, root: Path) -> list[dict[str, str]]:
    """构造从允许根目录到当前目录的面包屑。"""
    relative = candidate.relative_to(root)
    paths = [root]
    current = root
    for part in relative.parts:
        current = current / part
        paths.append(current)
    return [
        {"name": _directory_display_name(path), "path": path.as_posix()}
        for path in paths
    ]


def _open_browse_directory(
    requested_path: str,
    browse_roots: tuple[Path, ...],
) -> tuple[Path, Path]:
    """解析并校验一个可浏览目录，所有权限判断均基于真实路径。"""
    raw_path = requested_path.strip()
    if not raw_path or any(ord(character) < 32 for character in raw_path):
        raise HTTPException(
            status_code=400,
            detail={
                "code": "invalid_data_directory_path",
                "message": "文件夹路径不能为空，也不能包含控制字符。",
            },
        )

    candidate = Path(raw_path)
    if not candidate.is_absolute():
        raise HTTPException(
            status_code=400,
            detail={
                "code": "absolute_path_required",
                "message": "请选择 Linux 服务器上的绝对目录路径（以 / 开头）。",
            },
        )

    try:
        resolved = candidate.resolve(strict=True)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "data_directory_not_found",
                "message": "所选文件夹不存在或已经被移除。",
            },
        ) from exc
    except NotADirectoryError as exc:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "not_a_data_directory",
                "message": "所选路径不是文件夹。",
            },
        ) from exc
    except PermissionError as exc:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "data_directory_unreadable",
                "message": "服务用户没有权限读取或进入所选文件夹。",
            },
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "invalid_data_directory",
                "message": f"无法打开所选文件夹：{exc}",
            },
        ) from exc

    if not resolved.is_dir():
        raise HTTPException(
            status_code=400,
            detail={
                "code": "not_a_data_directory",
                "message": "所选路径不是文件夹。",
            },
        )

    root = _containing_browse_root(resolved, browse_roots)
    if root is None:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "data_directory_not_allowed",
                "message": "该文件夹不在服务允许浏览的数据根目录内。",
                "allowed_data_roots": [
                    browse_root.as_posix() for browse_root in browse_roots
                ],
            },
        )

    if not os.access(resolved, os.R_OK | os.X_OK):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "data_directory_unreadable",
                "message": "服务用户没有权限读取或进入所选文件夹。",
            },
        )
    return resolved, root


def _list_browse_directories(
    directory: Path,
    browse_roots: tuple[Path, ...],
) -> list[dict[str, str]]:
    """仅列出安全、可进入且真实路径未越过允许根目录的直接子目录。"""
    directories: list[dict[str, str]] = []
    try:
        with os.scandir(directory) as entries:
            for entry in entries:
                try:
                    if not entry.is_dir(follow_symlinks=True):
                        continue
                    resolved = Path(entry.path).resolve(strict=True)
                    if _containing_browse_root(resolved, browse_roots) is None:
                        # 目录内指向允许范围外的软链接不能出现在选择器中。
                        continue
                    if not os.access(resolved, os.R_OK | os.X_OK):
                        continue
                    directories.append(
                        {"name": entry.name, "path": resolved.as_posix()}
                    )
                except (OSError, RuntimeError):
                    # 单个损坏、循环或无权限软链接不应影响其他目录的浏览。
                    continue
    except PermissionError as exc:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "data_directory_unreadable",
                "message": "服务用户没有权限列出所选文件夹。",
            },
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "invalid_data_directory",
                "message": f"无法列出所选文件夹：{exc}",
            },
        ) from exc

    return sorted(
        directories,
        key=lambda item: (item["name"].casefold(), item["path"]),
    )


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


def create_app(
    data_dir: str | Path | None = None,
    *,
    allowed_data_roots: tuple[str | Path, ...] | None = None,
    wait_for_initial_scan: bool = True,
    static_dir: str | Path | None = None,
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

    async def resolve_client_session(
        session_id: str | None,
        *,
        create: bool,
        start: bool,
    ) -> tuple[ClientDirectorySession | None, bool]:
        created = False
        async with client_sessions_lock:
            client_session = (
                client_sessions.get(session_id) if session_id else None
            )
            if client_session is None and create:
                new_session_id = secrets.token_urlsafe(32)
                while new_session_id in client_sessions:
                    new_session_id = secrets.token_urlsafe(32)
                client_session = ClientDirectorySession(
                    session_id=new_session_id,
                    registry=shared_directories,
                    default_repository=initial_repository,
                )
                client_sessions[new_session_id] = client_session
                created = True
            if client_session is not None:
                client_session.touch()

        if client_session is not None and start:
            await client_session.ensure_started()
        return client_session, created

    async def reap_idle_client_sessions() -> None:
        while True:
            await asyncio.sleep(CLIENT_SESSION_REAP_INTERVAL_SECONDS)
            cutoff = time.monotonic() - CLIENT_SESSION_IDLE_SECONDS
            async with client_sessions_lock:
                expired = [
                    (session_id, client_session)
                    for session_id, client_session in client_sessions.items()
                    if (
                        client_session.active_streams == 0
                        and client_session.last_seen < cutoff
                    )
                ]
                for session_id, client_session in expired:
                    if client_sessions.get(session_id) is client_session:
                        client_sessions.pop(session_id, None)
                        retired_client_sessions[session_id] = client_session
            if not expired:
                continue
            await asyncio.gather(
                *(session.stop() for _, session in expired),
                return_exceptions=True,
            )
            async with client_sessions_lock:
                for session_id, client_session in expired:
                    if (
                        retired_client_sessions.get(session_id)
                        is client_session
                    ):
                        retired_client_sessions.pop(session_id, None)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        shutdown_requested.clear()
        initial_shared = await shared_directories.acquire(
            initial_repository, health_directory_sync
        )
        session_reaper = asyncio.create_task(
            reap_idle_client_sessions(),
            name="annotation-client-session-reaper",
        )
        try:
            yield
        finally:
            shutdown_requested.set()
            session_reaper.cancel()
            await asyncio.gather(session_reaper, return_exceptions=True)
            async with client_sessions_lock:
                sessions = (
                    *client_sessions.values(),
                    *retired_client_sessions.values(),
                )
                client_sessions.clear()
                retired_client_sessions.clear()
            if sessions:
                await asyncio.gather(
                    *(session.stop() for session in sessions),
                    return_exceptions=True,
                )
            await shared_directories.release(initial_shared)
            await shared_directories.close()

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
    app.state.data_mutation_lock = asyncio.Lock()

    @app.middleware("http")
    async def bind_client_directory_session(
        request: Request,
        call_next: Any,
    ) -> Response:
        path = request.url.path
        is_health_check = path == "/api/v1/health"
        is_plan_api = (
            path == "/api/v1/shooting-plan"
            or path.startswith("/api/v1/shooting-plan/")
        )
        is_data_api = (
            path.startswith("/api/v1/")
            and not is_health_check
            and not is_plan_api
        )
        should_create = path == "/" or is_data_api
        client_session, created = await resolve_client_session(
            request.cookies.get(CLIENT_SESSION_COOKIE),
            create=should_create,
            start=is_data_api or is_health_check,
        )
        if client_session is not None:
            request.state.client_directory_session = client_session

        response = await call_next(request)
        if created and client_session is not None:
            response.set_cookie(
                CLIENT_SESSION_COOKIE,
                client_session.session_id,
                httponly=True,
                samesite="lax",
                secure=request.url.scheme == "https",
                path="/",
            )
        return response

    @app.middleware("http")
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
            or path.startswith("/static/")
            or path.startswith("/api/v1/shooting-plan")
            or path == "/api/v1/data-directories"
        ):
            response.headers["Cache-Control"] = "no-store, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response

    def client_session_for_request(request: Request) -> ClientDirectorySession:
        return request.state.client_directory_session

    def repository_for_generation(
        client_session: ClientDirectorySession,
        requested_generation: int | None,
    ) -> tuple[AnnotationRepository, int]:
        current_generation = client_session.directory_generation
        current_repository = client_session.repository
        if requested_generation != current_generation:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "data_directory_changed",
                    "message": (
                        "数据目录已在其他页面中切换。当前页面不会继续读取或保存，"
                        "请重新选择文件夹或刷新页面。"
                    ),
                    "current_directory_generation": current_generation,
                    "data_dir": current_repository.data_dir.as_posix(),
                },
            )
        return current_repository, current_generation

    @app.get("/api/v1/config")
    async def get_config(http_request: Request) -> dict[str, Any]:
        client_session = client_session_for_request(http_request)
        current_repository = client_session.repository
        current_generation = client_session.directory_generation
        return {
            "annotation_version": ANNOTATION_VERSION,
            "data_dir": current_repository.data_dir.as_posix(),
            "allowed_data_roots": [
                root.as_posix() for root in effective_allowed_roots
            ],
            "directory_generation": current_generation,
            "fields": list(FIELD_DEFINITIONS),
            "download_limits": {
                "max_images": MAX_DOWNLOAD_IMAGES,
                "max_bytes": MAX_DOWNLOAD_BYTES,
            },
        }

    @app.get("/api/v1/shooting-plan/config")
    async def get_shooting_plan_config() -> dict[str, Any]:
        return {
            "containers": list(CONTAINER_TYPES),
            "accessories": list(ACCESSORY_TYPES),
            "rack_levels": [int(level) for level in RACK_LEVELS if level.isdigit()],
            "limits": SHOOTING_PLAN_LIMITS,
        }

    @app.post("/api/v1/shooting-plan")
    def generate_shooting_plan(plan: ShootingPlanRequest) -> dict[str, Any]:
        # FastAPI runs this synchronous CPU task outside the event loop, so
        # generating a large plan does not block image browsing or live updates.
        try:
            return build_shooting_plan(plan)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail={"code": "invalid_shooting_plan", "message": str(exc)},
            ) from exc

    @app.get("/api/v1/data-directories")
    async def browse_data_directories(
        http_request: Request,
        path: str | None = Query(default=None, max_length=4096),
        directory_generation: int = Query(ge=0),
        x_requested_with: str | None = Header(default=None),
    ) -> dict[str, Any]:
        """为网页文件夹选择器返回服务器上的直接子目录。"""
        if x_requested_with != "annotation-ui":
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "directory_browse_forbidden",
                    "message": "服务器文件夹只能由标注页面浏览。",
                },
            )

        client_session = client_session_for_request(http_request)
        current_repository, current_generation = repository_for_generation(
            client_session,
            directory_generation
        )
        browse_roots = effective_allowed_roots
        root_items = [
            {
                "name": _directory_display_name(root),
                "path": root.as_posix(),
            }
            for root in browse_roots
        ]

        if path is None or not path.strip():
            return {
                "mode": "roots",
                "current_path": None,
                "parent_path": None,
                "breadcrumbs": [],
                "directories": root_items,
                "allowed_data_roots": [
                    root.as_posix() for root in browse_roots
                ],
                "directory_generation": current_generation,
            }

        directory, browse_root = await asyncio.to_thread(
            _open_browse_directory,
            path,
            browse_roots,
        )
        directories = await asyncio.to_thread(
            _list_browse_directories,
            directory,
            browse_roots,
        )
        parent_path = (
            directory.parent.as_posix()
            if directory != browse_root
            else None
        )
        return {
            "mode": "directory",
            "current_path": directory.as_posix(),
            "parent_path": parent_path,
            "breadcrumbs": _directory_breadcrumbs(directory, browse_root),
            "directories": directories,
            "allowed_data_roots": [root.as_posix() for root in browse_roots],
            "directory_generation": current_generation,
        }

    @app.post("/api/v1/data-directory/select")
    async def select_data_directory(
        http_request: Request,
        request: SelectDataDirectoryRequest | None = None,
        x_requested_with: str | None = Header(default=None),
    ) -> dict[str, Any]:
        client_session = client_session_for_request(http_request)
        if x_requested_with != "annotation-ui":
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "directory_switch_forbidden",
                    "message": "数据目录只能由标注页面切换。",
                },
            )
        if request is None:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "frontend_version_mismatch",
                    "message": (
                        "浏览器仍在使用旧版页面资源。请按 Ctrl+F5 强制刷新后，"
                        "重新点击“切换文件夹”。"
                    ),
                },
            )
        if client_session.directory_switch_lock.locked():
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "directory_switch_busy",
                    "message": "另一个数据目录切换正在进行，请稍后重试。",
                },
            )
        async with client_session.directory_switch_lock:
            current_repository = client_session.repository
            current_generation = client_session.directory_generation
            if request.directory_generation != current_generation:
                raise HTTPException(
                    status_code=409,
                    detail={
                        "code": "data_directory_changed",
                        "message": (
                            "数据目录已在其他页面中切换，请刷新当前页面后重试。"
                        ),
                        "current_directory_generation": current_generation,
                        "data_dir": current_repository.data_dir.as_posix(),
                    },
                )

            requested_path = Path(request.path)
            if not requested_path.is_absolute():
                raise HTTPException(
                    status_code=400,
                    detail={
                        "code": "absolute_path_required",
                        "message": "请输入 Linux 服务器上的绝对目录路径（以 / 开头）。",
                    },
                )

            try:
                candidate = await asyncio.to_thread(
                    AnnotationRepository.open_existing, requested_path
                )
                if not _path_is_within(
                    candidate.data_dir, effective_allowed_roots
                ):
                    raise HTTPException(
                        status_code=403,
                        detail={
                            "code": "data_directory_not_allowed",
                            "message": (
                                "该目录不在服务允许切换的数据根目录内。"
                            ),
                            "allowed_data_roots": [
                                root.as_posix()
                                for root in effective_allowed_roots
                            ],
                        },
                    )
            except HTTPException:
                raise
            except (OSError, TypeError, ValueError) as exc:
                raise HTTPException(
                    status_code=400,
                    detail={
                        "code": "invalid_data_directory",
                        "message": f"无法使用所选文件夹：{exc}",
                    },
                ) from exc

            changed = candidate.data_dir != current_repository.data_dir
            if changed:
                await client_session.switch_to(candidate, current_generation + 1)
            return {
                "status": "selected",
                "changed": changed,
                "data_dir": candidate.data_dir.as_posix(),
                "directory_generation": client_session.directory_generation,
            }

    @app.get("/api/v1/images")
    async def get_images(
        http_request: Request,
        status: Literal["all", "labeled", "unlabeled", "invalid"] = "all",
        search: str = "",
        offset: int = Query(default=0, ge=0),
        limit: int = Query(default=100000, ge=1, le=100000),
        directory_generation: int | None = Query(default=None, ge=0),
    ) -> Response:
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

    @app.get("/api/v1/image-events")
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
            shutdown_waiter = asyncio.create_task(shutdown_requested.wait())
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
                while not shutdown_requested.is_set():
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

    @app.get("/api/v1/statistics")
    async def get_statistics(
        http_request: Request,
        directory_generation: int | None = Query(default=None, ge=0),
    ) -> dict[str, Any]:
        return await statistics_for_scope(http_request, directory_generation)

    @app.post("/api/v1/statistics")
    async def get_filtered_statistics(
        http_request: Request,
        scope: StatisticsScopeRequest,
        directory_generation: int = Query(ge=0),
    ) -> dict[str, Any]:
        return await statistics_for_scope(
            http_request, directory_generation, scope.image_ids
        )

    @app.get("/api/v1/export")
    async def export_annotations(
        http_request: Request,
        directory_generation: int = Query(ge=0),
    ) -> FileResponse:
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

    @app.delete("/api/v1/image")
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
            async with app.state.data_mutation_lock:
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

    @app.post("/api/v1/images/download")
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

    @app.get("/api/v1/image")
    async def get_image(
        http_request: Request,
        image_id: str = Query(min_length=1),
        directory_generation: int | None = Query(default=None, ge=0),
        download: bool = Query(default=False),
    ) -> StreamingResponse:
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

    @app.get("/api/v1/annotation")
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

    @app.put("/api/v1/annotation")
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

            async with app.state.data_mutation_lock:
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

    @app.get("/api/v1/health")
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
            current_repository = initial_repository
            current_generation = 0
            directory_sync = health_directory_sync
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

    def missing_frontend_page() -> HTMLResponse:
        return HTMLResponse(
            (
                "<!DOCTYPE html><html lang=\"zh-CN\"><head>"
                "<meta charset=\"utf-8\"><title>前端尚未构建</title></head><body>"
                "<p>前端尚未构建，请在服务器上运行 ./build_frontend.sh 后刷新页面。</p>"
                "</body></html>"
            ),
            status_code=503,
        )

    def frontend_page(filename: str) -> Response:
        page_path = resolved_static_dir / filename
        if page_path.is_file():
            return FileResponse(page_path, media_type="text/html")
        return missing_frontend_page()

    @app.get("/shooting-plan", include_in_schema=False, response_model=None)
    async def shooting_plan_page() -> Response:
        return frontend_page("shooting-plan.html")

    @app.get("/", include_in_schema=False, response_model=None)
    async def index() -> Response:
        return frontend_page("index.html")

    app.mount(
        "/static",
        StaticFiles(directory=str(resolved_static_dir), check_dir=False),
        name="static",
    )
    return app
