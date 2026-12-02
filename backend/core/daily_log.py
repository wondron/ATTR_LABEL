"""后台运行时，把标准输出和标准错误按日期写入不同的日志文件。"""

from __future__ import annotations

import io
import re
import sys
import threading
from datetime import date, timedelta
from pathlib import Path
from typing import TextIO

KEEP_DAYS = 5  # 保留最近几天的日志，含当天


class DailyLogStream(io.TextIOBase):
    """写入 ``backend-YYYY-MM-DD.log``；跨天后的第一次写入换到新文件，并删除过期的旧文件。

    每天直接写新文件，而不是给旧文件改名：Windows 不能给正在写的文件改名。
    """

    def __init__(self, directory: Path) -> None:
        self._directory = directory
        self._lock = threading.Lock()
        self._date: date | None = None
        self._file: TextIO | None = None

    def writable(self) -> bool:
        return True

    def write(self, text: str) -> int:
        with self._lock:
            today = date.today()
            if self._file is None or today != self._date:
                path = self._directory / f"backend-{today.isoformat()}.log"
                opened = path.open("a", encoding="utf-8", errors="backslashreplace", newline="\n")
                if self._file is not None:
                    self._file.close()
                self._file, self._date = opened, today
                self._remove_expired(today)
            self._file.write(text)
            self._file.flush()
        return len(text)

    def _remove_expired(self, today: date) -> None:
        oldest = today - timedelta(days=KEEP_DAYS - 1)
        for path in self._directory.iterdir():
            match = re.fullmatch(r"backend-(\d{4}-\d{2}-\d{2})\.log", path.name)
            try:
                if match and date.fromisoformat(match[1]) < oldest:
                    path.unlink()
            except (OSError, ValueError):
                continue  # 文件被占用时下次换文件再删；日期不合法的文件不是本程序写的


def redirect_output_to_daily_logs(directory: Path) -> None:
    """须在创建 uvicorn.Config 之前调用：它的日志处理器会取当时的 sys.stdout / sys.stderr。"""
    directory.mkdir(parents=True, exist_ok=True)
    sys.stdout = sys.stderr = DailyLogStream(directory)
