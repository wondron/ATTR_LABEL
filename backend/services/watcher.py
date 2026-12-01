"""Real-time image-directory monitoring with asyncio-safe event delivery.

``watchdog`` is used as a low-latency accelerator when it is available.  A
periodic snapshot reconciliation task always remains active so the application
also works on network filesystems, with an unavailable watchdog installation,
or after an operating-system watcher drops an event.

Reconciliation is incremental: each pass stats every directory once and only
re-reads the entries of directories that changed recently (normally the
folder a camera is writing into).  A complete pass still runs periodically to
catch in-place rewrites that do not touch the directory's own timestamps.
"""

from __future__ import annotations

import asyncio
import logging
import math
import os
import stat
import time
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

from PIL import Image

from backend.core.constants import IMAGE_SUFFIXES

try:  # The polling fallback deliberately keeps the application usable.
    from watchdog.events import FileSystemEventHandler
    from watchdog.observers import Observer
except (ImportError, OSError):  # pragma: no cover - depends on host packages.
    FileSystemEventHandler = object  # type: ignore[assignment,misc]
    Observer = None  # type: ignore[assignment,misc]


LOGGER = logging.getLogger(__name__)

# Seconds between reconciliation passes; LABEL_WATCH_INTERVAL overrides it.
DEFAULT_WATCH_INTERVAL_SECONDS = 2.0
# Every directory's entries are re-read at least this often.
FULL_RECONCILE_INTERVAL_SECONDS = 60.0
# A directory whose contents changed keeps being re-read for this long, which
# covers coarse filesystem timestamps and cameras finishing a file in place.
HOT_DIRECTORY_SECONDS = 30.0


def configured_watch_interval(
    default: float = DEFAULT_WATCH_INTERVAL_SECONDS,
) -> float:
    """Return the reconciliation interval from ``LABEL_WATCH_INTERVAL``."""
    raw = os.environ.get("LABEL_WATCH_INTERVAL", "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        value = math.nan
    if not math.isfinite(value) or value <= 0:
        LOGGER.warning("Ignoring invalid LABEL_WATCH_INTERVAL=%r", raw)
        return default
    return value


def _name_suffix(name: str) -> str:
    """``PurePath(name).suffix.lower()`` without building a path object."""
    index = name.rfind(".")
    return name[index:].lower() if 0 < index < len(name) - 1 else ""


@dataclass(frozen=True, slots=True)
class FileStamp:
    """Cheap fingerprint used to coalesce duplicate filesystem events."""

    size: int
    mtime_ns: int
    ctime_ns: int
    inode: int


@dataclass(frozen=True, slots=True)
class ImageRecord:
    image_id: str
    path: Path
    stamp: FileStamp


@dataclass(frozen=True, slots=True)
class _DirectoryListing:
    """One directory's entries, reused while the directory stays unchanged."""

    stamp: tuple[int, int, int]
    files: tuple[tuple[str, ImageRecord], ...]
    subdirectories: tuple[tuple[Path, str], ...]
    hot_until: float


@dataclass(frozen=True, slots=True)
class RawWatchEvent:
    kind: str
    generation: int
    src_path: Path | None = None
    dest_path: Path | None = None


@dataclass(frozen=True, slots=True)
class DirectoryChange:
    """A serialisable event delivered to connected SSE subscribers."""

    sequence: int
    kind: str
    directory_generation: int
    image_id: str | None = None
    old_image_id: str | None = None
    details: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "type": self.kind,
            "sequence": self.sequence,
            "directory_generation": self.directory_generation,
        }
        if self.image_id is not None:
            payload["image_id"] = self.image_id
        if self.old_image_id is not None:
            payload["old_image_id"] = self.old_image_id
        payload.update(self.details)
        return payload


class _WatchdogEventHandler(FileSystemEventHandler):  # type: ignore[misc]
    """Tiny thread-side adapter; all real work stays on the asyncio loop."""

    def __init__(
        self,
        service: DirectorySyncService,
        generation: int,
    ) -> None:
        super().__init__()
        self._service = service
        self._generation = generation

    def on_created(self, event: Any) -> None:
        if not event.is_directory:
            self._service.submit_from_thread(
                RawWatchEvent("created", self._generation, Path(event.src_path))
            )

    def on_modified(self, event: Any) -> None:
        if not event.is_directory:
            self._service.submit_from_thread(
                RawWatchEvent("modified", self._generation, Path(event.src_path))
            )

    def on_deleted(self, event: Any) -> None:
        if not event.is_directory:
            self._service.submit_from_thread(
                RawWatchEvent("deleted", self._generation, Path(event.src_path))
            )

    def on_moved(self, event: Any) -> None:
        if not event.is_directory:
            self._service.submit_from_thread(
                RawWatchEvent(
                    "moved",
                    self._generation,
                    Path(event.src_path),
                    Path(event.dest_path),
                )
            )


class DirectorySyncService:
    """Watch one recursive image tree and fan changes out to SSE clients.

    Directory scans only collect paths and filesystem metadata. Image contents
    are validated on demand when a user requests an individual image.
    """

    def __init__(
        self,
        *,
        debounce_seconds: float = 0.06,
        stability_interval: float = 0.12,
        stable_samples: int = 2,
        stability_timeout: float = 10.0,
        observer_reconcile_interval: float | None = None,
        fallback_poll_interval: float | None = None,
        full_reconcile_interval: float = FULL_RECONCILE_INTERVAL_SECONDS,
        hot_directory_seconds: float = HOT_DIRECTORY_SECONDS,
        raw_queue_size: int = 4096,
        subscriber_queue_size: int = 256,
    ) -> None:
        self._debounce_seconds = max(0.0, debounce_seconds)
        self._stability_interval = max(0.05, stability_interval)
        self._stable_samples = max(2, stable_samples)
        self._stability_timeout = max(
            self._stability_interval * self._stable_samples,
            stability_timeout,
        )
        interval = configured_watch_interval()
        if observer_reconcile_interval is None:
            observer_reconcile_interval = interval
        if fallback_poll_interval is None:
            fallback_poll_interval = interval
        self._observer_reconcile_interval = max(1.0, observer_reconcile_interval)
        self._fallback_poll_interval = max(0.25, fallback_poll_interval)
        self._full_reconcile_interval = max(
            self._observer_reconcile_interval, full_reconcile_interval
        )
        self._hot_directory_seconds = max(0.0, hot_directory_seconds)
        self._listings: dict[Path, _DirectoryListing] = {}
        self._raw_queue_size = max(32, raw_queue_size)
        self._subscriber_queue_size = max(8, subscriber_queue_size)

        self._loop: asyncio.AbstractEventLoop | None = None
        self._raw_queue: asyncio.Queue[RawWatchEvent] | None = None
        self._root: Path | None = None
        self._generation = 0
        self._running = False
        self._observer: Any | None = None
        self._consumer_task: asyncio.Task[None] | None = None
        self._prime_task: asyncio.Task[None] | None = None
        self._reconcile_task: asyncio.Task[None] | None = None
        self._pending_tasks: dict[str, asyncio.Task[None]] = {}
        self._pending_events: dict[str, RawWatchEvent] = {}
        self._known: dict[str, ImageRecord] = {}
        self._validation_cache: dict[str, tuple[FileStamp, bool, float]] = {}
        self._validation_slots = asyncio.Semaphore(4)
        self._subscribers: dict[
            int, tuple[int, asyncio.Queue[DirectoryChange]]
        ] = {}
        self._next_subscriber_id = 0
        self._sequence = 0
        self._initial_scan_complete = False
        self._control_lock = asyncio.Lock()

    @property
    def current_sequence(self) -> int:
        return self._sequence

    @property
    def generation(self) -> int:
        return self._generation

    @property
    def initial_scan_complete(self) -> bool:
        return self._initial_scan_complete

    async def wait_for_initial_scan(self) -> None:
        """Wait for a background initial scan started by ``start``."""
        task = self._prime_task
        if task is not None and not task.done():
            await asyncio.shield(task)

    def ready_snapshot(
        self, generation: int | None = None,
    ) -> dict[str, ImageRecord]:
        """Return indexed metadata, keyed by the original image IDs.

        Listing code must compare these stamps with its current disk scan;
        an already published image may since have been replaced or deleted.
        Use ``validate_image`` before serving an individual image response.
        """
        if generation is not None and generation != self._generation:
            return {}
        return {record.image_id: record for record in self._known.values()}

    def is_ready(self, image_id: str, generation: int | None = None) -> bool:
        """Check that a file still matches its indexed metadata on disk."""
        if generation is not None and generation != self._generation:
            return False
        root = self._root
        previous = self._known.get(self._id_key(image_id))
        if root is None or previous is None:
            return False
        current = self._read_record(previous.path, root)
        return (
            root == self._root
            and (generation is None or generation == self._generation)
            and self._known.get(self._id_key(image_id)) == previous
            and current is not None
            and current.stamp == previous.stamp
        )

    async def validate_image(
        self, image_id: str, generation: int | None = None,
    ) -> bool:
        """Read and validate only the requested image, rejecting stale results."""
        expected_generation = self._generation if generation is None else generation
        if expected_generation != self._generation:
            return False
        root = self._root
        key = self._id_key(image_id)
        record = self._known.get(key)
        if root is None or record is None:
            return False
        current = await asyncio.to_thread(self._read_record, record.path, root)
        if (
            root != self._root
            or expected_generation != self._generation
            or self._known.get(key) != record
            or current != record
        ):
            return False
        if not await self._validate_record(record, root):
            return False
        current = await asyncio.to_thread(self._read_record, record.path, root)
        return (
            root == self._root
            and expected_generation == self._generation
            and self._known.get(key) == record
            and current == record
        )

    @property
    def observer_active(self) -> bool:
        observer = self._observer
        if observer is None:
            return False
        try:
            return bool(observer.is_alive())
        except Exception:  # pragma: no cover - defensive third-party boundary.
            return False

    async def start(
        self,
        data_dir: str | Path,
        generation: int,
        *,
        wait_for_initial_scan: bool = True,
    ) -> None:
        async with self._control_lock:
            if self._running:
                return
            self._running = True
            self._loop = asyncio.get_running_loop()
            self._raw_queue = asyncio.Queue(maxsize=self._raw_queue_size)
            self._root = Path(data_dir).resolve()
            self._generation = generation
            self._known = {}
            self._listings = {}
            self._validation_cache.clear()
            self._initial_scan_complete = False
            self._consumer_task = asyncio.create_task(
                self._consume_events(), name="annotation-directory-events"
            )
            await self._start_observer()
            if wait_for_initial_scan:
                await self._prime_directory()
                self._initial_scan_complete = True
                self._publish("resync", details={"reason": "initial_scan_complete"})
            else:
                root, current_generation = self._root, self._generation
                self._prime_task = asyncio.create_task(
                    self._run_initial_scan(root, current_generation),
                    name="annotation-directory-initial-scan",
                )
            self._reconcile_task = asyncio.create_task(
                self._reconcile_loop(), name="annotation-directory-reconcile"
            )

    async def stop(self) -> None:
        async with self._control_lock:
            if not self._running:
                return
            self._running = False
            self._root = None
            self._initial_scan_complete = False
            pending = list(self._pending_tasks.values())
            background = [
                task
                for task in (
                    self._consumer_task,
                    self._prime_task,
                    self._reconcile_task,
                )
                if task is not None
            ]
            self._consumer_task = None
            self._prime_task = None
            self._reconcile_task = None
            for task in (*pending, *background):
                task.cancel()
            await self._stop_observer()
            if pending or background:
                await asyncio.gather(
                    *pending, *background,
                    return_exceptions=True,
                )
            self._pending_tasks.clear()
            self._pending_events.clear()
            self._raw_queue = None
            self._loop = None
            self._known.clear()
            self._listings = {}
            self._validation_cache.clear()

    async def switch_directory(
        self,
        data_dir: str | Path,
        generation: int,
    ) -> None:
        """Replace the watched tree and invalidate events from the old tree."""

        async with self._control_lock:
            old_generation = self._generation
            if self._running and generation != old_generation:
                self._publish(
                    "directory-changed",
                    generation=old_generation,
                    details={"current_directory_generation": generation},
                )

            # Change this before stopping Observer so late callbacks are stale.
            self._generation = generation
            # Requests using the new generation must never see the old tree
            # while stopping its observer yields control to the event loop.
            self._root = None
            self._known.clear()
            self._listings = {}
            self._validation_cache.clear()
            self._initial_scan_complete = False
            scan_tasks = [
                task
                for task in (self._prime_task, self._reconcile_task)
                if task is not None
            ]
            self._prime_task = None
            self._reconcile_task = None
            pending = list(self._pending_tasks.values())
            for task in (*scan_tasks, *pending):
                task.cancel()
            await self._stop_observer()
            if scan_tasks or pending:
                await asyncio.gather(
                    *scan_tasks, *pending, return_exceptions=True
                )
            self._pending_tasks.clear()
            self._pending_events.clear()
            self._drain_raw_queue()

            self._root = Path(data_dir).resolve()
            self._known = {}
            self._listings = {}
            self._validation_cache.clear()
            if self._running:
                await self._start_observer()
                root, current_generation = self._root, self._generation
                self._prime_task = asyncio.create_task(
                    self._run_initial_scan(root, current_generation),
                    name="annotation-directory-initial-scan",
                )
                self._reconcile_task = asyncio.create_task(
                    self._reconcile_loop(), name="annotation-directory-reconcile"
                )
                await asyncio.shield(self._prime_task)

    async def _run_initial_scan(
        self,
        root: Path | None,
        generation: int,
    ) -> None:
        task = asyncio.current_task()
        try:
            await self._prime_directory()
        except asyncio.CancelledError:
            raise
        except Exception:
            LOGGER.exception("Initial image directory scan failed")
            if self._running and root == self._root and generation == self._generation:
                self._publish("resync", details={"reason": "initial_scan_error"})
        else:
            if (
                self._running
                and root == self._root
                and generation == self._generation
                and task is self._prime_task
            ):
                self._initial_scan_complete = True
                self._publish("resync", details={"reason": "initial_scan_complete"})

    async def _prime_directory(self) -> None:
        """Index an existing tree in one metadata-only traversal."""
        root, generation = self._root, self._generation
        if root is None:
            return
        initial = await asyncio.to_thread(self._scan_directory, root)
        if (
            initial is None
            or not self._running
            or generation != self._generation
            or root != self._root
        ):
            return
        for key, record in initial.items():
            # A filesystem event may have indexed a newer version while the
            # scan was running in its worker thread.
            if key not in self._known:
                self._known[key] = record

    def subscribe(
        self, generation: int
    ) -> tuple[int, asyncio.Queue[DirectoryChange]]:
        self._next_subscriber_id += 1
        queue: asyncio.Queue[DirectoryChange] = asyncio.Queue(
            maxsize=self._subscriber_queue_size
        )
        token = self._next_subscriber_id
        self._subscribers[token] = (generation, queue)
        return token, queue

    def unsubscribe(self, token: int) -> None:
        self._subscribers.pop(token, None)

    def submit_from_thread(self, event: RawWatchEvent) -> None:
        """Safely bridge a watchdog Observer callback onto the event loop."""

        loop = self._loop
        if loop is None or loop.is_closed() or not self._running:
            return
        try:
            loop.call_soon_threadsafe(self._put_raw_event, event)
        except RuntimeError:
            # Shutdown may close the loop between the checks and the callback.
            return

    def _put_raw_event(self, event: RawWatchEvent) -> None:
        if not self._running or event.generation != self._generation:
            return
        if not self._event_has_supported_image(event):
            return
        queue = self._raw_queue
        if queue is None:
            return
        try:
            queue.put_nowait(event)
        except asyncio.QueueFull:
            self._drain_raw_queue()
            self._publish("resync", details={"reason": "watch_queue_overflow"})
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:  # pragma: no cover - queue was just drained.
                pass

    def _drain_raw_queue(self) -> None:
        queue = self._raw_queue
        if queue is None:
            return
        while True:
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                break

    def _event_has_supported_image(self, event: RawWatchEvent) -> bool:
        return any(
            path is not None and path.suffix.lower() in IMAGE_SUFFIXES
            for path in (event.src_path, event.dest_path)
        )

    async def _consume_events(self) -> None:
        try:
            while self._running:
                queue = self._raw_queue
                if queue is None:
                    return
                event = await queue.get()
                if event.generation != self._generation:
                    continue
                key = self._event_key(event)
                if key is None:
                    continue
                previous = self._pending_events.get(key)
                if previous is not None:
                    event = self._merge_events(previous, event)
                self._pending_events[key] = event
                previous_task = self._pending_tasks.get(key)
                if (
                    previous_task is not None
                    and not previous_task.done()
                    and (event.kind in {"created", "modified"} or previous == event)
                ):
                    # Probes already observe changing stamps. Restarting them
                    # for every camera write or reconciliation scan can starve
                    # an image indefinitely and adds unnecessary latency.
                    continue
                if previous_task is not None:
                    previous_task.cancel()
                task = asyncio.create_task(
                    self._debounced_process(key, event),
                    name="annotation-image-settle",
                )
                self._pending_tasks[key] = task
                task.add_done_callback(
                    lambda completed, event_key=key: self._pending_done(
                        event_key, completed
                    )
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            LOGGER.exception("Image directory event consumer failed")
            if self._running:
                self._publish("resync", details={"reason": "consumer_error"})

    def _pending_done(self, key: str, completed: asyncio.Task[None]) -> None:
        if self._pending_tasks.get(key) is completed:
            self._pending_tasks.pop(key, None)
            self._pending_events.pop(key, None)
        if not completed.cancelled():
            try:
                completed.exception()
            except (asyncio.CancelledError, Exception):
                # _debounced_process logs recoverable failures itself.
                pass

    def _event_key(self, event: RawWatchEvent) -> str | None:
        path = event.dest_path if event.kind == "moved" else event.src_path
        if path is None:
            return None
        return os.path.normcase(os.path.abspath(os.fspath(path)))

    @staticmethod
    def _merge_events(previous: RawWatchEvent, current: RawWatchEvent) -> RawWatchEvent:
        # Preserve the most informative event across create/modify bursts.
        if previous.kind in {"created", "moved"} and current.kind in {"created", "modified"}:
            return previous
        if previous.kind == "deleted" and current.kind in {"created", "modified"}:
            return RawWatchEvent(
                "modified",
                current.generation,
                current.src_path,
                current.dest_path,
            )
        return current

    async def _debounced_process(self, key: str, event: RawWatchEvent) -> None:
        try:
            if event.kind != "deleted":
                await asyncio.sleep(self._debounce_seconds)
            if not self._running or event.generation != self._generation:
                return
            event = self._pending_events.get(key, event)
            await self._process_event(event)
        except asyncio.CancelledError:
            raise
        except Exception:
            LOGGER.exception("Failed to process image event for %s", key)
            if event.generation == self._generation:
                self._publish("resync", details={"reason": "event_processing_error"})

    async def _process_event(self, event: RawWatchEvent) -> None:
        if event.kind == "deleted":
            if event.src_path is not None:
                self._handle_deleted(event.src_path)
            return
        if event.kind == "moved":
            await self._handle_moved(event)
            return
        if event.src_path is not None:
            await self._handle_created_or_modified(event.src_path)

    async def _handle_created_or_modified(self, path: Path) -> None:
        record = await self._wait_until_stable(path)
        if record is None:
            return
        key = self._id_key(record.image_id)
        previous = self._known.get(key)
        if previous is not None and previous.stamp == record.stamp:
            return
        self._known[key] = record
        self._publish(
            "created" if previous is None else "modified",
            image_id=record.image_id,
        )

    def _handle_deleted(self, path: Path) -> None:
        image_id = self._lexical_image_id(path)
        if image_id is None:
            return
        previous = self._known.pop(self._id_key(image_id), None)
        self._validation_cache.pop(self._id_key(image_id), None)
        if previous is not None:
            self._publish("deleted", image_id=previous.image_id)

    async def _handle_moved(self, event: RawWatchEvent) -> None:
        if event.src_path is None or event.dest_path is None:
            return
        old_id = self._lexical_image_id(event.src_path)
        destination_supported = event.dest_path.suffix.lower() in IMAGE_SUFFIXES
        if not destination_supported:
            if old_id is not None:
                self._handle_deleted(event.src_path)
            return

        record = await self._wait_until_stable(event.dest_path)
        if record is None:
            if old_id is not None:
                self._handle_deleted(event.src_path)
            return
        new_key = self._id_key(record.image_id)
        if old_id is None:
            previous = self._known.get(new_key)
            if previous is None or previous.stamp != record.stamp:
                self._known[new_key] = record
                self._publish(
                    "created" if previous is None else "modified",
                    image_id=record.image_id,
                )
            return

        old_key = self._id_key(old_id)
        previous = self._known.pop(old_key, None)
        destination_previous = self._known.get(new_key)
        self._known[new_key] = record
        if old_key == new_key:
            if previous is None or previous.stamp != record.stamp:
                self._publish("modified", image_id=record.image_id)
        elif previous is not None:
            self._publish(
                "moved",
                image_id=record.image_id,
                old_image_id=previous.image_id,
            )
        elif destination_previous is None or destination_previous.stamp != record.stamp:
            self._publish("created", image_id=record.image_id)

    async def _wait_until_stable(self, path: Path) -> ImageRecord | None:
        deadline = asyncio.get_running_loop().time() + self._stability_timeout
        previous: ImageRecord | None = None
        equal_samples = 1
        while self._running and asyncio.get_running_loop().time() < deadline:
            generation = self._generation
            root = self._root
            if root is None:
                return None
            record = await asyncio.to_thread(self._read_record, path, root)
            if generation != self._generation or root != self._root:
                return None
            if record is None:
                return None
            if previous is not None and previous.stamp == record.stamp:
                equal_samples += 1
                if equal_samples >= self._stable_samples:
                    return record
            else:
                previous = record
                equal_samples = 1
            await asyncio.sleep(self._stability_interval)
        LOGGER.warning("Image did not become stable before timeout: %s", path)
        return None

    async def _validate_record(self, record: ImageRecord, root: Path) -> bool:
        key = self._id_key(record.image_id)
        generation = self._generation
        loop = asyncio.get_running_loop()
        async with self._validation_slots:
            cached = self._validation_cache.get(key)
            if cached is not None and cached[0] == record.stamp:
                # Retry failures occasionally: a sharing violation can clear
                # without changing metadata. Never repeatedly decode a large
                # incomplete image on repeated image requests.
                if cached[1] or loop.time() - cached[2] < 2.0:
                    current = await asyncio.to_thread(self._read_record, record.path, root)
                    return cached[1] and current is not None and current.stamp == record.stamp
            valid = await asyncio.to_thread(self._contents_complete, record, root)
            if root == self._root and generation == self._generation:
                self._validation_cache[key] = (record.stamp, valid, loop.time())
            return valid

    @classmethod
    def _contents_complete(cls, record: ImageRecord, root: Path) -> bool:
        """Validate the entire image, including all frames, off the event loop."""
        try:
            before = cls._read_record(record.path, root)
            if before is None or before.stamp != record.stamp:
                return False
            # verify() checks container checksums where supported. JPEG verify
            # alone only reads headers, so load() is essential for paused writes
            # with a complete header but truncated pixel data or a missing EOI.
            with Image.open(record.path) as candidate:
                image_format = candidate.format
                candidate.verify()
            # Pillow can accept PNGs missing the last IEND checksum bytes and
            # GIFs missing their trailer, even with strict pixel decoding.
            # Require the container's closing marker before serving them.
            trailer = {
                "JPEG": b"\xff\xd9",
                "PNG": b"\x00\x00\x00\x00IEND\xaeB\x60\x82",
                "GIF": b";",
            }.get(image_format)
            if trailer is not None:
                with record.path.open("rb") as source:
                    source.seek(-len(trailer), os.SEEK_END)
                    if source.read(len(trailer)) != trailer:
                        return False
            with Image.open(record.path) as candidate:
                for frame in range(getattr(candidate, "n_frames", 1)):
                    candidate.seek(frame)
                    candidate.load()
            after = cls._read_record(record.path, root)
            return after is not None and after.stamp == record.stamp
        except (OSError, ValueError, SyntaxError, EOFError, Image.DecompressionBombError):
            return False

    async def _reconcile_loop(self) -> None:
        try:
            initial_scan = self._prime_task
            if initial_scan is not None:
                await asyncio.shield(initial_scan)
                if not self._running:
                    return
            loop = asyncio.get_running_loop()
            next_full = loop.time() + self._full_reconcile_interval
            while self._running:
                interval = (
                    self._observer_reconcile_interval
                    if self.observer_active
                    else self._fallback_poll_interval
                )
                await asyncio.sleep(interval)
                full = loop.time() >= next_full
                if full:
                    next_full = loop.time() + self._full_reconcile_interval
                await self._reconcile_once(full=full)
        except asyncio.CancelledError:
            raise
        except Exception:
            LOGGER.exception("Image directory reconciliation task failed")
            if self._running:
                self._publish("resync", details={"reason": "reconcile_error"})

    async def _reconcile_once(self, *, full: bool = True) -> None:
        generation = self._generation
        root = self._root
        if root is None:
            return
        result = await asyncio.to_thread(
            self._scan_directory_incremental,
            root,
            self._listings,
            now=asyncio.get_running_loop().time(),
            full=full,
            hot_seconds=self._hot_directory_seconds,
        )
        if (
            result is None
            or generation != self._generation
            or root != self._root
            or not self._running
        ):
            return
        current, reused_directories, self._listings = result

        def rescanned(record: ImageRecord) -> bool:
            # Entries of unchanged directories come from the previous pass and
            # must not override newer metadata delivered by watchdog.
            return record.path.parent not in reused_directories

        known = dict(self._known)
        removed = {
            key for key in set(known) - set(current) if rescanned(known[key])
        }
        added = set(current) - set(known)

        # When inode information is useful, retain move semantics in polling
        # fallback mode instead of degrading every rename to delete + create.
        removed_by_identity: dict[tuple[int, int, int], str] = {}
        for key in removed:
            record = known[key]
            if record.stamp.inode:
                removed_by_identity[
                    (record.stamp.inode, record.stamp.size, record.stamp.mtime_ns)
                ] = key
        matched_removed: set[str] = set()
        matched_added: set[str] = set()
        for key in added:
            record = current[key]
            identity = (
                record.stamp.inode,
                record.stamp.size,
                record.stamp.mtime_ns,
            )
            old_key = removed_by_identity.get(identity) if record.stamp.inode else None
            if old_key is None:
                continue
            matched_removed.add(old_key)
            matched_added.add(key)
            self._put_raw_event(
                RawWatchEvent(
                    "moved",
                    generation,
                    known[old_key].path,
                    record.path,
                )
            )

        for key in removed - matched_removed:
            self._put_raw_event(
                RawWatchEvent("deleted", generation, known[key].path)
            )
        for key in added - matched_added:
            self._put_raw_event(
                RawWatchEvent("created", generation, current[key].path)
            )
        for key in set(known) & set(current):
            if known[key].stamp != current[key].stamp and rescanned(current[key]):
                self._put_raw_event(
                    RawWatchEvent("modified", generation, current[key].path)
                )

    def _publish(
        self,
        kind: str,
        *,
        generation: int | None = None,
        image_id: str | None = None,
        old_image_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> DirectoryChange:
        self._sequence += 1
        target_generation = self._generation if generation is None else generation
        change = DirectoryChange(
            sequence=self._sequence,
            kind=kind,
            directory_generation=target_generation,
            image_id=image_id,
            old_image_id=old_image_id,
            details=details or {},
        )
        overflow_change: DirectoryChange | None = None
        for subscriber_generation, queue in list(self._subscribers.values()):
            if subscriber_generation != target_generation:
                continue
            try:
                queue.put_nowait(change)
            except asyncio.QueueFull:
                while True:
                    try:
                        queue.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                if overflow_change is None:
                    self._sequence += 1
                    overflow_change = DirectoryChange(
                        sequence=self._sequence,
                        kind="resync",
                        directory_generation=target_generation,
                        details={"reason": "subscriber_queue_overflow"},
                    )
                queue.put_nowait(overflow_change)
        return change

    async def _start_observer(self) -> None:
        if not self._running or self._root is None:
            return
        if Observer is None:
            LOGGER.warning(
                "watchdog is unavailable; using periodic image-directory polling"
            )
            return

        root = self._root
        generation = self._generation

        def build_and_start() -> Any:
            observer = Observer()
            handler = _WatchdogEventHandler(self, generation)
            try:
                observer.schedule(handler, os.fspath(root), recursive=True)
                observer.start()
            except Exception:
                try:
                    observer.stop()
                except Exception:
                    pass
                try:
                    observer.join(timeout=2.0)
                except Exception:
                    pass
                raise
            return observer

        try:
            self._observer = await asyncio.to_thread(build_and_start)
        except Exception as exc:
            self._observer = None
            LOGGER.warning(
                "Unable to watch image directory %s (%s); using polling fallback",
                root,
                exc,
            )

    async def _stop_observer(self) -> None:
        observer = self._observer
        self._observer = None
        if observer is None:
            return

        def stop_and_join() -> None:
            try:
                observer.stop()
            finally:
                observer.join(timeout=5.0)
            if observer.is_alive():
                LOGGER.warning("Image directory observer did not stop within timeout")

        try:
            await asyncio.to_thread(stop_and_join)
        except Exception:
            LOGGER.exception("Failed while stopping image directory observer")

    @staticmethod
    def _stamp(stat_result: os.stat_result) -> FileStamp:
        return FileStamp(
            size=stat_result.st_size,
            mtime_ns=stat_result.st_mtime_ns,
            ctime_ns=stat_result.st_ctime_ns,
            inode=getattr(stat_result, "st_ino", 0) or 0,
        )

    @classmethod
    def _read_record(cls, path: Path, root: Path) -> ImageRecord | None:
        if path.suffix.lower() not in IMAGE_SUFFIXES:
            return None
        try:
            resolved = path.resolve(strict=True)
            if resolved != Path(os.path.abspath(os.fspath(path))):
                return None
            relative = resolved.relative_to(root)
            stat_result = resolved.stat()
            if not stat.S_ISREG(stat_result.st_mode):
                return None
        except (OSError, ValueError):
            return None
        image_id = PurePosixPath(*relative.parts).as_posix()
        return ImageRecord(image_id, resolved, cls._stamp(stat_result))

    @classmethod
    def _scan_one_directory(
        cls,
        directory: Path,
        prefix: str,
    ) -> tuple[tuple[tuple[str, ImageRecord], ...], tuple[tuple[Path, str], ...]]:
        """Read one directory: its images as ``(key, record)`` and subdirectories."""
        files: list[tuple[str, ImageRecord]] = []
        subdirectories: list[tuple[Path, str]] = []
        with os.scandir(directory) as entries:
            for entry in entries:
                try:
                    if entry.is_symlink():
                        continue
                    is_directory = entry.is_dir(follow_symlinks=False)
                    if not is_directory and _name_suffix(entry.name) not in IMAGE_SUFFIXES:
                        continue
                    metadata = entry.stat(follow_symlinks=False)
                    if getattr(metadata, "st_file_attributes", 0) & 0x400:
                        # Windows junctions and other reparse points.
                        continue
                    relative = f"{prefix}{entry.name}"
                    path = directory / entry.name
                    if is_directory:
                        subdirectories.append((path, f"{relative}/"))
                    elif stat.S_ISREG(metadata.st_mode):
                        # Windows DirEntry.stat() omits the file ID and
                        # can cache stale metadata. One path stat keeps
                        # stamps comparable with per-image checks.
                        if os.name == "nt":
                            metadata = path.stat(follow_symlinks=False)
                            if (
                                not stat.S_ISREG(metadata.st_mode)
                                or getattr(metadata, "st_file_attributes", 0) & 0x400
                            ):
                                continue
                        record = ImageRecord(relative, path, cls._stamp(metadata))
                        files.append((cls._id_key(relative), record))
                except FileNotFoundError:
                    # Files may disappear between scandir and stat.
                    continue
        files.sort(key=lambda item: item[0])
        subdirectories.sort(key=lambda item: item[1])
        return tuple(files), tuple(subdirectories)

    @classmethod
    def _scan_directory(cls, root: Path) -> dict[str, ImageRecord] | None:
        records: dict[str, ImageRecord] = {}
        walk_failed = False
        pending = [(root, "")]
        while pending:
            directory, prefix = pending.pop()
            try:
                # Resolve once per directory, rather than for every image, and
                # do not follow directories replaced with links during a scan.
                if directory.resolve(strict=True) != directory:
                    continue
                files, subdirectories = cls._scan_one_directory(directory, prefix)
            except OSError as exc:
                walk_failed = True
                LOGGER.warning("Unable to scan part of image directory %s: %s", root, exc)
                continue
            records.update(files)
            pending.extend(subdirectories)
        # A partial network/permission scan must not generate a delete storm.
        return None if walk_failed else records

    @classmethod
    def _scan_directory_incremental(
        cls,
        root: Path,
        previous: dict[Path, _DirectoryListing],
        *,
        now: float,
        full: bool,
        hot_seconds: float,
    ) -> tuple[dict[str, ImageRecord], set[Path], dict[Path, _DirectoryListing]] | None:
        """Scan like ``_scan_directory`` but reuse unchanged directories.

        A directory is re-read when its own timestamps changed, when it changed
        within ``hot_seconds``, or on a ``full`` pass. Returns the records, the
        directories whose cached entries were reused, and the new listings.
        """
        records: dict[str, ImageRecord] = {}
        reused: set[Path] = set()
        listings: dict[Path, _DirectoryListing] = {}
        walk_failed = False
        # A folder seen for the first time starts hot only if it was modified
        # recently (today's capture folder); archived folders start cold.
        recent_ns = time.time_ns() - int(hot_seconds * 1_000_000_000)
        pending = [(root, "")]
        while pending:
            directory, prefix = pending.pop()
            try:
                if directory.resolve(strict=True) != directory:
                    continue
                metadata = directory.stat()
                stamp = (
                    metadata.st_mtime_ns,
                    metadata.st_ctime_ns,
                    getattr(metadata, "st_ino", 0) or 0,
                )
                cached = previous.get(directory)
                if (
                    not full
                    and cached is not None
                    and cached.stamp == stamp
                    and now >= cached.hot_until
                ):
                    listing = cached
                    reused.add(directory)
                else:
                    files, subdirectories = cls._scan_one_directory(directory, prefix)
                    if cached is None:
                        changed = metadata.st_mtime_ns >= recent_ns
                    else:
                        changed = (
                            cached.stamp != stamp
                            or cached.files != files
                            or cached.subdirectories != subdirectories
                        )
                    if changed:
                        hot_until = now + hot_seconds
                    else:
                        hot_until = now if cached is None else cached.hot_until
                    listing = _DirectoryListing(stamp, files, subdirectories, hot_until)
            except OSError as exc:
                walk_failed = True
                LOGGER.warning("Unable to scan part of image directory %s: %s", root, exc)
                continue
            listings[directory] = listing
            records.update(listing.files)
            pending.extend(listing.subdirectories)
        # A partial network/permission scan must not generate a delete storm.
        return None if walk_failed else (records, reused, listings)

    def _lexical_image_id(self, path: Path) -> str | None:
        root = self._root
        if root is None or path.suffix.lower() not in IMAGE_SUFFIXES:
            return None
        try:
            absolute = Path(os.path.abspath(os.fspath(path)))
            relative = absolute.relative_to(root)
        except (OSError, ValueError):
            return None
        return PurePosixPath(*relative.parts).as_posix()

    @staticmethod
    def _id_key(image_id: str) -> str:
        return image_id.casefold() if os.name == "nt" else image_id
