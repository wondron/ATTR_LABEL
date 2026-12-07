"""客户端会话、共享目录注册表与会话中间件。"""

from __future__ import annotations

import asyncio
import secrets
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import FastAPI, Request
from fastapi.responses import Response

from backend.repositories.annotation_repository import AnnotationRepository
from backend.services.watcher import DirectorySyncService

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


async def resolve_client_session(
    application: FastAPI,
    session_id: str | None,
    *,
    create: bool,
    start: bool,
) -> tuple[ClientDirectorySession | None, bool]:
    created = False
    async with application.state.client_sessions_lock:
        client_session = (
            application.state.client_sessions.get(session_id) if session_id else None
        )
        if client_session is None and create:
            new_session_id = secrets.token_urlsafe(32)
            while new_session_id in application.state.client_sessions:
                new_session_id = secrets.token_urlsafe(32)
            client_session = ClientDirectorySession(
                session_id=new_session_id,
                registry=application.state.shared_directories,
                default_repository=application.state.repository,
            )
            application.state.client_sessions[new_session_id] = client_session
            created = True
        if client_session is not None:
            client_session.touch()

    if client_session is not None and start:
        await client_session.ensure_started()
    return client_session, created


async def reap_idle_client_sessions(application: FastAPI) -> None:
    while True:
        await asyncio.sleep(CLIENT_SESSION_REAP_INTERVAL_SECONDS)
        cutoff = time.monotonic() - CLIENT_SESSION_IDLE_SECONDS
        async with application.state.client_sessions_lock:
            expired = [
                (session_id, client_session)
                for session_id, client_session in application.state.client_sessions.items()
                if (
                    client_session.active_streams == 0
                    and client_session.last_seen < cutoff
                )
            ]
            for session_id, client_session in expired:
                if application.state.client_sessions.get(session_id) is client_session:
                    application.state.client_sessions.pop(session_id, None)
                    application.state.retired_client_sessions[session_id] = client_session
        if not expired:
            continue
        await asyncio.gather(
            *(session.stop() for _, session in expired),
            return_exceptions=True,
        )
        async with application.state.client_sessions_lock:
            for session_id, client_session in expired:
                if (
                    application.state.retired_client_sessions.get(session_id)
                    is client_session
                ):
                    application.state.retired_client_sessions.pop(session_id, None)


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    application.state.shutdown_requested.clear()
    initial_shared = await application.state.shared_directories.acquire(
        application.state.repository, application.state.directory_sync
    )
    session_reaper = asyncio.create_task(
        reap_idle_client_sessions(application),
        name="annotation-client-session-reaper",
    )
    try:
        yield
    finally:
        application.state.shutdown_requested.set()
        session_reaper.cancel()
        await asyncio.gather(session_reaper, return_exceptions=True)
        async with application.state.client_sessions_lock:
            sessions = (
                *application.state.client_sessions.values(),
                *application.state.retired_client_sessions.values(),
            )
            application.state.client_sessions.clear()
            application.state.retired_client_sessions.clear()
        if sessions:
            await asyncio.gather(
                *(session.stop() for session in sessions),
                return_exceptions=True,
            )
        await application.state.shared_directories.release(initial_shared)
        await application.state.shared_directories.close()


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
    # 资源监控只读监控记录，与标注目录无关
    is_monitor_api = path == "/api/v1/monitor"
    is_data_api = (
        path.startswith("/api/v1/")
        and not is_health_check
        and not is_plan_api
        and not is_monitor_api
    )
    should_create = path == "/" or is_data_api
    client_session, created = await resolve_client_session(
        request.app,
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
