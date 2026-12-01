#!/usr/bin/env bash
# 只打印警告，始终以 0 退出。
set -uo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
INDEX_FILE="${PROJECT_DIR}/annotation_app/static/index.html"
BUILD_INFO="${PROJECT_DIR}/annotation_app/static/.build-info"

if [[ ! -f "${INDEX_FILE}" ]]; then
  echo "前端尚未构建，页面将无法打开。请运行 ./build_frontend.sh" >&2
fi

if git -C "${PROJECT_DIR}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  expected="$(git -C "${PROJECT_DIR}" rev-parse --verify HEAD:frontend 2>/dev/null || true)"
  if [[ -n "${expected}" ]]; then
    actual=""
    if [[ -f "${BUILD_INFO}" ]]; then
      actual="$(tr -d '[:space:]' < "${BUILD_INFO}")"
    fi
    if [[ "${actual}" != "${expected}" ]]; then
      echo "前端构建与当前代码不一致，请运行 ./build_frontend.sh 后再重启" >&2
    fi
  fi
fi

exit 0
