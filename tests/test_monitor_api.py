"""资源监控 API 与页面：读取 logs/monitor/日期/小时.jsonl。"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
if str(PACKAGE_ROOT) not in sys.path:
    sys.path.insert(0, str(PACKAGE_ROOT))
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from backend import create_app
from backend.services.monitor_records import load_monitor_summary, read_records
from backend.services.watcher import DirectorySyncService
from frontend_build_fixture import MONITOR_ASSET_PATH, assert_page_and_hashed_asset, write_fake_frontend_build


def record(moment: datetime, *, cpu: float = 10.0, nics=None, backend_error: str | None = None) -> dict:
    """与 scripts/resource_monitor.py 写入的一组格式相同（只填测试用到的项）。"""
    return {
        "time": moment.isoformat(timespec="seconds"),
        "interval": 60,
        "elapsed": 60.0,
        "server": {
            "cpu": cpu,
            "cores": 8,
            "busiest_core": cpu * 2,
            "iowait": 1.5,
            "steal": 0.0,
            "load": [0.5, 0.4, 0.3],
            "memory": {"percent": 61.0, "available": 6 * 1024**3, "total": 16 * 1024**3},
            "swap": {"percent": 0.0, "in": 0.0, "out": 0.0},
            "disk": {"read": 1024.0, "write": 2048.0, "busiest": {"name": "sda", "percent": 3.0}},
            "nics": nics if nics is not None else [{"name": "eth0", "received": 100.0, "sent": 50.0, "errors": 0, "drops": 0}],
            "loopback": 10.0,
        },
        "backend": {
            "port": 8577,
            "process": {"pid": 1, "children": 0, "cpu": 5.0, "memory": 100, "threads": 3, "handles": 9, "read": 0.0, "write": 0.0},
            "traffic": {"status": "ok", "received": 1.0, "sent": 2.0, "requests": 7, "active": 0},
            "response": {"millis": None, "status": None, "error": backend_error, "degraded": False}
            if backend_error
            else {"millis": 12.5, "status": 200, "error": None, "degraded": False},
        },
        "frontend": {"port": 5173, "process": None, "traffic": {"status": "no_frontend"}, "response": {"millis": None, "status": None, "error": "连接被拒绝", "degraded": False}},
        "top_cpu": [{"pid": 1, "label": "python3[1] -m backend", "cpu": 5.0}],
        "top_memory": [{"pid": 1, "label": "python3[1] -m backend", "memory": 100}],
    }


class MonitorRecordsTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name) / "monitor"
        self.now = datetime(2026, 12, 7, 10, 30, 20)

    def write(self, *records: dict) -> None:
        for item in records:
            moment = datetime.fromisoformat(item["time"])
            path = self.directory / f"{moment:%Y-%m-%d}" / f"{moment:%H}.jsonl"
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(item, ensure_ascii=False) + "\n")

    def test_reads_the_time_range_across_hours_and_days_and_skips_bad_lines(self) -> None:
        minute = self.now.replace(second=0)
        self.write(
            record(minute - timedelta(hours=25)),  # 范围外
            record(datetime(2026, 12, 6, 23, 59)),  # 前一天
            record(minute - timedelta(minutes=61)),  # 1 小时之外
            record(minute - timedelta(minutes=59), cpu=20.0),
            record(minute, cpu=30.0),
        )
        hour = self.directory / "2026-12-07" / "10.jsonl"
        with hour.open("a", encoding="utf-8") as handle:
            # 无法识别的行，最后是监控正在写、只写了一半的行
            handle.write('["不是一组"]\n{"没有时间": 1}\n{"time": "2026-12-07T10:3')

        summary = load_monitor_summary(self.directory, self.now, 1)
        self.assertEqual(summary["hours"], 1)
        self.assertEqual(summary["now"], "2026-12-07T10:30:20")
        self.assertEqual(summary["series"]["time"], ["2026-12-07T09:31:00", "2026-12-07T10:30:00"])
        self.assertEqual(summary["series"]["server_cpu"], [20.0, 30.0])
        self.assertEqual(summary["latest"]["server"]["cpu"], 30.0)

        whole_day = read_records(self.directory, self.now - timedelta(hours=24), self.now)
        self.assertEqual(len(whole_day), 4)
        self.assertEqual(whole_day[0]["time"], "2026-12-06T23:59:00")

    def test_series_follow_the_busiest_interface_and_mark_failures(self) -> None:
        minute = self.now.replace(second=0)
        self.write(
            record(minute - timedelta(minutes=2), nics=[{"name": "eth0", "received": 5.0, "sent": 5.0, "errors": 0, "drops": 0}]),
            record(minute - timedelta(minutes=1), nics=[], backend_error="连接被拒绝"),
            record(minute, nics=[
                {"name": "docker0", "received": 1.0, "sent": 1.0, "errors": 0, "drops": 0},
                {"name": "eth0", "received": 30.0, "sent": 10.0, "errors": 0, "drops": 0},
            ]),
        )
        summary = load_monitor_summary(self.directory, self.now, 1)
        series = summary["series"]
        self.assertEqual(summary["network_interface"], "eth0")
        self.assertEqual(series["network_received"], [5.0, 0, 30.0])
        self.assertEqual(series["network_sent"], [5.0, 0, 10.0])
        self.assertEqual(series["backend_response"], [12.5, None, 12.5])
        self.assertEqual(series["backend_failed"], [False, True, False])
        self.assertEqual(series["frontend_failed"], [True, True, True])
        self.assertEqual(series["frontend_cpu"], [None, None, None])
        self.assertEqual(series["server_load"], [0.5, 0.5, 0.5])
        self.assertEqual(series["disk_busy"], [3.0, 3.0, 3.0])

    def test_no_records(self) -> None:
        summary = load_monitor_summary(self.directory, self.now, 24)
        self.assertIsNone(summary["latest"])
        self.assertIsNone(summary["network_interface"])
        self.assertEqual(summary["series"]["time"], [])

    def test_latest_is_found_even_when_the_monitor_stopped_long_ago(self) -> None:
        stopped = datetime(2026, 12, 3, 8, 15)  # 4 天前
        self.write(record(stopped - timedelta(minutes=1)), record(stopped, cpu=42.0))
        summary = load_monitor_summary(self.directory, self.now, 1)
        self.assertEqual(summary["series"]["time"], [])
        self.assertEqual(summary["latest"]["time"], "2026-12-03T08:15:00")
        self.assertEqual(summary["latest"]["server"]["cpu"], 42.0)


class MonitorApiTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        (root / "data").mkdir()
        self.monitor_dir = root / "monitor"
        self.app = create_app(root / "data", static_dir=write_fake_frontend_build(root / "static"), monitor_dir=self.monitor_dir)
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def test_api_and_page_work_without_an_annotation_session(self) -> None:
        moment = datetime.now().replace(second=0, microsecond=0) - timedelta(minutes=1)
        path = self.monitor_dir / f"{moment:%Y-%m-%d}" / f"{moment:%H}.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps(record(moment)) + "\n", encoding="utf-8")
        with patch.object(
            DirectorySyncService, "start", new=AsyncMock(side_effect=AssertionError("不应启动标注目录扫描"))
        ):
            response = self.client.get("/api/v1/monitor", params={"hours": 6})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.headers["cache-control"], "no-store, max-age=0")
            self.assertNotIn("set-cookie", response.headers)
            body = response.json()
            self.assertEqual(body["hours"], 6)
            self.assertEqual(body["latest"]["time"], moment.isoformat(timespec="seconds"))
            assert_page_and_hashed_asset(self, self.client, "/monitor", MONITOR_ASSET_PATH, expected_text="资源监控")
        self.assertEqual(len(self.app.state.client_sessions), 0)

    def test_rejects_other_ranges(self) -> None:
        for hours in ("2", "0", "abc"):
            response = self.client.get("/api/v1/monitor", params={"hours": hours})
            self.assertEqual(response.status_code, 422, hours)
        self.assertEqual(self.client.get("/api/v1/monitor").json()["hours"], 1)


if __name__ == "__main__":
    unittest.main()
