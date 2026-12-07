"""读取资源监控（scripts/resource_monitor.py）写下的记录，供资源监控页面显示。

监控每分钟往 logs/monitor/YYYY-MM-DD/HH.jsonl 追加一行 JSON。这里按时间范围读取，整理成页面画趋势图
用的序列；最新一组原样返回，页面据此显示当前数值和前五的进程。
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from backend.core.constants import PROJECT_ROOT

MONITOR_DIR = PROJECT_ROOT / "logs" / "monitor"
MONITOR_HOURS = (1, 6, 24)
LATEST_SEARCH_HOURS = 10 * 24  # 监控只保留最近 10 天

# 序列名 → 记录里的路径
SERIES_PATHS: dict[str, tuple[str | int, ...]] = {
    "server_cpu": ("server", "cpu"),
    "server_busiest_core": ("server", "busiest_core"),
    "server_iowait": ("server", "iowait"),
    "server_steal": ("server", "steal"),
    "server_load": ("server", "load", 0),
    "server_memory": ("server", "memory", "percent"),
    "server_swap_in": ("server", "swap", "in"),
    "server_swap_out": ("server", "swap", "out"),
    "disk_read": ("server", "disk", "read"),
    "disk_write": ("server", "disk", "write"),
    "disk_busy": ("server", "disk", "busiest", "percent"),
    "backend_cpu": ("backend", "process", "cpu"),
    "backend_memory": ("backend", "process", "memory"),
    "backend_response": ("backend", "response", "millis"),
    "backend_requests": ("backend", "traffic", "requests"),
    "backend_received": ("backend", "traffic", "received"),
    "backend_sent": ("backend", "traffic", "sent"),
    "frontend_cpu": ("frontend", "process", "cpu"),
    "frontend_memory": ("frontend", "process", "memory"),
    "frontend_response": ("frontend", "response", "millis"),
    "frontend_requests": ("frontend", "traffic", "requests"),
    "frontend_received": ("frontend", "traffic", "received"),
    "frontend_sent": ("frontend", "traffic", "sent"),
    "frontend_clients": ("frontend", "traffic", "clients"),
}


def _lookup(record: Any, path: Iterable[str | int]) -> Any:
    value = record
    for key in path:
        if isinstance(key, int):
            if not isinstance(value, list) or key >= len(value):
                return None
        elif not isinstance(value, dict):
            return None
        value = value[key] if isinstance(key, int) else value.get(key)
    return value


def _number(value: Any) -> float | int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value


def _hour_records(directory: Path, hour: datetime) -> list[tuple[datetime, dict[str, Any]]]:
    """某一小时文件里的各组；文件不存在时为空，跳过写了一半或无法识别的行。"""
    path = directory / f"{hour:%Y-%m-%d}" / f"{hour:%H}.jsonl"
    try:
        with path.open(encoding="utf-8", errors="replace") as handle:
            lines = handle.readlines()
    except OSError:
        return []
    records = []
    for line in lines:
        try:
            record = json.loads(line)
            moment = datetime.fromisoformat(record["time"])
        except (ValueError, KeyError, TypeError):
            continue
        if isinstance(record, dict):
            records.append((moment, record))
    return records


def read_records(directory: Path, start: datetime, end: datetime) -> list[dict[str, Any]]:
    """读取 start 之后、end 及之前的记录，按时间排序。"""
    records: list[tuple[datetime, dict[str, Any]]] = []
    hour = start.replace(minute=0, second=0, microsecond=0)
    while hour <= end:
        records += [(moment, record) for moment, record in _hour_records(directory, hour) if start < moment <= end]
        hour += timedelta(hours=1)
    records.sort(key=lambda item: item[0])
    return [record for _, record in records]


def find_latest(directory: Path, end: datetime, search_hours: int = LATEST_SEARCH_HOURS) -> dict[str, Any] | None:
    """end 及之前最新的一组，从 end 所在的小时往前找；监控停了很久时页面据此说明最后一次记录的时间。"""
    hour = end.replace(minute=0, second=0, microsecond=0)
    for _ in range(search_hours + 1):
        found = [(moment, record) for moment, record in _hour_records(directory, hour) if moment <= end]
        if found:
            return max(found, key=lambda item: item[0])[1]
        hour -= timedelta(hours=1)
    return None


def busiest_interface(records: list[dict[str, Any]]) -> str | None:
    """这段时间里收发总量最大的网卡，趋势图画它。"""
    totals: dict[str, float] = {}
    for record in records:
        nics = _lookup(record, ("server", "nics"))
        for nic in nics if isinstance(nics, list) else []:
            if not isinstance(nic, dict) or not isinstance(nic.get("name"), str):
                continue
            amount = (_number(nic.get("received")) or 0) + (_number(nic.get("sent")) or 0)
            totals[nic["name"]] = totals.get(nic["name"], 0) + amount
    return max(totals, key=lambda name: totals[name]) if totals else None


def _interface_rates(record: dict[str, Any], name: str | None) -> tuple[float | None, float | None]:
    nics = _lookup(record, ("server", "nics"))
    if name is None or not isinstance(nics, list):
        return None, None
    for nic in nics:
        if isinstance(nic, dict) and nic.get("name") == name:
            return _number(nic.get("received")), _number(nic.get("sent"))
    return 0, 0  # 只记录有流量的网卡，没记就是这一分钟没有流量


def _failed(record: dict[str, Any], side: str) -> bool:
    response = _lookup(record, (side, "response"))
    return isinstance(response, dict) and response.get("error") is not None


def summarize(records: list[dict[str, Any]], latest: dict[str, Any] | None) -> dict[str, Any]:
    interface = busiest_interface(records)
    series: dict[str, list[Any]] = {"time": [record["time"] for record in records]}
    for name, path in SERIES_PATHS.items():
        series[name] = [_number(_lookup(record, path)) for record in records]
    rates = [_interface_rates(record, interface) for record in records]
    series["network_received"] = [received for received, _ in rates]
    series["network_sent"] = [sent for _, sent in rates]
    series["backend_failed"] = [_failed(record, "backend") for record in records]
    series["frontend_failed"] = [_failed(record, "frontend") for record in records]
    return {
        "latest": latest,
        "network_interface": interface,
        "series": series,
    }


def load_monitor_summary(directory: Path, now: datetime, hours: int) -> dict[str, Any]:
    """所选时间范围内的序列，以及最新的一组（不限于这个范围，监控停了也能看到最后一次记录）。"""
    # 记录时间是计划的整分钟，可能比写入时刻早一两秒；终点放宽一分钟，免得漏掉刚写的一组
    end = now + timedelta(minutes=1)
    records = read_records(directory, now - timedelta(hours=hours), end)
    latest = records[-1] if records else find_latest(directory, end)
    return {"now": now.isoformat(timespec="seconds"), "hours": hours, **summarize(records, latest)}
