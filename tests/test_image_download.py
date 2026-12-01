from __future__ import annotations

import asyncio
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote, quote
from zipfile import ZIP_STORED, ZipFile

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

from fastapi.testclient import TestClient
from PIL import Image

from backend.core.constants import MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_IMAGES
from backend.services.image_download import (
    SKIP_LIST_NAME,
    create_download_archive,
    resolve_download_selection,
)
from backend import create_app
from backend.api.errors import TemporaryZipResponse
from backend.repositories.annotation_repository import AnnotationRepository


DOWNLOAD_HEADER = {"X-Requested-With": "annotation-ui"}


def make_image(path: Path, *, color: tuple[int, int, int] = (210, 130, 40)) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (8, 6), color).save(path)


def write_truncated_jpeg(path: Path) -> None:
    make_image(path)
    path.write_bytes(path.read_bytes()[:-2])


class ImageDownloadTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "当前 文件夹"
        self.root.mkdir()

    def client(self) -> TestClient:
        return TestClient(
            create_app(self.root, allowed_data_roots=(self.root.parent,))
        )

    def download(
        self,
        client: TestClient,
        image_ids: list[str],
        *,
        generation: int = 0,
        headers: dict[str, str] | None = DOWNLOAD_HEADER,
    ):
        return client.post(
            "/api/v1/images/download",
            params={"directory_generation": generation},
            headers=headers or {},
            json={"image_ids": image_ids},
        )

    def get_image(
        self,
        client: TestClient,
        image_id: str,
        *,
        download: bool | None = None,
        generation: int = 0,
    ):
        params: dict[str, object] = {
            "image_id": image_id,
            "directory_generation": generation,
        }
        if download is not None:
            params["download"] = download
        return client.get("/api/v1/image", params=params)

    def test_single_download_returns_original_bytes_and_encoded_filename(self) -> None:
        image_id = "子目录/同名.jpg"
        make_image(self.root / image_id)
        with self.client() as client:
            response = self.get_image(client, image_id, download=True)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, (self.root / image_id).read_bytes())
        disposition = response.headers["content-disposition"]
        self.assertIn("filename*=utf-8''", disposition)
        encoded = disposition.split("filename*=utf-8''", 1)[1]
        self.assertEqual(unquote(encoded), "同名.jpg")
        self.assertEqual(encoded, quote("同名.jpg"))
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_single_image_without_download_keeps_original_headers(self) -> None:
        make_image(self.root / "a.jpg")
        with self.client() as client:
            response = self.get_image(client, "a.jpg")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("content-disposition", response.headers)
        self.assertEqual(response.headers["cache-control"], "no-cache")
        self.assertEqual(response.content, (self.root / "a.jpg").read_bytes())

    def test_single_download_rejects_stale_generation_traversal_and_truncated(self) -> None:
        make_image(self.root / "ok.jpg")
        write_truncated_jpeg(self.root / "truncated.jpg")
        with self.client() as client:
            stale = self.get_image(client, "ok.jpg", download=True, generation=1)
            self.assertEqual(stale.status_code, 409)
            self.assertEqual(stale.json()["detail"]["code"], "data_directory_changed")

            invalid = self.get_image(client, "../a.jpg", download=True)
            self.assertEqual(invalid.status_code, 400)
            self.assertEqual(invalid.json()["detail"]["code"], "invalid_image_id")

            truncated = self.get_image(client, "truncated.jpg", download=True)
            self.assertEqual(truncated.status_code, 425)
            self.assertEqual(truncated.json()["detail"]["code"], "image_not_ready")

    def test_batch_zip_preserves_subtree_and_stored_bytes(self) -> None:
        names = ("子目录/同名.jpg", "另一个目录/同名.jpg", "a.png")
        colors = ((10, 20, 30), (40, 50, 60), (70, 80, 90))
        for name, color in zip(names, colors):
            make_image(self.root / name, color=color)

        generated = []

        def capture(*args, **kwargs):
            result = create_download_archive(*args, **kwargs)
            generated.append(result)
            return result

        with self.client() as client, patch(
            "backend.api.download.create_download_archive", side_effect=capture
        ):
            response = self.download(client, list(names))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["content-type"], "application/zip")
        self.assertEqual(response.headers["x-download-count"], "3")
        self.assertEqual(response.headers["x-download-skipped"], "0")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertIn("当前 文件夹_3张.zip", unquote(response.headers["content-disposition"]))
        self.assertTrue(generated)
        self.assertFalse(generated[0].archive.path.parent.exists())

        with ZipFile(io.BytesIO(response.content)) as archive:
            self.assertEqual(set(archive.namelist()), set(names))
            self.assertNotIn(SKIP_LIST_NAME, archive.namelist())
            for name in names:
                info = archive.getinfo(name)
                self.assertEqual(info.compress_type, ZIP_STORED)
                self.assertEqual(archive.read(name), (self.root / name).read_bytes())

    def test_batch_partial_skip_includes_reason_list(self) -> None:
        make_image(self.root / "ok.jpg")
        write_truncated_jpeg(self.root / "truncated.jpg")
        with self.client() as client:
            response = self.download(
                client, ["ok.jpg", "missing.jpg", "truncated.jpg"]
            )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["x-download-count"], "1")
        self.assertEqual(response.headers["x-download-skipped"], "2")
        self.assertIn("当前 文件夹_1张.zip", unquote(response.headers["content-disposition"]))
        with ZipFile(io.BytesIO(response.content)) as archive:
            self.assertEqual(
                set(archive.namelist()), {"ok.jpg", SKIP_LIST_NAME}
            )
            self.assertEqual(archive.read("ok.jpg"), (self.root / "ok.jpg").read_bytes())
            skip_text = archive.read(SKIP_LIST_NAME)
            self.assertTrue(skip_text.startswith(b"\xef\xbb\xbf"))
            lines = skip_text.decode("utf-8-sig").splitlines()
            self.assertEqual(len(lines), 2)
            reasons = dict(line.split("\t", 1) for line in lines)
            self.assertEqual(reasons["missing.jpg"], "已删除或不存在")
            self.assertEqual(reasons["truncated.jpg"], "仍在写入或未通过完整性检查")

    def test_batch_all_unavailable_returns_404(self) -> None:
        write_truncated_jpeg(self.root / "truncated.jpg")
        with self.client() as client:
            response = self.download(client, ["missing.jpg", "truncated.jpg"])
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["detail"]["code"], "no_downloadable_images")
        self.assertEqual(
            response.json()["detail"]["message"],
            "所选图像均已删除或仍在写入，暂无可下载的图像。",
        )

    def test_illegal_id_returns_400_without_creating_temp_directory(self) -> None:
        make_image(self.root / "ok.jpg")
        created: list[Path] = []
        real_temporary = tempfile.TemporaryDirectory

        def temporary(*args, **kwargs):
            directory = real_temporary(*args, **kwargs)
            created.append(Path(directory.name))
            return directory

        illegal_ids = ("../a.jpg", "/a.jpg", "C:/a.jpg")
        with self.client() as client, patch(
            "backend.services.image_download.TemporaryDirectory", side_effect=temporary
        ):
            for image_id in illegal_ids:
                with self.subTest(image_id=image_id):
                    response = self.download(client, ["ok.jpg", image_id])
                    self.assertEqual(response.status_code, 400, response.text)
                    self.assertEqual(
                        response.json()["detail"]["code"], "invalid_image_id"
                    )
        self.assertEqual(created, [])

    def test_missing_requested_with_header_is_forbidden(self) -> None:
        make_image(self.root / "a.jpg")
        with self.client() as client:
            response = self.download(client, ["a.jpg"], headers={})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["detail"]["code"], "download_forbidden")
        self.assertEqual(
            response.json()["detail"]["message"],
            "图像只能由标注页面下载。",
        )

    def test_empty_and_oversized_id_lists_return_422(self) -> None:
        make_image(self.root / "a.jpg")
        with self.client() as client:
            empty = self.download(client, [])
            self.assertEqual(empty.status_code, 422)
            too_many = self.download(
                client, [f"item_{index}.jpg" for index in range(2001)]
            )
            self.assertEqual(too_many.status_code, 422)
        self.assertEqual(MAX_DOWNLOAD_IMAGES, 2000)

    def test_total_size_over_limit_returns_413(self) -> None:
        make_image(self.root / "a.jpg")
        make_image(self.root / "b.jpg")
        with self.client() as client, patch(
            "backend.api.download.MAX_DOWNLOAD_BYTES", 1
        ):
            response = self.download(client, ["a.jpg", "b.jpg"])
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["detail"]["code"], "download_too_large")
        self.assertEqual(
            response.json()["detail"]["message"],
            "所选图像合计超过 2 GB，请减少选择后重试。",
        )

    def test_stale_generation_returns_409(self) -> None:
        make_image(self.root / "a.jpg")
        with self.client() as client:
            response = self.download(client, ["a.jpg"], generation=1)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["detail"]["code"], "data_directory_changed")

    def test_backslash_and_slash_are_the_same_image(self) -> None:
        make_image(self.root / "子目录" / "a.jpg")
        with self.client() as client:
            response = self.download(client, ["子目录/a.jpg", "子目录\\a.jpg"])
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["x-download-count"], "1")
        self.assertEqual(response.headers["x-download-skipped"], "0")
        with ZipFile(io.BytesIO(response.content)) as archive:
            self.assertEqual(archive.namelist(), ["子目录/a.jpg"])
            self.assertEqual(
                archive.read("子目录/a.jpg"),
                (self.root / "子目录" / "a.jpg").read_bytes(),
            )

    def test_original_changes_during_pack_returns_409_and_cleans_temp(self) -> None:
        image = self.root / "变化.jpg"
        make_image(image)
        created: list[Path] = []
        real_temporary = tempfile.TemporaryDirectory
        original_write = ZipFile.write

        def temporary(*args, **kwargs):
            directory = real_temporary(*args, **kwargs)
            created.append(Path(directory.name))
            return directory

        def changed_write(archive, filename, *args, **kwargs):
            result = original_write(archive, filename, *args, **kwargs)
            if Path(filename) == image:
                with image.open("ab") as stream:
                    stream.write(b"changed")
            return result

        with self.client() as client, patch(
            "backend.services.image_download.TemporaryDirectory", side_effect=temporary
        ), patch.object(ZipFile, "write", changed_write):
            response = self.download(client, ["变化.jpg"])
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(
            response.json()["detail"]["code"], "image_changed_during_download"
        )
        self.assertEqual(
            response.json()["detail"]["message"],
            "打包期间有图像发生变化，请重新下载。",
        )
        self.assertTrue(created)
        self.assertTrue(all(not path.exists() for path in created))

    def test_response_send_failure_cleans_archive(self) -> None:
        make_image(self.root / "a.jpg")
        with self.client() as client:
            client.get("/api/v1/config")
            session = next(iter(client.app.state.client_sessions.values()))
            directory_sync = session.directory_sync
            repository = AnnotationRepository(self.root)
            selection = resolve_download_selection(
                repository, directory_sync, ["a.jpg"]
            )
            result = create_download_archive(
                repository, directory_sync, selection.candidates, selection.skipped
            )
        archive = result.archive
        response = TemporaryZipResponse(
            archive,
            headers={
                "X-Download-Count": str(result.packed_count),
                "X-Download-Skipped": str(result.skipped_count),
            },
        )

        async def receive():
            return {"type": "http.disconnect"}

        async def send(message):
            raise ConnectionError("client left")

        with self.assertRaises(ConnectionError):
            asyncio.run(
                response(
                    {"type": "http", "method": "GET", "headers": []},
                    receive,
                    send,
                )
            )
        self.assertFalse(archive.path.parent.exists())

    def test_config_includes_download_limits(self) -> None:
        with self.client() as client:
            response = client.get("/api/v1/config")
        self.assertEqual(response.status_code, 200, response.text)
        limits = response.json()["download_limits"]
        self.assertEqual(
            limits,
            {
                "max_images": MAX_DOWNLOAD_IMAGES,
                "max_bytes": MAX_DOWNLOAD_BYTES,
            },
        )
        self.assertEqual(MAX_DOWNLOAD_IMAGES, 2000)
        self.assertEqual(MAX_DOWNLOAD_BYTES, 2 * 1024 ** 3)


if __name__ == "__main__":
    unittest.main()
