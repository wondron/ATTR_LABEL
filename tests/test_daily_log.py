from __future__ import annotations

import logging
import sys
import tempfile
import threading
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))

import uvicorn

from backend.core import daily_log


class DailyLogTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="label-daily-log-")
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name) / "logs"
        self.directory.mkdir()
        patcher = mock.patch.object(daily_log, "date")
        self.clock = patcher.start()
        self.addCleanup(patcher.stop)
        self.clock.today.return_value = date(2026, 12, 31)
        self.clock.fromisoformat.side_effect = date.fromisoformat

    def open_stream(self) -> daily_log.DailyLogStream:
        stream = daily_log.DailyLogStream(self.directory)
        # Windows 上文件没关闭时删不掉临时目录。
        self.addCleanup(lambda: stream._file and stream._file.close())
        return stream

    def read(self, day: str) -> str:
        return (self.directory / f"backend-{day}.log").read_text(encoding="utf-8")

    def test_switches_file_when_the_date_changes(self) -> None:
        stream = self.open_stream()
        stream.write("除夕\n")
        self.clock.today.return_value = date(2027, 1, 1)
        stream.write("元旦\n")
        self.assertEqual(self.read("2026-12-31"), "除夕\n")
        self.assertEqual(self.read("2027-01-01"), "元旦\n")

    def test_restart_on_the_same_day_appends(self) -> None:
        self.open_stream().write("第一次\n")
        self.open_stream().write("第二次\n")
        self.assertEqual(self.read("2026-12-31"), "第一次\n第二次\n")

    def test_keeps_five_days_and_leaves_other_files_alone(self) -> None:
        others = ["backend.pid", "backend.log", "backend-2026-13-99.log", "backend-2026-12-01.log.bak", "frontend-2026-12-01.log"]
        dated = [f"backend-2026-12-{day}.log" for day in (20, 26, 27, 28, 29, 30)]
        for name in (*others, *dated):
            (self.directory / name).write_text("旧\n", encoding="utf-8")

        def remaining() -> list[str]:
            return sorted(path.name for path in self.directory.iterdir() if path.name not in others)

        stream = self.open_stream()
        stream.write("启动\n")
        self.assertEqual(remaining(), [f"backend-2026-12-{day}.log" for day in (27, 28, 29, 30, 31)])
        self.clock.today.return_value = date(2027, 1, 1)
        stream.write("跨天\n")
        self.assertEqual(
            remaining(),
            [*(f"backend-2026-12-{day}.log" for day in (28, 29, 30, 31)), "backend-2027-01-01.log"],
        )
        for name in others:
            self.assertTrue((self.directory / name).exists(), name)

    def test_concurrent_writes_keep_lines_intact(self) -> None:
        stream = self.open_stream()

        def write_lines(name: str) -> None:
            for _ in range(200):
                stream.write(f"{name * 20}\n")

        threads = [threading.Thread(target=write_lines, args=(name,)) for name in "abcd"]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        lines = self.read("2026-12-31").splitlines()
        self.assertEqual(len(lines), 800)
        self.assertEqual({len(set(line)) for line in lines}, {1})

    def test_redirect_covers_print_and_uvicorn_loggers(self) -> None:
        loggers = [logging.getLogger(name) for name in ("uvicorn", "uvicorn.access", "uvicorn.error")]
        saved = [(logger, logger.handlers[:], logger.level, logger.propagate) for logger in loggers]

        def restore() -> None:
            for logger, handlers, level, propagate in saved:
                logger.handlers, logger.propagate = handlers, propagate
                logger.setLevel(level)

        self.addCleanup(restore)
        with mock.patch.object(sys, "stdout", sys.stdout), mock.patch.object(sys, "stderr", sys.stderr):
            daily_log.redirect_output_to_daily_logs(self.directory)
            stream = sys.stdout
            self.addCleanup(lambda: stream._file.close())
            uvicorn.Config(app=lambda: None)
            print("标注界面")
            logging.getLogger("uvicorn.error").info("服务日志")
            logging.getLogger("uvicorn.access").info(
                '%s - "%s %s HTTP/%s" %d', "127.0.0.1:1", "GET", "/api/v1/health", "1.1", 200
            )
            self.clock.today.return_value = date(2027, 1, 1)
            logging.getLogger("uvicorn.error").info("跨天之后")
        first = self.read("2026-12-31")
        for expected in ("标注界面", "服务日志", "GET /api/v1/health"):
            self.assertIn(expected, first)
        self.assertNotIn("\x1b[", first)
        self.assertIn("跨天之后", self.read("2027-01-01"))


if __name__ == "__main__":
    unittest.main()
