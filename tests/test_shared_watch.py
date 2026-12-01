from __future__ import annotations

import asyncio
import json
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

import httpx
import uvicorn
from fastapi.testclient import TestClient
from PIL import Image

from backend.core.constants import MISSING_REVISION
from backend import create_app
from backend.api.session import CLIENT_SESSION_COOKIE
from backend.schemas.annotations import AnnotationValues
from backend.repositories.annotation_repository import AnnotationRepository
from backend.services.watcher import DirectorySyncService
from backend.server import AnnotationServer


def switch_directory(client: TestClient, path: Path, generation: int):
    return client.post(
        "/api/v1/data-directory/select",
        headers={"X-Requested-With": "annotation-ui"},
        json={"path": str(path), "directory_generation": generation},
    )


class SharedWatcherApiTests(unittest.TestCase):
    def test_browsers_on_one_folder_share_a_single_watcher(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            yesterday = root / "261126"
            today = root / "261127"
            for directory, name in ((yesterday, "a.jpg"), (today, "b.jpg")):
                directory.mkdir()
                Image.new("RGB", (8, 8), "red").save(directory / name)

            app = create_app(yesterday, allowed_data_roots=(root,))
            with TestClient(app) as client:
                client.get("/api/v1/config")
                session_a = client.cookies.get(CLIENT_SESSION_COOKIE)
                client.cookies.clear()
                client.get("/api/v1/config")
                session_b = client.cookies.get(CLIENT_SESSION_COOKIE)
                sessions = app.state.client_sessions
                initial_watcher = app.state.directory_sync
                self.assertIs(sessions[session_a].directory_sync, initial_watcher)
                self.assertIs(sessions[session_b].directory_sync, initial_watcher)

                def use(session_id: str) -> None:
                    client.cookies.clear()
                    client.cookies.set(CLIENT_SESSION_COOKIE, session_id)

                use(session_a)
                self.assertEqual(switch_directory(client, today, 0).status_code, 200)
                today_watcher = sessions[session_a].directory_sync
                self.assertIsNot(today_watcher, initial_watcher)
                self.assertEqual(
                    [item["image_id"] for item in client.get(
                        "/api/v1/images", params={"directory_generation": 1}
                    ).json()["items"]],
                    ["b.jpg"],
                )

                use(session_b)
                self.assertEqual(
                    [item["image_id"] for item in client.get(
                        "/api/v1/images", params={"directory_generation": 0}
                    ).json()["items"]],
                    ["a.jpg"],
                )
                self.assertEqual(switch_directory(client, today, 0).status_code, 200)
                self.assertIs(sessions[session_b].directory_sync, today_watcher)

                use(session_a)
                self.assertEqual(switch_directory(client, yesterday, 1).status_code, 200)
                self.assertIs(sessions[session_a].directory_sync, initial_watcher)
                self.assertTrue(today_watcher.initial_scan_complete)

                # The last browser leaving a folder stops its watcher.
                use(session_b)
                self.assertEqual(switch_directory(client, yesterday, 1).status_code, 200)
                self.assertFalse(today_watcher.initial_scan_complete)
                self.assertIsNone(today_watcher._root)
                self.assertTrue(initial_watcher.initial_scan_complete)


async def read_event(lines) -> tuple[str, dict]:
    event = None
    data = None
    async for line in lines:
        if line.startswith("event: "):
            event = line[len("event: "):]
        elif line.startswith("data: "):
            data = json.loads(line[len("data: "):])
        elif not line and event is not None:
            return event, data
    raise AssertionError("event stream ended")


class SharedWatcherStreamTests(unittest.IsolatedAsyncioTestCase):
    async def test_streams_carry_each_browsers_own_generation(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            yesterday = root / "261126"
            today = root / "261127"
            yesterday.mkdir()
            today.mkdir()
            application = create_app(
                yesterday, allowed_data_roots=(root,), wait_for_initial_scan=False
            )
            server = AnnotationServer(
                uvicorn.Config(
                    application, host="127.0.0.1", port=0, http="h11",
                    loop="asyncio", log_level="warning",
                )
            )
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                port = listener.getsockname()[1]
                serving = asyncio.create_task(server.serve(sockets=[listener]))
                try:
                    while not server.started:
                        self.assertFalse(serving.done(), "server stopped before listening")
                        await asyncio.sleep(0.01)
                    async with httpx.AsyncClient(
                        base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=10,
                    ) as client:
                        self.assertEqual((await client.get("/api/v1/config")).status_code, 200)
                        async with client.stream(
                            "GET", "/api/v1/image-events", params={"directory_generation": 0},
                        ) as old_stream:
                            old_lines = old_stream.aiter_lines()
                            self.assertEqual((await read_event(old_lines))[0], "ready")
                            switched = await client.post(
                                "/api/v1/data-directory/select",
                                headers={"X-Requested-With": "annotation-ui"},
                                json={"path": str(today), "directory_generation": 0},
                            )
                            self.assertEqual(switched.json()["directory_generation"], 1)
                            event, payload = await asyncio.wait_for(read_event(old_lines), 5)
                            self.assertEqual(event, "directory-changed")
                            self.assertEqual(payload["directory_generation"], 0)
                            self.assertEqual(payload["current_directory_generation"], 1)

                        async with client.stream(
                            "GET", "/api/v1/image-events", params={"directory_generation": 1},
                        ) as new_stream:
                            new_lines = new_stream.aiter_lines()
                            event, payload = await read_event(new_lines)
                            self.assertEqual((event, payload["directory_generation"]), ("ready", 1))
                            Image.new("RGB", (8, 8), "red").save(today / "新照片.jpg")
                            while event != "image-created":
                                event, payload = await asyncio.wait_for(read_event(new_lines), 8)
                            self.assertEqual(payload["image_id"], "新照片.jpg")
                            # The shared watcher runs at generation 0 internally.
                            self.assertEqual(payload["directory_generation"], 1)
                finally:
                    server.should_exit = True
                    await asyncio.wait_for(serving, timeout=10)


class IncrementalScanTests(unittest.TestCase):
    def test_only_changed_folders_are_read_again(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            archive = root / "261126"
            today = root / "261127"
            for directory, name in ((archive, "a.jpg"), (today, "b.jpg")):
                directory.mkdir()
                Image.new("RGB", (8, 8), "red").save(directory / name)
            scan = DirectorySyncService._scan_directory_incremental
            records, reused, listings = scan(root, {}, now=0.0, full=False, hot_seconds=5.0)
            self.assertEqual(set(records), {"261126/a.jpg", "261127/b.jpg"})
            self.assertEqual(reused, set())

            # Folders stay hot after a change and keep being read.
            _, reused, listings = scan(root, listings, now=1.0, full=False, hot_seconds=5.0)
            self.assertEqual(reused, set())

            reader = DirectorySyncService._scan_one_directory
            with patch.object(
                DirectorySyncService, "_scan_one_directory", wraps=reader
            ) as read:
                unchanged, reused, listings = scan(
                    root, listings, now=10.0, full=False, hot_seconds=5.0
                )
                read.assert_not_called()
            self.assertEqual(unchanged, records)
            self.assertEqual(reused, {root, archive, today})

            Image.new("RGB", (8, 8), "blue").save(today / "c.jpg")
            with patch.object(
                DirectorySyncService, "_scan_one_directory", wraps=reader
            ) as read:
                updated, reused, listings = scan(
                    root, listings, now=11.0, full=False, hot_seconds=5.0
                )
                read.assert_called_once_with(today, "261127/")
            self.assertIn("261127/c.jpg", updated)
            self.assertEqual(reused, {root, archive})

            with patch.object(
                DirectorySyncService, "_scan_one_directory", wraps=reader
            ) as read:
                scan(root, listings, now=100.0, full=True, hot_seconds=5.0)
                self.assertEqual(read.call_count, 3)


class IndexedListingTests(unittest.TestCase):
    def test_rows_are_reused_until_the_image_or_its_json_changes(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            picture = root / "a.jpg"
            Image.new("RGB", (8, 8), "red").save(picture)
            repository = AnnotationRepository(root)
            index = DirectorySyncService._scan_directory(root)

            first = repository.list_indexed_images(index.values())
            self.assertEqual([item["image_id"] for item in first], ["a.jpg"])
            self.assertFalse(first[0]["annotation_exists"])
            with patch.object(repository, "_list_item", wraps=repository._list_item) as build:
                second = repository.list_indexed_images(index.values())
                build.assert_not_called()
            self.assertIs(second[0], first[0])

            repository.save_annotation(
                "a.jpg", AnnotationValues(food_name="包子"), MISSING_REVISION
            )
            saved = repository.list_indexed_images(index.values())
            self.assertTrue(saved[0]["annotation_exists"])
            self.assertEqual(saved[0]["annotations"]["food_name"], "包子")

            # Rewritten after indexing: hidden until the watcher re-indexes it.
            Image.new("RGB", (16, 16), "blue").save(picture)
            self.assertEqual(repository.list_indexed_images(index.values()), [])
            refreshed = DirectorySyncService._scan_directory(root)
            self.assertEqual(
                [item["image_id"] for item in repository.list_indexed_images(refreshed.values())],
                ["a.jpg"],
            )


if __name__ == "__main__":
    unittest.main()
