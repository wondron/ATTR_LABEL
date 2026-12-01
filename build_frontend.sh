#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

die() {
  echo "错误：$*" >&2
  exit 2
}

is_absolute_path() {
  local value="$1"
  [[ "${value}" == /* || "${value}" =~ ^[A-Za-z]:[\\/] ]]
}

resolve_from_project() {
  local value="$1"
  if [[ -z "${value}" ]]; then
    printf '%s' "${value}"
    return
  fi
  if is_absolute_path "${value}"; then
    printf '%s' "${value}"
  else
    printf '%s' "${PROJECT_DIR}/${value}"
  fi
}

is_readable_file() {
  [[ -f "$1" && -r "$1" ]]
}

strip_unquoted_inline_comment() {
  local line="$1"
  local in_single=0
  local in_double=0
  local i ch
  local len=${#line}
  for ((i = 0; i < len; i++)); do
    ch="${line:i:1}"
    if [[ "${ch}" == "'" && "${in_double}" -eq 0 ]]; then
      in_single=$((1 - in_single))
    elif [[ "${ch}" == '"' && "${in_single}" -eq 0 ]]; then
      in_double=$((1 - in_double))
    elif [[ "${ch}" == "#" && "${in_single}" -eq 0 && "${in_double}" -eq 0 ]]; then
      if [[ "${i}" -eq 0 || "${line:i-1:1}" =~ [[:space:]] ]]; then
        printf '%s' "${line:0:i}"
        return
      fi
    fi
  done
  printf '%s' "${line}"
}

apply_yaml_file() {
  local file_path="$1"
  local line_no=0
  local raw line key value first last
  while IFS= read -r raw || [[ -n "${raw}" ]]; do
    line_no=$((line_no + 1))
    line="${raw%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [[ -z "${line}" || "${line}" == \#* ]] && continue
    [[ "${line}" == "---" || "${line}" == "..." ]] && continue
    line="$(strip_unquoted_inline_comment "${line}")"
    line="${line%"${line##*[![:space:]]}"}"
    [[ -z "${line}" ]] && continue
    if [[ ! "${line}" =~ ^([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*:[[:space:]]*(.*)$ ]]; then
      die "配置文件格式无效（第 ${line_no} 行，需要扁平的 KEY: value）：${file_path}"
    fi
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
    if [[ ${#value} -ge 2 ]]; then
      first="${value:0:1}"
      last="${value:$((${#value} - 1)):1}"
      if [[ ( "${first}" == '"' && "${last}" == '"' ) || ( "${first}" == "'" && "${last}" == "'" ) ]]; then
        value="${value:1:$((${#value} - 2))}"
      fi
    fi
    if [[ -z "${!key+x}" || -z "${!key}" ]]; then
      export "${key}=${value}"
    fi
  done < "${file_path}"
}

if [[ -n "${ENV_FILE:-}" ]]; then
  LOADED_CONFIG="$(resolve_from_project "${ENV_FILE}")"
  if ! is_readable_file "${LOADED_CONFIG}"; then
    die "指定的配置文件不存在或不可读：${LOADED_CONFIG}"
  fi
else
  LOADED_CONFIG=""
  if is_readable_file "${PROJECT_DIR}/config/config.yaml"; then
    LOADED_CONFIG="${PROJECT_DIR}/config/config.yaml"
  fi
fi

if [[ -n "${LOADED_CONFIG}" ]]; then
  apply_yaml_file "${LOADED_CONFIG}"
fi

node_dir=""
if [[ -n "${NODE_BIN_DIR:-}" ]]; then
  node_dir="$(resolve_from_project "${NODE_BIN_DIR}")"
elif [[ -n "${CONDA_ENV_NAME:-}" ]]; then
  if [[ -z "${CONDA_BASE_DIR:-}" ]]; then
    die "配置了 CONDA_ENV_NAME，但 CONDA_BASE_DIR 为空"
  fi
  base_dir="$(resolve_from_project "${CONDA_BASE_DIR}")"
  if [[ "${CONDA_ENV_NAME}" == "base" ]]; then
    candidate="${base_dir}/bin"
  else
    candidate="${base_dir}/envs/${CONDA_ENV_NAME}/bin"
  fi
  if [[ -x "${candidate}/node" ]]; then
    node_dir="${candidate}"
  fi
fi

if [[ -n "${node_dir}" ]]; then
  PATH="${node_dir}:${PATH}"
  export PATH
fi

install_hint="请安装 Node.js 22 或更高版本，例如：conda install -n ${CONDA_ENV_NAME:-<环境名>} -c conda-forge \"nodejs>=22\"。也可以使用系统包或 nvm，然后在 config/config.yaml 或进程环境中设置 NODE_BIN_DIR。"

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
