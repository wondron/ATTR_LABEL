"""供 Python 测试使用的最小前端构建产物夹具。"""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient


INDEX_ASSET_PATH = "/static/assets/index-test.js"
SHOOTING_PLAN_ASSET_PATH = "/static/assets/shooting-plan-test.js"
MONITOR_ASSET_PATH = "/static/assets/monitor-test.js"
HTML_CACHE_CONTROL = "no-store, max-age=0"
ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable"
MISSING_FRONTEND_HINT = "./build_frontend.sh"
MISSING_FRONTEND_MESSAGE = (
    "前端尚未构建，请在服务器上运行 ./build_frontend.sh 后刷新页面。"
)


def write_fake_frontend_build(directory: str | Path) -> Path:
    static_dir = Path(directory)
    assets_dir = static_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    (static_dir / "index.html").write_text(
        "<!DOCTYPE html>\n"
        '<html lang="zh-CN">\n'
        "<head><meta charset=\"utf-8\"><title>食物图像多属性标注台</title></head>\n"
        "<body>\n"
        '<div id="app"></div>\n'
        f'<script type="module" src="{INDEX_ASSET_PATH}"></script>\n'
        "</body>\n"
        "</html>\n",
        encoding="utf-8",
    )
    (static_dir / "shooting-plan.html").write_text(
        "<!DOCTYPE html>\n"
        '<html lang="zh-CN">\n'
        "<head><meta charset=\"utf-8\"><title>拍摄计划 · 多属性标注台</title></head>\n"
        "<body>\n"
        '<div id="app"></div>\n'
        f'<script type="module" src="{SHOOTING_PLAN_ASSET_PATH}"></script>\n'
        "</body>\n"
        "</html>\n",
        encoding="utf-8",
    )
    (static_dir / "monitor.html").write_text(
        "<!DOCTYPE html>\n"
        '<html lang="zh-CN">\n'
        "<head><meta charset=\"utf-8\"><title>资源监控 · 多属性标注台</title></head>\n"
        "<body>\n"
        '<div id="app"></div>\n'
        f'<script type="module" src="{MONITOR_ASSET_PATH}"></script>\n'
        "</body>\n"
        "</html>\n",
        encoding="utf-8",
    )
    (assets_dir / "index-test.js").write_text("export {};\n", encoding="utf-8")
    (assets_dir / "monitor-test.js").write_text("export {};\n", encoding="utf-8")
    (assets_dir / "shooting-plan-test.js").write_text("export {};\n", encoding="utf-8")
    return static_dir


def assert_page_and_hashed_asset(
    test_case,
    client: TestClient,
    page_path: str,
    asset_path: str,
    *,
    expected_text: str,
) -> None:
    page = client.get(page_path)
    test_case.assertEqual(page.status_code, 200, page.text)
    test_case.assertEqual(page.headers["cache-control"], HTML_CACHE_CONTROL)
    test_case.assertIn(expected_text, page.text)
    test_case.assertIn(f'src="{asset_path}"', page.text)
    asset = client.get(asset_path)
    test_case.assertEqual(asset.status_code, 200, asset_path)
    test_case.assertEqual(asset.headers["cache-control"], ASSET_CACHE_CONTROL)
    test_case.assertNotIn("pragma", {key.lower() for key in asset.headers.keys()})
    test_case.assertNotIn("expires", {key.lower() for key in asset.headers.keys()})
