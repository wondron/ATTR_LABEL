#!/usr/bin/env python3
"""每分钟记录一次服务器、后端和前端的资源占用，用来排查卡顿。

平时由 scripts/monitor.sh 在后台运行，Python 与后端相同（需要 psutil，已列入 requirements.txt）：

    scripts/monitor.sh start

记录写入 logs/monitor/日期/小时.log（如 logs/monitor/2026-12-06/20.log）：每天一个文件夹，每小时一个
文件，每分钟追加一组；只保留最近 10 天（含当天）。各项的含义见 README「资源监控」。同一组的数值另写一行
JSON 到同名的 .jsonl 文件，后端的 /api/v1/monitor 读取它们，在资源监控页面（/monitor）显示。

临时看一眼当前情况（统计 5 秒后打印到终端，不写文件）：

    python scripts/resource_monitor.py --once --interval 5

系统不提供按进程统计的网络流量，前后端的网速由前端（Vite）在程序里计数：浏览器与前端之间、前端与
后端之间各自收发的字节数，见 frontend/scripts/traffic-monitor.ts。本脚本每分钟从前端取一次计数。
"""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, NamedTuple, TypeVar

try:
    import psutil
except ImportError:  # main() 给出安装提示
    psutil = None  # type: ignore[assignment]

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_LOG_DIR = PROJECT_ROOT / "logs" / "monitor"
BACKEND_PID_FILE = PROJECT_ROOT / "logs" / "backend.pid"  # 由 scripts/backend.sh 写入
HEALTH_PATH = "/api/v1/health"
TRAFFIC_PATH = "/__monitor/traffic"  # 与 frontend/scripts/traffic-monitor.ts 一致
INTERVAL = 60
KEEP_DAYS = 10
PROBE_TIMEOUT = 5.0
STAMP_SLACK = 2.0  # 采样时刻与计划的整分钟相差不到这么多秒，就记作整分钟
TOP_COUNT = 5
IS_LINUX = sys.platform.startswith("linux")
HEADER = (
    "# 资源监控：每分钟一组。CPU、读写、网络和请求数是这一分钟的平均值或合计，其余是记录时的值；"
    "进程的 CPU 100% 表示占满一个核心。各项说明见 README「资源监控」。"
)

T = TypeVar("T")


class SettingsError(Exception):
    """配置无法使用，监控不启动。"""


# ---------------------------------------------------------------- 配置


_SETTING_LINE = re.compile(r"""^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:"([^"]*)"|'([^']*)'|(.*))""")


def parse_flat_yaml(text: str) -> dict[str, str]:
    """与 frontend/scripts/api-target.ts 相同：只取认得的 KEY: value 行，格式错误由后端启动时报告。"""
    values: dict[str, str] = {}
    for line in text.splitlines():
        match = _SETTING_LINE.match(line)
        if match is None:
            continue
        key, double_quoted, single_quoted, plain = match.groups()
        if double_quoted is not None:
            values[key] = double_quoted
        elif single_quoted is not None:
            values[key] = single_quoted
        else:
            values[key] = re.sub(r"(^|\s+)#.*$", "", plain or "").strip()
    return values


def load_settings(environ: Mapping[str, str], project_root: Path = PROJECT_ROOT) -> dict[str, str]:
    """与后端相同：非空 ENV_FILE 指定的文件，否则 config/config.yaml；非空环境变量优先于文件。"""
    env_file = environ.get("ENV_FILE") or ""
    path = Path(env_file) if env_file else Path("config") / "config.yaml"
    if not path.is_absolute():
        path = project_root / path
    try:
        values = parse_flat_yaml(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError):
        if env_file:
            raise SettingsError(f"指定的配置文件不存在或不可读：{path}") from None
        values = {}
    values.update({key: value for key, value in environ.items() if value})
    return values


@dataclass(frozen=True)
class Targets:
    backend_url: str  # 与前端 /api 代理的目标相同
    backend_port: int  # 在本机按端口找后端进程
    frontend_port: int


def _port(value: str) -> int:
    if not re.fullmatch(r"\d{1,5}", value) or not 1 <= int(value) <= 65535:
        raise SettingsError(f"端口无效：{value}")
    return int(value)


def resolve_targets(settings: Mapping[str, str]) -> Targets:
    """后端地址与 frontend/scripts/api-target.ts 推导的代理目标相同。"""
    frontend_port = _port(settings.get("LABEL_WEB_PORT") or "5173")
    explicit = settings.get("LABEL_API_TARGET") or ""
    if explicit:
        parts = urllib.parse.urlsplit(explicit)
        try:
            port = parts.port or (443 if parts.scheme == "https" else 80)
        except ValueError:
            raise SettingsError(f"LABEL_API_TARGET 无效：{explicit}") from None
        return Targets(explicit.rstrip("/"), port, frontend_port)
    port = _port(settings.get("LABEL_PORT") or "8577")
    host = re.sub(r"^\[(.*)\]$", r"\1", settings.get("LABEL_HOST") or "127.0.0.1")
    reachable = "127.0.0.1" if host in {"0.0.0.0", "::"} else host
    shown = f"[{reachable}]" if ":" in reachable else reachable
    return Targets(f"http://{shown}:{port}", port, frontend_port)


# ---------------------------------------------------------------- 采样


def attempt(function: Callable[[], T], default: T) -> T:
    """取不到（没有权限、平台不支持、进程刚好退出）时返回 default，一项数据取不到不影响整组记录。"""
    try:
        return function()
    except (psutil.Error, OSError, RuntimeError, NotImplementedError):
        return default


def loopback_names(names: Iterable[str]) -> frozenset[str]:
    stats = attempt(psutil.net_if_stats, {})
    found = set()
    for name in names:
        flags = str(getattr(stats.get(name), "flags", "")).split(",")
        if "loopback" in flags or name == "lo" or name.lower().startswith("loopback"):
            found.add(name)
    return frozenset(found)


@dataclass(frozen=True)
class SystemSample:
    cpu: Any  # psutil.cpu_times()
    cores: list[Any]  # psutil.cpu_times(percpu=True)
    memory: Any  # psutil.virtual_memory()
    swap: Any | None  # psutil.swap_memory()
    load: tuple[float, float, float] | None  # 只有类 Unix 系统有
    disk: Any | None  # psutil.disk_io_counters()
    disk_busy: Mapping[str, int]  # 每块盘累计的繁忙毫秒数，只有 Linux 提供
    nics: Mapping[str, Any]  # psutil.net_io_counters(pernic=True)
    loopbacks: frozenset[str]


def sample_system() -> SystemSample:
    disks = attempt(lambda: psutil.disk_io_counters(perdisk=True), None) or {}
    nics = attempt(lambda: psutil.net_io_counters(pernic=True), None) or {}
    return SystemSample(
        cpu=psutil.cpu_times(),
        cores=psutil.cpu_times(percpu=True),
        memory=psutil.virtual_memory(),
        swap=attempt(psutil.swap_memory, None),
        load=attempt(os.getloadavg, None) if hasattr(os, "getloadavg") else None,
        disk=attempt(lambda: psutil.disk_io_counters(perdisk=False), None),
        disk_busy={name: value.busy_time for name, value in disks.items() if hasattr(value, "busy_time")},
        nics=nics,
        loopbacks=loopback_names(nics),
    )


@dataclass(frozen=True)
class ProcessRow:
    pid: int
    name: str
    cpu: float | None  # 累计的 CPU 秒数
    rss: int | None


ProcessKey = tuple[int, float]  # (PID, 创建时间)：PID 会被系统重新分配，加上创建时间才唯一


def sample_process_table() -> dict[ProcessKey, ProcessRow]:
    table: dict[ProcessKey, ProcessRow] = {}
    for process in psutil.process_iter(["pid", "name", "create_time", "cpu_times", "memory_info"]):
        info = process.info
        pid = info.get("pid")
        if not pid:  # Windows 的 0 号进程是“系统空闲进程”，它的 CPU 时间就是空闲时间
            continue
        times = info.get("cpu_times")
        memory = info.get("memory_info")
        table[(pid, info.get("create_time") or 0.0)] = ProcessRow(
            pid=pid,
            name=info.get("name") or "?",
            cpu=times.user + times.system if times else None,
            rss=memory.rss if memory else None,
        )
    return table


@dataclass(frozen=True)
class TreeSample:
    """一个进程连同全部子进程（如前端 Vite 的 esbuild）。"""

    pid: int
    children: int
    rss: int
    threads: int
    handles: int | None
    # (PID, 创建时间) → (累计 CPU 秒数, 累计读字节, 累计写字节)
    counters: Mapping[ProcessKey, tuple[float, int | None, int | None]]


def _handle_count(process: Any) -> int | None:
    if hasattr(process, "num_fds"):
        return attempt(process.num_fds, None)
    if hasattr(process, "num_handles"):
        return attempt(process.num_handles, None)
    return None


def _io_bytes(process: Any) -> tuple[int | None, int | None]:
    counters = getattr(process, "io_counters", None)
    io = attempt(counters, None) if counters is not None else None
    return (io.read_bytes, io.write_bytes) if io is not None else (None, None)


def sample_tree(pid: int) -> TreeSample | None:
    try:
        root = psutil.Process(pid)
    except psutil.Error:
        return None
    members = [root, *attempt(lambda: root.children(recursive=True), [])]
    rss = threads = 0
    handles: int | None = 0
    counters: dict[ProcessKey, tuple[float, int | None, int | None]] = {}
    found = 0
    for member in members:
        try:
            with member.oneshot():
                key = (member.pid, member.create_time())
                times = member.cpu_times()
                rss += member.memory_info().rss
                threads += member.num_threads()
                count = _handle_count(member)
                read, write = _io_bytes(member)
        except psutil.Error:  # 子进程刚好退出，或没有权限
            continue
        found += 1
        handles = None if handles is None or count is None else handles + count
        counters[key] = (times.user + times.system, read, write)
    if not found:
        return None
    return TreeSample(pid, len(members) - 1, rss, threads, handles, counters)


def pid_from_file(path: Path, marker: str) -> int | None:
    """PID 文件里的进程还在且命令行含 marker 时返回 PID；进程退出后 PID 可能已分给别的进程。"""
    try:
        pid = int(path.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return None
    arguments = attempt(lambda: psutil.Process(pid).cmdline(), [])
    return pid if marker in " ".join(arguments) else None


def listening_pid(port: int) -> int | None:
    """在本机监听该 TCP 端口的进程。只能看到同一用户的进程，与本程序以同一账号运行即可。"""
    for connection in attempt(lambda: psutil.net_connections(kind="tcp"), []):
        if (
            connection.status == psutil.CONN_LISTEN
            and connection.laddr
            and connection.laddr.port == port
            and connection.pid
        ):
            return connection.pid
    return None


# ---------------------------------------------------------------- 访问前后端


@dataclass(frozen=True)
class Probe:
    millis: float | None = None
    status: int | None = None
    body: bytes = b""
    error: str | None = None
    clock: float = 0.0  # 收到响应的时刻（time.monotonic）


# 访问的都是本机地址，不走环境变量里的 HTTP 代理。
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _describe_error(error: BaseException) -> str:
    reason = getattr(error, "reason", error)
    if isinstance(reason, TimeoutError):
        return f"超时（{PROBE_TIMEOUT:g} 秒无响应）"
    if isinstance(reason, ConnectionRefusedError):
        return "连接被拒绝"
    return str(reason) or type(reason).__name__


def probe(url: str, timeout: float = PROBE_TIMEOUT) -> Probe:
    # 耗时用 perf_counter：Python 3.12 及更早版本在 Windows 上 monotonic 只精确到约 16 ms
    started = time.perf_counter()
    try:
        try:
            with _OPENER.open(url, timeout=timeout) as response:
                status, body = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, body = error.code, error.read()
    except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError) as error:
        return Probe(error=_describe_error(error), clock=time.monotonic())
    millis = (time.perf_counter() - started) * 1000
    return Probe(millis=millis, status=status, body=body, clock=time.monotonic())


@dataclass(frozen=True)
class Traffic:
    """前端统计的累计值，见 frontend/scripts/traffic-monitor.ts。"""

    pid: int | None
    started: float  # 前端开始计数的时刻；变了说明前端重启过，计数从 0 开始
    frontend: Mapping[str, int]
    backend: Mapping[str, int]
    clock: float


def parse_traffic(result: Probe) -> Traffic | None:
    if result.status != 200:
        return None
    try:
        data = json.loads(result.body)
        return Traffic(
            pid=int(data["pid"]) if data.get("pid") else None,
            started=float(data["started"]),
            frontend={key: int(value) for key, value in data["frontend"].items()},
            backend={key: int(value) for key, value in data["backend"].items()},
            clock=result.clock,
        )
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


# ---------------------------------------------------------------- 一组记录


@dataclass(frozen=True)
class Snapshot:
    wall: float  # time.time()
    clock: float  # time.monotonic()，系统和进程列表的采样时刻
    system: SystemSample
    table: Mapping[ProcessKey, ProcessRow]
    tree_wall: float
    tree_clock: float  # 前后端进程的采样时刻：访问前端可能等到超时，单独记
    backend: TreeSample | None
    frontend: TreeSample | None
    backend_probe: Probe
    frontend_probe: Probe
    traffic: Traffic | None


class Record(NamedTuple):
    moment: datetime
    lines: list[str]  # 写入 HH.log 的文本
    metrics: dict[str, Any] | None  # 写入 HH.jsonl 的数值；采集出错时为 None


class Monitor:
    def __init__(self, targets: Targets, *, interval: int = INTERVAL, pid_file: Path = BACKEND_PID_FILE) -> None:
        self.targets = targets
        self.interval = interval
        self.pid_file = pid_file
        self.previous: Snapshot | None = None

    def take(self) -> Snapshot:
        wall, clock = time.time(), time.monotonic()
        system = sample_system()
        table = sample_process_table()
        frontend_probe = probe(f"http://127.0.0.1:{self.targets.frontend_port}{TRAFFIC_PATH}")
        traffic = parse_traffic(frontend_probe)
        backend_pid = pid_from_file(self.pid_file, "-m backend") or listening_pid(self.targets.backend_port)
        frontend_pid = (traffic.pid if traffic else None) or listening_pid(self.targets.frontend_port)
        tree_wall, tree_clock = time.time(), time.monotonic()
        backend = sample_tree(backend_pid) if backend_pid else None
        frontend = sample_tree(frontend_pid) if frontend_pid else None
        backend_probe = probe(self.targets.backend_url + HEALTH_PATH)
        return Snapshot(
            wall, clock, system, table, tree_wall, tree_clock,
            backend, frontend, backend_probe, frontend_probe, traffic,
        )

    def record(self, scheduled: float | None = None) -> Record | None:
        """采样一次，返回与上一次之间的一组记录；第一次只建立基线，返回 None。

        scheduled 是计划采样的时刻（整分钟）。实际时刻与它相差不到 STAMP_SLACK 秒时记作计划时刻：
        虚拟机里睡醒常会晚一点，记录时间仍应是整分钟；晚得多就记实际时刻，看得出监控被拖慢了。
        """
        current = self.take()
        previous, self.previous = self.previous, current
        if previous is None:
            return None
        stamp = current.wall
        if scheduled is not None and abs(stamp - scheduled) < STAMP_SLACK:
            stamp = scheduled
        moment = datetime.fromtimestamp(round(stamp))
        metrics = collect_metrics(previous, current, self.interval, self.targets, moment)
        return Record(moment, format_lines(metrics, moment), metrics)


# ---------------------------------------------------------------- 格式


def size(value: float) -> str:
    units = ["B", "KB", "MB", "GB", "TB"]
    unit = 0
    while value >= 1024 and unit < len(units) - 1:
        value /= 1024
        unit += 1
    return f"{value:.0f} {units[unit]}" if unit == 0 else f"{value:.1f} {units[unit]}"


def rate(bytes_per_second: float) -> str:
    return f"{size(bytes_per_second)}/s"


def bits(bytes_per_second: float) -> str:
    """换算成运营商带宽的单位，便于和购买的带宽比较；不到 0.1 Mbit/s 时不写。"""
    megabits = bytes_per_second * 8 / 1_000_000
    return f"（{megabits:.1f} Mbit/s）" if megabits >= 0.1 else ""


def percent(value: float | None) -> str:
    return "—" if value is None else f"{value:.1f}%"


def _paren(details: list[str]) -> str:
    return f"（{'，'.join(details)}）" if details else ""


def _grow(before: float, after: float) -> float:
    """累计值的增量；计数器回绕或重置时按 0 算。"""
    return max(0.0, after - before)


@dataclass(frozen=True)
class CpuShare:
    busy: float
    iowait: float | None
    steal: float | None


def cpu_share(before: Any, after: Any) -> CpuShare:
    """与 psutil.cpu_percent 的算法相同，另给出 iowait 和 steal 占比（只有 Linux 有）。"""

    def total(times: Any) -> float:
        # Linux 的 guest 时间已经计入 user 和 nice
        return sum(times) - getattr(times, "guest", 0.0) - getattr(times, "guest_nice", 0.0)

    span = total(after) - total(before)

    def share(field: str) -> float | None:
        if not hasattr(after, field):
            return None
        return 0.0 if span <= 0 else min(100.0, _grow(getattr(before, field), getattr(after, field)) / span * 100)

    idle = _grow(before.idle, after.idle) + _grow(getattr(before, "iowait", 0.0), getattr(after, "iowait", 0.0))
    busy = 0.0 if span <= 0 else min(100.0, max(0.0, (span - idle) / span * 100))
    return CpuShare(busy, share("iowait"), share("steal"))


NIC_LIMIT = 5  # 记录里最多保留几块有流量的网卡；文本只写前 3 块


def server_metrics(before: SystemSample, after: SystemSample, elapsed: float) -> dict[str, Any]:
    """服务器这一组的数值：百分比为 0–100，速率为字节/秒，取不到的项为 None。"""
    cpu = cpu_share(before.cpu, after.cpu)
    busiest = None
    if len(after.cores) > 1 and len(before.cores) == len(after.cores):
        busiest = max(cpu_share(old, new).busy for old, new in zip(before.cores, after.cores))
    swap = None
    if after.swap is not None and after.swap.total:
        paging = IS_LINUX and before.swap is not None  # 只有 Linux 统计换页
        swap = {
            "percent": after.swap.percent,
            "in": _grow(before.swap.sin, after.swap.sin) / elapsed if paging else None,
            "out": _grow(before.swap.sout, after.swap.sout) / elapsed if paging else None,
        }
    disk = None
    if before.disk is not None and after.disk is not None:
        busy = [
            (min(100.0, _grow(before.disk_busy[name], value) / (elapsed * 1000) * 100), name)
            for name, value in after.disk_busy.items()
            if name in before.disk_busy
        ]
        busiest_disk = None
        if busy:
            share, name = max(busy)
            busiest_disk = {"name": name, "percent": share}
        disk = {
            "read": _grow(before.disk.read_bytes, after.disk.read_bytes) / elapsed,
            "write": _grow(before.disk.write_bytes, after.disk.write_bytes) / elapsed,
            "busiest": busiest_disk,
        }
    nics = sorted(
        (
            _nic_metrics(name, before.nics[name], counters, elapsed)
            for name, counters in after.nics.items()
            if name in before.nics and name not in after.loopbacks
        ),
        key=lambda nic: nic["received"] + nic["sent"],
        reverse=True,
    )
    loopback = [
        _grow(before.nics[name].bytes_sent, after.nics[name].bytes_sent) / elapsed
        for name in after.loopbacks
        # Windows 不统计回环流量，计数一直是 0，不显示
        if name in before.nics and after.nics[name].bytes_sent
    ]
    return {
        "cpu": cpu.busy,
        "cores": len(after.cores),
        "busiest_core": busiest,
        "iowait": cpu.iowait,
        "steal": cpu.steal,
        "load": list(after.load) if after.load is not None else None,
        "memory": {
            "percent": after.memory.percent,
            "available": after.memory.available,
            "total": after.memory.total,
        },
        "swap": swap,
        "disk": disk,
        "nics": [nic for nic in nics if nic["received"] + nic["sent"] > 0][:NIC_LIMIT],
        "loopback": sum(loopback) if loopback else None,
    }


def _nic_metrics(name: str, before: Any, after: Any, elapsed: float) -> dict[str, Any]:
    return {
        "name": name,
        "received": _grow(before.bytes_recv, after.bytes_recv) / elapsed,
        "sent": _grow(before.bytes_sent, after.bytes_sent) / elapsed,
        "errors": int(_grow(before.errin, after.errin) + _grow(before.errout, after.errout)),
        "drops": int(_grow(before.dropin, after.dropin) + _grow(before.dropout, after.dropout)),
    }


def off_schedule(elapsed: float, interval: float) -> bool:
    """这一组实际统计的时长与计划相差较多：监控刚启动、被拖慢，或系统休眠过。"""
    return abs(elapsed - interval) > max(5.0, interval * 0.1)


def format_server_load(server: Mapping[str, Any], elapsed: float, interval: int) -> str:
    details = [f"{server['cores']} 核"]
    if server["busiest_core"] is not None:
        details.append(f"最忙核心 {server['busiest_core']:.1f}%")
    if server["iowait"] is not None:
        details.append(f"iowait {server['iowait']:.1f}%")
    if server["steal"] is not None:
        details.append(f"steal {server['steal']:.1f}%")
    parts = [f"CPU {server['cpu']:.1f}%{_paren(details)}"]
    if server["load"] is not None:
        parts.append("负载 " + " ".join(f"{value:.2f}" for value in server["load"]))
    memory = server["memory"]
    parts.append(f"内存 {memory['percent']:.1f}%（可用 {size(memory['available'])}，共 {size(memory['total'])}）")
    swap = server["swap"]
    if swap is not None:
        paging = []
        if swap["in"] is not None and swap["out"] is not None:
            paging = [f"换入 {rate(swap['in'])}", f"换出 {rate(swap['out'])}"]
        parts.append(f"交换 {swap['percent']:.1f}%{_paren(paging)}")
    if off_schedule(elapsed, interval):
        parts.append(f"统计 {elapsed:.0f} 秒")
    return "  ".join(parts)


def _nic_text(nic: Mapping[str, Any]) -> str:
    details = []
    if nic["errors"]:
        details.append(f"错误 {nic['errors']}")
    if nic["drops"]:
        details.append(f"丢包 {nic['drops']}")
    received, sent = nic["received"], nic["sent"]
    return f"{nic['name']} 收 {rate(received)}{bits(received)} 发 {rate(sent)}{bits(sent)}{_paren(details)}"


def format_server_io(server: Mapping[str, Any]) -> str:
    parts = []
    disk = server["disk"]
    if disk is not None:
        text = f"磁盘 读 {rate(disk['read'])} 写 {rate(disk['write'])}"
        if disk["busiest"] is not None:
            text += f"（最忙 {disk['busiest']['name']} {disk['busiest']['percent']:.1f}%）"
        parts.append(text)
    busy_nics = [_nic_text(nic) for nic in server["nics"][:3]]
    parts.append("网络 " + ("；".join(busy_nics) if busy_nics else "无流量"))
    if server["loopback"] is not None:
        parts.append(f"本机回环 {rate(server['loopback'])}")
    return "  ".join(parts)


def server_load(before: SystemSample, after: SystemSample, elapsed: float, interval: int) -> str:
    return format_server_load(server_metrics(before, after, elapsed), elapsed, interval)


def server_io(before: SystemSample, after: SystemSample, elapsed: float) -> str:
    return format_server_io(server_metrics(before, after, elapsed))


def tree_usage(
    before: TreeSample | None, after: TreeSample, elapsed: float, since: float
) -> tuple[float | None, float | None, float | None]:
    """这段时间里整个进程树的 CPU（100% = 一个核心）和读写速率；取不到的项为 None。

    since 是上一次采样的时刻（time.time()）：那之后才启动的进程从 0 算起，之前就有却没有基线的不计。
    """
    cpu = read = write = 0.0
    known = False
    io_known = True
    for key, (seconds, read_bytes, write_bytes) in after.counters.items():
        old = before.counters.get(key) if before is not None else None
        if old is None:
            if key[1] < since:
                continue
            old = (0.0, 0, 0)
        known = True
        cpu += _grow(old[0], seconds)
        if None in (read_bytes, write_bytes, old[1], old[2]):
            io_known = False
        else:
            read += _grow(old[1], read_bytes)
            write += _grow(old[2], write_bytes)
    if not known or elapsed <= 0:
        return None, None, None
    if not io_known:
        return cpu / elapsed * 100, None, None
    return cpu / elapsed * 100, read / elapsed, write / elapsed


def process_metrics(before: TreeSample | None, after: TreeSample, elapsed: float, since: float) -> dict[str, Any]:
    cpu, read, write = tree_usage(before, after, elapsed, since)
    return {
        "pid": after.pid,
        "children": after.children,
        "cpu": cpu,
        "memory": after.rss,
        "threads": after.threads,
        "handles": after.handles,
        "read": read,
        "write": write,
    }


def format_process(process: Mapping[str, Any]) -> list[str]:
    head = f"PID {process['pid']}" + (f"（含子进程 {process['children']} 个）" if process["children"] else "")
    parts = [head, f"CPU {percent(process['cpu'])}", f"内存 {size(process['memory'])}", f"线程 {process['threads']}"]
    if process["handles"] is not None:
        parts.append(f"句柄 {process['handles']}")
    if process["read"] is not None and process["write"] is not None:
        # Linux 是实际读写磁盘的量；Windows 的进程读写计数还包括网络和设备
        parts.append(f"{'磁盘' if IS_LINUX else 'I/O'} 读 {rate(process['read'])} 写 {rate(process['write'])}")
    return parts


def process_text(before: TreeSample | None, after: TreeSample, elapsed: float, since: float) -> list[str]:
    return format_process(process_metrics(before, after, elapsed, since))


def traffic_metrics(before: Traffic | None, after: Traffic | None, side: str, frontend_probe: Probe) -> dict[str, Any]:
    """前端统计的网络和请求数。status：ok、no_frontend（前端无响应）、unsupported（前端没有统计插件）、
    warming_up（第一组，下一组开始统计）、unknown。"""
    if after is None:
        # 旧版前端把不认识的地址当作页面返回
        return {"status": "no_frontend" if frontend_probe.error is not None else "unsupported"}
    if before is None:
        return {"status": "warming_up"}
    elapsed = after.clock - before.clock
    if elapsed <= 0:
        return {"status": "unknown"}
    restarted = before.started != after.started or before.pid != after.pid
    old, new = getattr(before, side), getattr(after, side)

    def grown(key: str) -> int:
        value = new.get(key, 0)
        return value if restarted else max(0, value - old.get(key, 0))  # 前端重启过就从 0 算起

    result: dict[str, Any] = {
        "status": "ok",
        "received": grown("received") / elapsed,
        "sent": grown("sent") / elapsed,
        "requests": grown("requests"),
        "active": new.get("active", 0),
    }
    if side == "frontend":
        result["connections"] = new.get("connections", 0)
        result["clients"] = new.get("clients", 0)
    return result


_TRAFFIC_STATUS_TEXT = {
    "no_frontend": "网络 未知（前端无响应）",
    "unsupported": "网络 未知（前端没有提供统计，更新代码后要重启前端）",
    "warming_up": "网络 下一组开始统计",
    "unknown": "网络 未知",
}


def format_traffic(traffic: Mapping[str, Any]) -> list[str]:
    if traffic["status"] != "ok":
        return [_TRAFFIC_STATUS_TEXT[traffic["status"]]]
    parts = [
        f"网络 收 {rate(traffic['received'])} 发 {rate(traffic['sent'])}",
        f"请求 {traffic['requests']}",
        f"进行中 {traffic['active']}",
    ]
    if "connections" in traffic:
        parts += [f"连接 {traffic['connections']}", f"客户端 {traffic['clients']}"]
    return parts


def traffic_text(before: Traffic | None, after: Traffic | None, side: str, frontend_probe: Probe) -> list[str]:
    return format_traffic(traffic_metrics(before, after, side, frontend_probe))


def probe_metrics(result: Probe) -> dict[str, Any]:
    if result.error is not None:
        return {"millis": None, "status": None, "error": result.error, "degraded": False}
    return {
        "millis": result.millis or 0.0,
        "status": result.status,
        "error": None,
        "degraded": result.status != 200 and b'"degraded"' in result.body,
    }


def format_probe(response: Mapping[str, Any]) -> str:
    if response["error"] is not None:
        return f"响应 失败：{response['error']}"
    millis = response["millis"]
    text = f"响应 {millis:.1f} ms" if millis < 10 else f"响应 {millis:.0f} ms"
    if response["status"] != 200:
        text += f"（HTTP {response['status']}{'，数据目录不可用' if response['degraded'] else ''}）"
    return text


def probe_text(result: Probe) -> str:
    return format_probe(probe_metrics(result))


def service_metrics(before: Snapshot, after: Snapshot, targets: Targets, side: str) -> dict[str, Any]:
    """后端或前端一行的数值。后端的网络由前端统计：前端转发给后端的请求和后端返回的数据。"""
    tree_before, tree_after = (before.backend, after.backend) if side == "backend" else (before.frontend, after.frontend)
    process = None
    if tree_after is not None:
        process = process_metrics(tree_before, tree_after, after.tree_clock - before.tree_clock, before.tree_wall)
    return {
        "port": targets.backend_port if side == "backend" else targets.frontend_port,
        "process": process,
        "traffic": traffic_metrics(before.traffic, after.traffic, side, after.frontend_probe),
        "response": probe_metrics(after.backend_probe if side == "backend" else after.frontend_probe),
    }


def format_service(service: Mapping[str, Any]) -> str:
    if service["process"] is None:
        parts = [f"未找到进程（本机没有进程监听端口 {service['port']}）"]
    else:
        parts = format_process(service["process"])
    parts += format_traffic(service["traffic"])
    parts.append(format_probe(service["response"]))
    return "  ".join(parts)


def backend_line(before: Snapshot, after: Snapshot, targets: Targets) -> str:
    return format_service(service_metrics(before, after, targets, "backend"))


def frontend_line(before: Snapshot, after: Snapshot, targets: Targets) -> str:
    return format_service(service_metrics(before, after, targets, "frontend"))


_INTERPRETER = re.compile(r"^(python[\d.]*w?|node|java|bash|sh|perl|ruby|php)(\.exe)?$", re.IGNORECASE)


def short_command(arguments: list[str]) -> str:
    """解释器进程的脚本名或模块名，便于认出是哪个程序，如 -m backend、vite.js、train.py。"""
    def name(path: str) -> str:
        return os.path.basename(path.replace("\\", "/"))

    rest = arguments[1:]
    for index, argument in enumerate(rest):
        if argument in {"-m", "-jar"} and index + 1 < len(rest):
            return f"{argument} {name(rest[index + 1])}"
        if argument == "-c":
            return "-c"
        if not argument or argument.startswith("-"):
            continue
        return name(argument)
    return ""


def describe(row: ProcessRow) -> str:
    label = f"{row.name}[{row.pid}]"
    if _INTERPRETER.match(row.name):
        command = short_command(attempt(lambda: psutil.Process(row.pid).cmdline(), []))
        if command:
            label += f" {command}"
    return label


def top_cpu_rows(
    before: Mapping[ProcessKey, ProcessRow], after: Mapping[ProcessKey, ProcessRow], elapsed: float, since: float
) -> list[dict[str, Any]]:
    usage = []
    for key, row in after.items():
        if row.cpu is None:
            continue
        old = before.get(key)
        if old is not None and old.cpu is not None:
            seconds = _grow(old.cpu, row.cpu)
        elif key[1] >= since:
            seconds = row.cpu
        else:
            continue
        usage.append((seconds / elapsed * 100, row))
    usage.sort(key=lambda item: item[0], reverse=True)
    return [{"pid": row.pid, "label": describe(row), "cpu": share} for share, row in usage[:TOP_COUNT]]


def top_memory_rows(table: Mapping[ProcessKey, ProcessRow]) -> list[dict[str, Any]]:
    rows = sorted((row for row in table.values() if row.rss), key=lambda row: row.rss or 0, reverse=True)
    return [{"pid": row.pid, "label": describe(row), "memory": row.rss or 0} for row in rows[:TOP_COUNT]]


def format_top_cpu(rows: list[Mapping[str, Any]]) -> str:
    return "  ".join(f"{row['cpu']:.1f}% {row['label']}" for row in rows) or "无数据"


def format_top_memory(rows: list[Mapping[str, Any]]) -> str:
    return "  ".join(f"{size(row['memory'])} {row['label']}" for row in rows) or "无数据"


def top_cpu(before: Mapping[ProcessKey, ProcessRow], after: Mapping[ProcessKey, ProcessRow], elapsed: float, since: float) -> str:
    return format_top_cpu(top_cpu_rows(before, after, elapsed, since))


def top_memory(table: Mapping[ProcessKey, ProcessRow]) -> str:
    return format_top_memory(top_memory_rows(table))


def collect_metrics(before: Snapshot, after: Snapshot, interval: int, targets: Targets, moment: datetime) -> dict[str, Any]:
    """一组记录的全部数值，写入 HH.jsonl 供页面读取；某一项出错时该项为 {"error": "..."}。"""
    elapsed = after.clock - before.clock
    sections: list[tuple[str, Callable[[], Any]]] = [
        ("server", lambda: server_metrics(before.system, after.system, elapsed)),
        ("backend", lambda: service_metrics(before, after, targets, "backend")),
        ("frontend", lambda: service_metrics(before, after, targets, "frontend")),
        ("top_cpu", lambda: top_cpu_rows(before.table, after.table, elapsed, before.wall)),
        ("top_memory", lambda: top_memory_rows(after.table)),
    ]
    metrics: dict[str, Any] = {"time": moment.isoformat(timespec="seconds"), "interval": interval, "elapsed": elapsed}
    for key, build in sections:
        try:
            metrics[key] = build()
        except Exception as error:  # noqa: BLE001 — 一项出错不影响其他各项
            metrics[key] = {"error": repr(error)}
    return metrics


def format_lines(metrics: Mapping[str, Any], moment: datetime) -> list[str]:
    """把一组数值写成日志里的 6 行文本。"""
    stamp = moment.strftime("%Y-%m-%d %H:%M:%S")
    elapsed, interval = metrics["elapsed"], metrics["interval"]
    sections: list[tuple[str, str, Callable[[Any], str]]] = [
        ("服务器", "server", lambda server: format_server_load(server, elapsed, interval)),
        ("服务器", "server", format_server_io),
        ("后端", "backend", format_service),
        ("前端", "frontend", format_service),
        ("CPU 前五", "top_cpu", format_top_cpu),
        ("内存前五", "top_memory", format_top_memory),
    ]
    lines = []
    for subject, key, build in sections:
        value = metrics[key]
        try:
            if isinstance(value, dict) and "error" in value:
                raise RuntimeError(value["error"])
            body = build(value)
        except Exception as error:  # noqa: BLE001 — 一项出错不影响其他各项
            body = f"统计出错：{error}"
        lines.append(f"{stamp} {subject}  {body}")
    return lines


def format_record(before: Snapshot, after: Snapshot, interval: int, targets: Targets, moment: datetime) -> list[str]:
    return format_lines(collect_metrics(before, after, interval, targets, moment), moment)


# ---------------------------------------------------------------- 写文件


_DAY_DIR = re.compile(r"\d{4}-\d{2}-\d{2}")


def _json_ready(value: Any) -> Any:
    """浮点数保留 3 位小数，无穷大和 NaN 写成 null，让每行都是标准 JSON。"""
    if isinstance(value, float):
        return round(value, 3) if math.isfinite(value) else None
    if isinstance(value, dict):
        return {key: _json_ready(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_ready(item) for item in value]
    return value


class LogWriter:
    """写入 <目录>/YYYY-MM-DD/HH.log（文本）和 HH.jsonl（每组一行 JSON，供资源监控页面读取）；
    每天第一次写入时删除超过保留天数的日期文件夹。

    每次写入都重新打开文件，不长期占用：Windows 上也能随时查看、复制或删除记录。
    """

    def __init__(self, directory: Path, keep_days: int = KEEP_DAYS) -> None:
        self.directory = directory
        self.keep_days = keep_days
        self._cleaned: date | None = None

    def path_for(self, moment: datetime) -> Path:
        return self.directory / moment.strftime("%Y-%m-%d") / f"{moment:%H}.log"

    def write(self, moment: datetime, lines: list[str], metrics: Mapping[str, Any] | None = None) -> Path:
        path = self.path_for(moment)
        path.parent.mkdir(parents=True, exist_ok=True)
        is_new = not path.exists()
        with path.open("a", encoding="utf-8", errors="backslashreplace", newline="\n") as handle:
            if is_new:
                handle.write(HEADER + "\n")
            handle.write("".join(f"{line}\n" for line in lines))
        if metrics is not None:
            record = json.dumps(_json_ready(metrics), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            # 整行一次写入；页面读到写了一半的行时跳过
            with path.with_suffix(".jsonl").open("a", encoding="utf-8", errors="backslashreplace", newline="\n") as handle:
                handle.write(record + "\n")
        if self._cleaned != moment.date():
            self.remove_expired(moment.date())
            self._cleaned = moment.date()
        return path

    def remove_expired(self, today: date) -> None:
        oldest = today - timedelta(days=self.keep_days - 1)
        for entry in self.directory.iterdir():
            if not entry.is_dir() or not _DAY_DIR.fullmatch(entry.name):
                continue  # 不是本脚本建的文件夹
            try:
                day = date.fromisoformat(entry.name)
            except ValueError:
                continue
            if day < oldest:
                shutil.rmtree(entry, ignore_errors=True)  # 文件被占用时留到明天再删


# ---------------------------------------------------------------- 入口


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="每分钟记录服务器、后端和前端的 CPU、内存、磁盘和网络占用。")
    parser.add_argument(
        "--log-dir",
        type=Path,
        default=DEFAULT_LOG_DIR,
        help="记录写入 <目录>/YYYY-MM-DD/HH.log 和 HH.jsonl（默认：logs/monitor，相对路径从仓库根目录算起）",
    )
    parser.add_argument("--interval", type=int, default=INTERVAL, help=f"每隔几秒记录一组（默认：{INTERVAL}）")
    parser.add_argument("--keep-days", type=int, default=KEEP_DAYS, help=f"保留最近几天的记录，含当天（默认：{KEEP_DAYS}）")
    parser.add_argument("--once", action="store_true", help="统计一个间隔后把这一组打印到终端并退出，不写文件")
    return parser


def record_safely(monitor: Monitor, scheduled: float | None = None) -> Record | None:
    try:
        return monitor.record(scheduled)
    except Exception as error:  # noqa: BLE001 — 这一组采集失败就记一行，下一组照常
        moment = datetime.now().replace(microsecond=0)
        return Record(moment, [f"# {moment:%Y-%m-%d %H:%M:%S} 采集出错：{error!r}"], None)


def sleep_to_boundary(interval: int) -> float:
    """睡到下一个整间隔（间隔 60 秒时就是整分钟），记录时间好读；返回这个时刻。"""
    boundary = (time.time() // interval + 1) * interval
    time.sleep(max(0.0, boundary - time.time()))
    return boundary


def run_forever(monitor: Monitor, writer: LogWriter, interval: int) -> None:
    if interval - time.time() % interval < interval / 2:
        # 离下一个整分钟太近：第一组只统计几秒，数据波动大，从下一个整分钟重新开始
        record_safely(monitor, sleep_to_boundary(interval))
    while True:
        result = record_safely(monitor, sleep_to_boundary(interval))
        if result is None:
            continue
        try:
            writer.write(result.moment, result.lines, result.metrics)
        except OSError as error:
            print(f"写入记录失败：{error}", file=sys.stderr, flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    if args.interval < 1:
        parser.error("--interval 至少为 1 秒。")
    if args.keep_days < 1:
        parser.error("--keep-days 至少为 1 天。")
    if psutil is None:
        print(
            "错误：缺少 psutil。请用后端所用的 Python 安装依赖：python -m pip install -r requirements.txt",
            file=sys.stderr,
        )
        return 2
    try:
        targets = resolve_targets(load_settings(os.environ))
    except SettingsError as error:
        print(f"错误：{error}", file=sys.stderr)
        return 2
    monitor = Monitor(targets, interval=args.interval)

    if args.once:
        monitor.record()
        time.sleep(args.interval)
        result = monitor.record()
        print("\n".join(result.lines if result else []))
        return 0

    log_dir = args.log_dir if args.log_dir.is_absolute() else PROJECT_ROOT / args.log_dir
    writer = LogWriter(log_dir, args.keep_days)
    started = datetime.now().replace(microsecond=0)
    try:
        writer.write(
            started,
            [
                f"# {started:%Y-%m-%d %H:%M:%S} 监控启动（PID {os.getpid()}），每 {args.interval} 秒一组；"
                f"后端 {targets.backend_url}，前端端口 {targets.frontend_port}"
            ],
        )
    except OSError as error:
        print(f"错误：无法写入 {log_dir}：{error}", file=sys.stderr)
        return 2
    try:
        monitor.record()  # 建立基线，下一组起才有速率
    except Exception as error:  # noqa: BLE001 — 下一组会重试
        print(f"第一次采集失败：{error!r}", file=sys.stderr, flush=True)
    # scripts/monitor.sh 从这一行取得 PID
    print(f"资源监控已启动（PID {os.getpid()}）：{log_dir}", flush=True)
    run_forever(monitor, writer, args.interval)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0) from None
