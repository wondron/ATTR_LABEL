"""资源监控 API：读取 scripts/resource_monitor.py 写下的记录。"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from backend.services.monitor_records import MONITOR_HOURS, load_monitor_summary

router = APIRouter()


@router.get("/monitor")
def get_monitor(request: Request, hours: int = Query(1)) -> dict[str, Any]:
    # 读文件放在线程池里执行，不占用事件循环
    if hours not in MONITOR_HOURS:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_monitor_hours", "message": "时间范围只能是 1、6 或 24 小时"},
        )
    return load_monitor_summary(request.app.state.monitor_dir, datetime.now(), hours)
