"""请求内获取会话与仓库的依赖。"""

from __future__ import annotations

from fastapi import HTTPException, Request

from backend.api.session import ClientDirectorySession
from backend.repositories.annotation_repository import AnnotationRepository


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
