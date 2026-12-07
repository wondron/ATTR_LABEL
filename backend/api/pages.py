"""标注台、拍摄计划与资源监控页面。"""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse, Response

router = APIRouter()


def missing_frontend_page() -> HTMLResponse:
    return HTMLResponse(
        (
            "<!DOCTYPE html><html lang=\"zh-CN\"><head>"
            "<meta charset=\"utf-8\"><title>前端尚未构建</title></head><body>"
            "<p>前端尚未构建，请在服务器上运行 ./build_frontend.sh 后刷新页面。</p>"
            "</body></html>"
        ),
        status_code=503,
    )


def frontend_page(request: Request, filename: str) -> Response:
    page_path = request.app.state.static_dir / filename
    if page_path.is_file():
        return FileResponse(page_path, media_type="text/html")
    return missing_frontend_page()


@router.get("/shooting-plan", include_in_schema=False, response_model=None)
async def shooting_plan_page(request: Request) -> Response:
    return frontend_page(request, "shooting-plan.html")


@router.get("/monitor", include_in_schema=False, response_model=None)
async def monitor_page(request: Request) -> Response:
    return frontend_page(request, "monitor.html")


@router.get("/", include_in_schema=False, response_model=None)
async def index(request: Request) -> Response:
    return frontend_page(request, "index.html")
