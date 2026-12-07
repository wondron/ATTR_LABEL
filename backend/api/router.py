"""汇总 /api/v1 路由。"""

from __future__ import annotations

from fastapi import APIRouter

from backend.api.annotations import router as annotations_router
from backend.api.config import router as config_router
from backend.api.directories import router as directories_router
from backend.api.download import router as download_router
from backend.api.export import router as export_router
from backend.api.health import router as health_router
from backend.api.images import router as images_router
from backend.api.monitor import router as monitor_router
from backend.api.shooting_plan import router as shooting_plan_router
from backend.api.statistics import router as statistics_router

api_router = APIRouter()
api_router.include_router(config_router)
api_router.include_router(shooting_plan_router)
api_router.include_router(directories_router)
api_router.include_router(images_router)
api_router.include_router(statistics_router)
api_router.include_router(export_router)
api_router.include_router(download_router)
api_router.include_router(annotations_router)
api_router.include_router(health_router)
api_router.include_router(monitor_router)
