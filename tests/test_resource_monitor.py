"""scripts/resource_monitor.py：每分钟记录服务器、后端和前端的资源占用。"""

from __future__ import annotations

import contextlib
import http.server
import importlib.util
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from collections import namedtuple
from datetime import datetime
from pathlib import Path
from unittest import mock

PACKAGE_ROOT = Path(__file__).resolve().parents[1]
SCRIPT = PACKAGE_ROOT / "scripts" / "resource_monitor.py"
SPEC = importlib.util.spec_from_file_location("resource_monitor_under_test", SCRIPT)
MONITOR = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MONITOR  # dataclass 解析字符串注解时需要模块已注册
SPEC.loader.exec_module(MONITOR)

MB = 1024 * 1024
CpuTimes = namedtuple("CpuTimes", "user nice system idle iowait irq softirq steal guest guest_nice")
WindowsCpuTimes = namedtuple("WindowsCpuTimes", "user system idle interrupt dpc")
Memory = namedtuple("Memory", "total available percent")
Swap = namedtuple("Swap", "total used free percent sin sout")
Disk = namedtuple("Disk", "read_bytes write_bytes")
Nic = namedtuple("Nic", "bytes_sent bytes_recv errin errout dropin dropout")


def cpu(user: float, idle: float, *, system: float = 0.0, iowait: float = 0.0, steal: float = 0.0) -> CpuTimes:
    return CpuTimes(user, 0.0, system, idle, iowait, 0.0, 0.0, steal, 0.0, 0.0)


def system_sample(*, cores, nics, disk, busy, swap_in=0, load=(1.5, 1.0, 0.5)) -> MONITOR.SystemSample:
    total = cores[0]._make(sum(values) for values in zip(*cores))
    return MONITOR.SystemSample(
        cpu=total,
        cores=list(cores),
        memory=Memory(16 * 1024 * MB, 4 * 1024 * MB, 75.0),
        swap=Swap(1024 * MB, 100 * MB, 924 * MB, 10.0, swap_in, 0),
        load=load,
        disk=disk,
        disk_busy=busy,
        nics=nics,
        loopbacks=frozenset({"lo"}),
    )


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class SettingsTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="label-monitor-settings-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / "config").mkdir()

    def write_config(self, *lines: str) -> None:
        (self.root / "config" / "config.yaml").write_text("\n".join((*lines, "")), encoding="utf-8")

    def targets(self, **environ: str) -> MONITOR.Targets:
        return MONITOR.resolve_targets(MONITOR.load_settings(environ, self.root))

    def test_ports_follow_the_config_file_and_nonempty_environment_wins(self) -> None:
        self.write_config(
            "# LABEL_PORT: 1",
            "LABEL_HOST: 0.0.0.0  # 监听所有地址时访问本机",
            'LABEL_PORT: "9100"',
            "LABEL_WEB_PORT: '9200'",
        )
        self.assertEqual(self.targets(), MONITOR.Targets("http://127.0.0.1:9100", 9100, 9200))
        self.assertEqual(
            self.targets(LABEL_WEB_PORT="9300", LABEL_PORT=""),
            MONITOR.Targets("http://127.0.0.1:9100", 9100, 9300),
        )

    def test_defaults_api_target_and_ipv6_host(self) -> None:
        self.assertEqual(self.targets(), MONITOR.Targets("http://127.0.0.1:8577", 8577, 5173))
        self.assertEqual(self.targets(LABEL_HOST="[::1]"), MONITOR.Targets("http://[::1]:8577", 8577, 5173))
        self.assertEqual(
            self.targets(LABEL_API_TARGET="http://10.0.0.5:8600/"),
            MONITOR.Targets("http://10.0.0.5:8600", 8600, 5173),
        )

    def test_env_file_must_exist_and_ports_must_be_valid(self) -> None:
        with self.assertRaisesRegex(MONITOR.SettingsError, "指定的配置文件不存在或不可读"):
            MONITOR.load_settings({"ENV_FILE": "config/other.yaml"}, self.root)
        self.write_config("LABEL_WEB_PORT: 99999")
        with self.assertRaisesRegex(MONITOR.SettingsError, "端口无效：99999"):
            self.targets()


class LogWriterTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="label-monitor-logs-")
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name) / "monitor"

    def test_one_folder_per_day_and_one_file_per_hour(self) -> None:
        writer = MONITOR.LogWriter(self.directory)
        first = writer.write(datetime(2026, 12, 6, 20, 41), ["第一组"])
        second = writer.write(datetime(2026, 12, 6, 20, 42), ["第二组", "第二组续"])
        third = writer.write(datetime(2026, 12, 6, 21, 0), ["整点"])
        self.assertEqual(first, self.directory / "2026-12-06" / "20.log")
        self.assertEqual(second, first)
        self.assertEqual(third, self.directory / "2026-12-06" / "21.log")
        self.assertEqual(
            first.read_text(encoding="utf-8").splitlines(), [MONITOR.HEADER, "第一组", "第二组", "第二组续"]
        )
        self.assertEqual(third.read_text(encoding="utf-8").splitlines(), [MONITOR.HEADER, "整点"])
        # 没有数值时（启动行、采集出错）不写 .jsonl
        self.assertFalse(first.with_suffix(".jsonl").exists())

    def test_metrics_go_to_a_jsonl_file_next_to_the_text(self) -> None:
        writer = MONITOR.LogWriter(self.directory)
        moment = datetime(2026, 12, 6, 20, 41)
        writer.write(moment, ["一组"], {"time": moment.isoformat(), "cpu": 12.345678, "bad": float("nan"), "list": [1.0, float("inf")]})
        writer.write(datetime(2026, 12, 6, 20, 42), ["二组"], {"cpu": 1})
        lines = (self.directory / "2026-12-06" / "20.jsonl").read_text(encoding="utf-8").splitlines()
        self.assertEqual(
            [json.loads(line) for line in lines],
            [{"time": "2026-12-06T20:41:00", "cpu": 12.346, "bad": None, "list": [1.0, None]}, {"cpu": 1}],
        )

    def test_keeps_the_latest_ten_days_including_today(self) -> None:
        for day in range(25, 31):
            (self.directory / f"2026-11-{day:02d}").mkdir(parents=True)
            (self.directory / f"2026-11-{day:02d}" / "08.log").write_text("旧记录", encoding="utf-8")
        for name in ("notes", "2026-13-45", "2026-12-01"):
            (self.directory / name).mkdir()
        (self.directory / "2026-11-01").write_text("不是文件夹", encoding="utf-8")

        writer = MONITOR.LogWriter(self.directory, keep_days=10)
        writer.write(datetime(2026, 12, 6, 0, 0), ["今天"])
        self.assertEqual(
            sorted(path.name for path in self.directory.iterdir()),
            ["2026-11-01", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30",
             "2026-12-01", "2026-12-06", "2026-13-45", "notes"],
        )

        # 跨天后的第一次写入再清一次
        writer.write(datetime(2026, 12, 7, 0, 0), ["明天"])
        self.assertNotIn("2026-11-27", [path.name for path in self.directory.iterdir()])
        self.assertIn("2026-11-28", [path.name for path in self.directory.iterdir()])


class ComputationTests(unittest.TestCase):
    def test_cpu_share_matches_psutil_and_reports_iowait_and_steal(self) -> None:
        before = CpuTimes(100, 0, 50, 800, 30, 0, 0, 20, 0, 0)
        after = CpuTimes(130, 0, 60, 840, 40, 0, 0, 30, 0, 0)
        self.assertEqual(MONITOR.cpu_share(before, after), MONITOR.CpuShare(50.0, 10.0, 10.0))
        # Linux 的 guest 时间已计入 user（这里 user 的 130 里含 5），不能重复计算
        guest = CpuTimes(130, 0, 60, 840, 40, 0, 0, 30, 5, 0)
        self.assertEqual(MONITOR.cpu_share(before, guest), MONITOR.CpuShare(50.0, 10.0, 10.0))
        # Windows 没有 iowait 和 steal
        windows = MONITOR.cpu_share(WindowsCpuTimes(10, 10, 80, 0, 0), WindowsCpuTimes(30, 10, 140, 0, 0))
        self.assertEqual(windows, MONITOR.CpuShare(25.0, None, None))
        self.assertEqual(MONITOR.cpu_share(before, before).busy, 0.0)

    def test_server_lines(self) -> None:
        before = system_sample(
            cores=[cpu(100, 900), cpu(100, 900)],
            nics={
                "eth0": Nic(0, 0, 0, 0, 0, 0),
                "docker0": Nic(5, 5, 0, 0, 0, 0),
                "lo": Nic(1000, 1000, 0, 0, 0, 0),
            },
            disk=Disk(0, 0),
            busy={"sda": 1000, "sdb": 0},
        )
        after = system_sample(
            cores=[cpu(148, 912), cpu(112, 948)],
            nics={
                "eth0": Nic(60 * MB, 6 * MB, 2, 0, 3, 0),
                "docker0": Nic(5, 5, 0, 0, 0, 0),
                "lo": Nic(1000 + 600 * 1024, 1000 + 600 * 1024, 0, 0, 0, 0),
            },
            disk=Disk(6 * MB, 60 * 1024),
            busy={"sda": 31000, "sdb": 600},
            swap_in=60 * 1024,
        )
        with mock.patch.object(MONITOR, "IS_LINUX", True):
            load = MONITOR.server_load(before, after, 60.0, 60)
        self.assertEqual(
            load,
            "CPU 50.0%（2 核，最忙核心 80.0%，iowait 0.0%，steal 0.0%）  负载 1.50 1.00 0.50  "
            "内存 75.0%（可用 4.0 GB，共 16.0 GB）  交换 10.0%（换入 1.0 KB/s，换出 0 B/s）",
        )
        self.assertEqual(
            MONITOR.server_io(before, after, 60.0),
            "磁盘 读 102.4 KB/s 写 1.0 KB/s（最忙 sda 50.0%）  "
            "网络 eth0 收 102.4 KB/s（0.8 Mbit/s） 发 1.0 MB/s（8.4 Mbit/s）（错误 2，丢包 3）  "
            "本机回环 10.0 KB/s",
        )
        # 进程被拖慢时，这一组实际统计了多久
        self.assertTrue(MONITOR.server_load(before, after, 75.0, 60).endswith("统计 75 秒"))

    def test_process_tree_counts_children_started_since_the_last_record(self) -> None:
        before = MONITOR.TreeSample(10, 0, 0, 0, None, {(10, 1000.0): (5.0, 100, 200)})
        after = MONITOR.TreeSample(
            10, 2, 300 * MB, 25, 40,
            {
                (10, 1000.0): (35.0, 6100, 200),
                (11, 1050.0): (3.0, 0, 0),  # 上次记录之后才启动：从 0 算起
                (12, 900.0): (50.0, 0, 0),  # 早就在但没有基线：不计
            },
        )
        usage = MONITOR.tree_usage(before, after, 60.0, since=1030.0)
        self.assertEqual([round(value, 6) for value in usage], [55.0, 100.0, 0.0])
        self.assertEqual(MONITOR.tree_usage(None, after, 60.0, since=2000.0), (None, None, None))
        with mock.patch.object(MONITOR, "IS_LINUX", True):
            text = MONITOR.process_text(before, after, 60.0, since=1030.0)
        self.assertEqual(
            text,
            ["PID 10（含子进程 2 个）", "CPU 55.0%", "内存 300.0 MB", "线程 25", "句柄 40", "磁盘 读 100 B/s 写 0 B/s"],
        )

    def test_traffic_rates_and_frontend_restart(self) -> None:
        def traffic(started: float, clock: float, sent: int, requests: int) -> MONITOR.Traffic:
            frontend = {"requests": requests, "active": 2, "received": requests * 100, "sent": sent,
                        "connections": 3, "clients": 2}
            backend = {"requests": requests, "active": 1, "received": requests * 50, "sent": sent}
            return MONITOR.Traffic(4321, started, frontend, backend, clock)

        before = traffic(100.0, 0.0, 1 * MB, 10)
        after = traffic(100.0, 60.0, 7 * MB, 40)
        ok = MONITOR.Probe(millis=3.0, status=200)
        self.assertEqual(
            MONITOR.traffic_text(before, after, "frontend", ok),
            ["网络 收 50 B/s 发 102.4 KB/s", "请求 30", "进行中 2", "连接 3", "客户端 2"],
        )
        self.assertEqual(
            MONITOR.traffic_text(before, after, "backend", ok),
            ["网络 收 25 B/s 发 102.4 KB/s", "请求 30", "进行中 1"],
        )
        # 前端在两次记录之间重启过：计数从 0 开始
        restarted = traffic(200.0, 60.0, 6 * MB, 30)
        self.assertEqual(MONITOR.traffic_text(before, restarted, "backend", ok)[:2], ["网络 收 25 B/s 发 102.4 KB/s", "请求 30"])

        refused = MONITOR.Probe(error="连接被拒绝")
        self.assertEqual(MONITOR.traffic_text(before, None, "backend", refused), ["网络 未知（前端无响应）"])
        self.assertIn("重启前端", MONITOR.traffic_text(before, None, "frontend", ok)[0])
        self.assertEqual(MONITOR.traffic_text(None, after, "frontend", ok), ["网络 下一组开始统计"])

    def test_probe_text(self) -> None:
        self.assertEqual(MONITOR.probe_text(MONITOR.Probe(millis=12.4, status=200)), "响应 12 ms")
        # 10 ms 以下保留一位小数，本机的快速响应不会显示成 0 ms
        self.assertEqual(MONITOR.probe_text(MONITOR.Probe(millis=0.42, status=200)), "响应 0.4 ms")
        self.assertEqual(
            MONITOR.probe_text(MONITOR.Probe(millis=8.0, status=503, body=b'{"status":"degraded"}')),
            "响应 8.0 ms（HTTP 503，数据目录不可用）",
        )
        self.assertEqual(MONITOR.probe_text(MONITOR.Probe(error="连接被拒绝")), "响应 失败：连接被拒绝")

    def test_short_command_names_the_script_or_module(self) -> None:
        cases = [
            (["/usr/bin/python3", "-m", "backend", "--no-browser"], "-m backend"),
            (["node", "/srv/label/frontend/node_modules/vite/bin/vite.js"], "vite.js"),
            (["python", "-u", "train.py", "--epochs", "3"], "train.py"),
            (["C:\\Python\\pythonw.exe", "D:\\work\\job.py"], "job.py"),
            (["java", "-Xmx2g", "-jar", "/opt/app.jar"], "-jar app.jar"),
            (["python", "-c", "print(1)"], "-c"),
            (["python"], ""),
        ]
        for arguments, expected in cases:
            self.assertEqual(MONITOR.short_command(arguments), expected, arguments)

    def test_top_cpu_and_memory(self) -> None:
        row = MONITOR.ProcessRow
        before = {(1, 10.0): row(1, "busy", 100.0, 10 * MB), (2, 10.0): row(2, "idle", 5.0, 900 * MB)}
        after = {
            (1, 10.0): row(1, "busy", 145.0, 10 * MB),
            (2, 10.0): row(2, "idle", 5.6, 900 * MB),
            (3, 95.0): row(3, "new", 6.0, 20 * MB),  # 上次记录之后启动
            (4, 50.0): row(4, "unknown", 30.0, None),  # 没有基线，也没有内存数据
        }
        self.assertEqual(
            MONITOR.top_cpu(before, after, 60.0, since=90.0), "75.0% busy[1]  10.0% new[3]  1.0% idle[2]"
        )
        self.assertEqual(MONITOR.top_memory(after), "900.0 MB idle[2]  20.0 MB new[3]  10.0 MB busy[1]")


class FakeServer(http.server.BaseHTTPRequestHandler):
    """同一个端口当后端（健康检查）和前端（流量统计）用。"""

    traffic_calls = 0
    frontend_pid = 0

    def do_GET(self) -> None:  # noqa: N802 — http.server 的约定
        if self.path == "/api/v1/health":
            body = json.dumps({"status": "ok"}).encode()
        elif self.path == "/__monitor/traffic":
            FakeServer.traffic_calls += 1
            calls = FakeServer.traffic_calls
            body = json.dumps({
                "pid": FakeServer.frontend_pid,
                "started": 1700000000000,
                "frontend": {"requests": 10 * calls, "active": 1, "received": 500 * calls,
                             "sent": 50000 * calls, "connections": 2, "clients": 1},
                "backend": {"requests": 9 * calls, "active": 1, "received": 400 * calls, "sent": 40000 * calls},
            }).encode()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


class MonitorRecordTests(unittest.TestCase):
    """用真实的 psutil 采样，后端和前端是两个等待中的子进程，接口由假服务器提供。"""

    def start_process(self, *arguments: str) -> subprocess.Popen:
        process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", *arguments])
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process

    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="label-monitor-record-")
        self.addCleanup(temporary.cleanup)
        self.backend = self.start_process("-m", "backend")
        self.frontend = self.start_process()
        self.pid_file = Path(temporary.name) / "backend.pid"
        self.pid_file.write_text(f"{self.backend.pid}\n", encoding="utf-8")
        FakeServer.traffic_calls = 0
        FakeServer.frontend_pid = self.frontend.pid
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeServer)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.port = server.server_address[1]

    def test_record_reports_server_backend_frontend_and_top_processes(self) -> None:
        targets = MONITOR.Targets(f"http://127.0.0.1:{self.port}", free_port(), self.port)
        monitor = MONITOR.Monitor(targets, interval=1, pid_file=self.pid_file)
        self.assertIsNone(monitor.record())
        time.sleep(1.0)
        moment, lines, metrics = monitor.record()

        stamp = moment.strftime("%Y-%m-%d %H:%M:%S")
        self.assertEqual(
            [line.split("  ")[0] for line in lines],
            [f"{stamp} {subject}" for subject in ("服务器", "服务器", "后端", "前端", "CPU 前五", "内存前五")],
        )
        self.assertTrue(lines[0].startswith(f"{stamp} 服务器  CPU "), lines[0])
        self.assertIn("内存 ", lines[0])
        self.assertIn("网络 ", lines[1])
        backend, frontend = lines[2], lines[3]
        self.assertIn(f"后端  PID {self.backend.pid}  CPU ", backend)
        self.assertIn("请求 9  进行中 1  响应 ", backend)
        self.assertRegex(backend, r"网络 收 \d+(\.\d)? (B|KB)/s 发 \d+(\.\d)? (B|KB)/s")
        self.assertIn(f"前端  PID {self.frontend.pid}  CPU ", frontend)
        self.assertIn("请求 10  进行中 1  连接 2  客户端 1  响应 ", frontend)
        self.assertNotIn("统计出错", "\n".join(lines))

        # 同一组的数值，写入 HH.jsonl 供页面读取
        self.assertEqual(metrics["time"], moment.isoformat())
        self.assertEqual(metrics["interval"], 1)
        self.assertGreater(metrics["server"]["cores"], 0)
        self.assertEqual(metrics["backend"]["process"]["pid"], self.backend.pid)
        self.assertEqual(metrics["backend"]["traffic"]["requests"], 9)
        self.assertEqual(metrics["backend"]["response"]["status"], 200)
        self.assertEqual(metrics["frontend"]["traffic"]["clients"], 1)
        self.assertEqual(len(metrics["top_memory"]), MONITOR.TOP_COUNT)
        json.dumps(MONITOR._json_ready(metrics), allow_nan=False)

    def test_stale_pid_file_and_missing_services(self) -> None:
        self.pid_file.write_text(f"{self.frontend.pid}\n", encoding="utf-8")  # 命令行里没有 -m backend
        closed = free_port()
        monitor = MONITOR.Monitor(MONITOR.Targets(f"http://127.0.0.1:{closed}", closed, closed), pid_file=self.pid_file)
        monitor.record()
        _, lines, metrics = monitor.record()
        self.assertIsNone(metrics["backend"]["process"])
        self.assertEqual(metrics["backend"]["traffic"], {"status": "no_frontend"})
        self.assertIn(f"后端  未找到进程（本机没有进程监听端口 {closed}）  网络 未知（前端无响应）  响应 失败：", lines[2])
        self.assertIn(f"前端  未找到进程（本机没有进程监听端口 {closed}）", lines[3])

    def test_scheduled_records_are_stamped_with_the_whole_minute(self) -> None:
        monitor = MONITOR.Monitor(MONITOR.Targets("http://127.0.0.1:1", 1, 1))
        minute = datetime(2026, 12, 6, 23, 20).timestamp()
        walls = iter([minute - 60.4, minute + 0.7, minute + 60 + 3.2, minute + 120 + 5.6])
        with (
            mock.patch.object(monitor, "take", side_effect=lambda: mock.Mock(wall=next(walls))),
            mock.patch.object(MONITOR, "collect_metrics", return_value={}),
            mock.patch.object(MONITOR, "format_lines", return_value=["一组"]),
        ):
            self.assertIsNone(monitor.record(minute - 60))
            # 虚拟机里睡醒晚了 0.7 秒：仍记作整分钟
            self.assertEqual(monitor.record(minute), (datetime(2026, 12, 6, 23, 20), ["一组"], {}))
            # 晚了 3 秒多：记实际时刻，看得出监控被拖慢了
            self.assertEqual(monitor.record(minute + 60)[0], datetime(2026, 12, 6, 23, 21, 3))
            # --once 没有计划时刻，记实际时刻
            self.assertEqual(monitor.record()[0], datetime(2026, 12, 6, 23, 22, 6))

    def test_sleep_to_boundary_returns_the_whole_minute(self) -> None:
        with mock.patch.object(MONITOR.time, "time", return_value=1000.25), mock.patch.object(MONITOR.time, "sleep") as sleep:
            self.assertEqual(MONITOR.sleep_to_boundary(60), 1020.0)
        sleep.assert_called_once_with(19.75)

    def test_a_failed_record_becomes_one_line(self) -> None:
        monitor = MONITOR.Monitor(MONITOR.Targets("http://127.0.0.1:1", 1, 1))
        with mock.patch.object(monitor, "take", side_effect=RuntimeError("采样失败")):
            moment, lines, metrics = MONITOR.record_safely(monitor)
        self.assertIsNone(metrics)
        self.assertEqual(lines, [f"# {moment:%Y-%m-%d %H:%M:%S} 采集出错：RuntimeError('采样失败')"])


class CommandLineTests(unittest.TestCase):
    def run_main(self, *arguments: str, **environ: str) -> tuple[int, str]:
        stderr = io.StringIO()
        with mock.patch.dict(os.environ, environ), contextlib.redirect_stderr(stderr):
            try:
                code = MONITOR.main(list(arguments))
            except SystemExit as exit_:  # argparse 的错误
                code = exit_.code
        return code, stderr.getvalue()

    def test_reports_missing_psutil_and_bad_settings(self) -> None:
        with mock.patch.object(MONITOR, "psutil", None):
            code, message = self.run_main("--once")
        self.assertEqual(code, 2)
        self.assertIn("缺少 psutil", message)

        code, message = self.run_main("--once", ENV_FILE="config/不存在.yaml")
        self.assertEqual(code, 2)
        self.assertIn("指定的配置文件不存在或不可读", message)

        code, message = self.run_main("--interval", "0")
        self.assertEqual(code, 2)
        self.assertIn("--interval 至少为 1 秒", message)

    def test_once_prints_one_record_without_writing_files(self) -> None:
        with tempfile.TemporaryDirectory(prefix="label-monitor-once-") as directory:
            config = Path(directory) / "config.yaml"
            backend_port, frontend_port = free_port(), free_port()
            config.write_text(f"LABEL_PORT: {backend_port}\nLABEL_WEB_PORT: {frontend_port}\n", encoding="utf-8")
            environment = {**os.environ, "ENV_FILE": str(config), "PYTHONIOENCODING": "utf-8"}
            completed = subprocess.run(
                [sys.executable, str(SCRIPT), "--once", "--interval", "1", "--log-dir", directory],
                env=environment,
                capture_output=True,
                encoding="utf-8",
                timeout=120,
                check=False,
            )
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual(sorted(path.name for path in Path(directory).iterdir()), ["config.yaml"])
        lines = completed.stdout.splitlines()
        self.assertEqual(len(lines), 6, completed.stdout)
        self.assertIn(" 服务器  CPU ", lines[0])
        self.assertIn(f" 后端  未找到进程（本机没有进程监听端口 {backend_port}）", lines[2])
        self.assertIn(f" 前端  未找到进程（本机没有进程监听端口 {frontend_port}）", lines[3])
        self.assertIn("响应 失败：", lines[3])
        self.assertIn(" CPU 前五  ", lines[4])


if __name__ == "__main__":
    unittest.main()
