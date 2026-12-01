"""将所选原图打包为临时 ZIP，不含标注文件。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_STORED, ZipFile

from backend.services.export import ExportArchive
from backend.repositories.annotation_repository import (
    AnnotationRepository,
    ImageNotFoundError,
    InvalidImageIdError,
    RepositoryError,
)
from backend.services.watcher import DirectorySyncService


SKIP_MISSING = "已删除或不存在"
SKIP_NOT_READY = "仍在写入或尚未就绪"
SKIP_NOT_VALID = "仍在写入或未通过完整性检查"
SKIP_LIST_NAME = "未包含的文件.txt"


class ImageChangedDuringDownloadError(RepositoryError):
    def __init__(self) -> None:
        super().__init__("打包期间有图像发生变化，请重新下载。")


class NoDownloadableImagesError(RepositoryError):
    def __init__(self) -> None:
        super().__init__("所选图像均已删除或仍在写入，暂无可下载的图像。")


@dataclass
class DownloadCandidate:
    image_id: str
    path: Path
    size: int


@dataclass
class ResolvedDownloadSelection:
    candidates: list[DownloadCandidate]
    skipped: list[tuple[str, str]]


@dataclass
class DownloadArchiveResult:
    archive: ExportArchive
    packed_count: int
    skipped_count: int


def resolve_download_selection(
    repository: AnnotationRepository,
    directory_sync: DirectorySyncService,
    image_ids: list[str],
) -> ResolvedDownloadSelection:
    """按请求顺序解析并去重；非法路径立即抛出，不创建任何临时目录。"""
    snapshot = directory_sync.ready_snapshot()
    seen: set[str] = set()
    candidates: list[DownloadCandidate] = []
    skipped: list[tuple[str, str]] = []
    for raw_id in image_ids:
        try:
            path = repository.resolve_image(raw_id)
        except InvalidImageIdError:
            raise
        except ImageNotFoundError:
            skipped.append(
                (repository._normalize_id(raw_id).as_posix(), SKIP_MISSING)
            )
            continue
        canonical_id = repository.image_id_for_path(path)
        if canonical_id in seen:
            continue
        seen.add(canonical_id)
        record = snapshot.get(canonical_id)
        if record is None or record.path != path:
            skipped.append((canonical_id, SKIP_NOT_READY))
            continue
        candidates.append(
            DownloadCandidate(canonical_id, path, record.stamp.size)
        )
    return ResolvedDownloadSelection(candidates, skipped)


def _write_skip_list(path: Path, skipped: list[tuple[str, str]]) -> None:
    lines = "".join(f"{image_id}\t{reason}\n" for image_id, reason in skipped)
    path.write_bytes(b"\xef\xbb\xbf" + lines.encode("utf-8"))


def create_download_archive(
    repository: AnnotationRepository,
    directory_sync: DirectorySyncService,
    candidates: list[DownloadCandidate],
    skipped: list[tuple[str, str]],
) -> DownloadArchiveResult:
    temporary = TemporaryDirectory(prefix="annotation-download-")
    temporary_path = Path(temporary.name)
    archive_path = temporary_path / "download.zip"
    packed: list[str] = []
    try:
        with ZipFile(archive_path, "w", compression=ZIP_STORED) as archive:
            for candidate in candidates:
                with repository.mutation_lock:
                    try:
                        path = repository.resolve_image(candidate.image_id)
                    except ImageNotFoundError:
                        skipped.append((candidate.image_id, SKIP_MISSING))
                        continue
                    if not directory_sync.is_ready(candidate.image_id):
                        skipped.append((candidate.image_id, SKIP_NOT_VALID))
                        continue
                    before = DirectorySyncService._read_record(
                        path, repository.data_dir
                    )
                    if before is None:
                        skipped.append((candidate.image_id, SKIP_NOT_VALID))
                        continue
                    archive.write(path, arcname=candidate.image_id)
                    after = DirectorySyncService._read_record(
                        path, repository.data_dir
                    )
                    if after is None or after.stamp != before.stamp:
                        raise ImageChangedDuringDownloadError()
                    packed.append(candidate.image_id)
            if not packed:
                raise NoDownloadableImagesError()
            if skipped:
                skip_path = temporary_path / SKIP_LIST_NAME
                _write_skip_list(skip_path, skipped)
                archive.write(skip_path, arcname=SKIP_LIST_NAME)
        folder_name = repository.data_dir.name or "图像"
        filename = f"{folder_name}_{len(packed)}张.zip"
        return DownloadArchiveResult(
            ExportArchive(archive_path, filename, temporary),
            packed_count=len(packed),
            skipped_count=len(skipped),
        )
    except BaseException:
        temporary.cleanup()
        raise
