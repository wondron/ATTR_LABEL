"""数据目录浏览与切换。"""

from __future__ import annotations

import asyncio
import os
import shutil
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException, Query, Request

from backend.api.deps import client_session_for_request, repository_for_generation
from backend.api.errors import _raise_repository_http
from backend.repositories.annotation_repository import (
    AnnotationRepository,
    RepositoryError,
)
from backend.schemas.directories import SelectDataDirectoryRequest

router = APIRouter()

# 提示里只给服务所在系统的写法。
_PATH_EXAMPLE = r"D:\label" if os.name == "nt" else "/data/label"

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
                "message": f"请选择服务器上的绝对目录路径，例如 {_PATH_EXAMPLE}。",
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

@router.get("/data-directories")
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
    browse_roots = http_request.app.state.allowed_data_roots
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

@router.post("/data-directory/select")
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
                    "message": f"请输入服务器上的绝对目录路径，例如 {_PATH_EXAMPLE}。",
                },
            )

        try:
            candidate = await asyncio.to_thread(
                AnnotationRepository.open_existing, requested_path
            )
            if not _path_is_within(
                candidate.data_dir, http_request.app.state.allowed_data_roots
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
                            for root in http_request.app.state.allowed_data_roots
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
