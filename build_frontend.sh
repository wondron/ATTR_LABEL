#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${ENV_FILE:-${PROJECT_DIR}/.env}"
[[ "${ENV_FILE}" == /* ]] || ENV_FILE="${PROJECT_DIR}/${ENV_FILE}"

die() {
  echo "错误：$*" >&2
  exit 2
}

if [[ -r "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

node_dir=""
if [[ -n "${NODE_BIN_DIR:-}" ]]; then
  node_dir="${NODE_BIN_DIR}"
  [[ "${node_dir}" == /* ]] || node_dir="${PROJECT_DIR}/${node_dir}"
elif [[ -n "${CONDA_ENV_NAME:-}" && -n "${CONDA_BASE_DIR:-}" ]]; then
  if [[ "${CONDA_ENV_NAME}" == "base" ]]; then
    candidate="${CONDA_BASE_DIR}/bin"
  else
    candidate="${CONDA_BASE_DIR}/envs/${CONDA_ENV_NAME}/bin"
  fi
  if [[ -x "${candidate}/node" ]]; then
    node_dir="${candidate}"
  fi
fi

if [[ -n "${node_dir}" ]]; then
  PATH="${node_dir}:${PATH}"
  export PATH
fi

install_hint="请安装 Node.js 22 或更高版本，例如：conda install -n ${CONDA_ENV_NAME:-<环境名>} -c conda-forge \"nodejs>=22\"。也可以使用系统包或 nvm，然后在 .env 中设置 NODE_BIN_DIR。"

if ! command -v node >/dev/null 2>&1; then
  die "找不到 Node.js。${install_hint}"
fi

node_version="$(node -v)"
node_version="${node_version#v}"
major="${node_version%%.*}"
if [[ ! "${major}" =~ ^[0-9]+$ ]] || (( major < 22 )); then
  die "Node.js 主版本需为 22 或更高，当前为 ${node_version}。${install_hint}"
fi

cd -- "${PROJECT_DIR}/frontend"
npm ci
npm run build
