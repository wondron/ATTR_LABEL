#!/usr/bin/env bash
# 用 nohup 在后台运行资源监控（scripts/resource_monitor.py），每分钟把服务器、后端和前端的资源占用
# 写入 logs/monitor/日期/小时.log。与后端、前端互不依赖，先启动哪个都可以。
# Windows 请在 Git Bash 中运行。
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="${PROJECT_DIR}/logs"
RECORD_DIR="${LOG_DIR}/monitor"
PID_FILE="${LOG_DIR}/monitor.pid"
# 监控自己的输出：只有启动信息和出错原因，每次启动时清空。
OUTPUT_FILE="${LOG_DIR}/monitor.out"
START_TIMEOUT=60
STOP_TIMEOUT=10

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) IS_WINDOWS=1 ;;
  *) IS_WINDOWS=0 ;;
esac

die() {
  echo "错误：$*" >&2
  exit 2
}

usage() {
  cat >&2 <<'USAGE'
用法：scripts/monitor.sh <命令>

  start     后台启动，每分钟记录一次服务器、后端和前端的资源占用
  stop      停止
  restart   停止后重新启动
  status    查看是否在运行（未运行时退出码为 1）
USAGE
  exit 2
}

# 以下四个函数与 scripts/backend.sh 中的同名函数相同：用与后端相同的规则找到同一个 Python。
resolve_from_project() {
  local value="$1"
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    value="$(cygpath -u "${value}")"
  fi
  if [[ "${value}" == /* ]]; then
    printf '%s' "${value}"
  else
    printf '%s' "${PROJECT_DIR}/${value}"
  fi
}

select_config_file() {
  local file_path
  if [[ -n "${ENV_FILE:-}" ]]; then
    file_path="$(resolve_from_project "${ENV_FILE}")"
    [[ -f "${file_path}" && -r "${file_path}" ]] || die "指定的配置文件不存在或不可读：${ENV_FILE}"
    printf '%s' "${file_path}"
  elif [[ -r "${PROJECT_DIR}/config/config.yaml" ]]; then
    printf '%s' "${PROJECT_DIR}/config/config.yaml"
  fi
}

# 非空环境变量优先于文件。
config_value() {
  local key="$1" config_file="$2"
  if [[ -n "${!key:-}" ]]; then
    printf '%s' "${!key}"
  elif [[ -n "${config_file}" ]]; then
    tr -d '\r' < "${config_file}" \
      | sed -nE "s/^[[:space:]]*${key}[[:space:]]*:[[:space:]]*(.*)$/\1/p" \
      | tail -n 1 \
      | sed -E \
        -e 's/^"([^"]*)".*$/\1/' -e t \
        -e "s/^'([^']*)'.*$/\1/" -e t \
        -e 's/(^|[[:space:]]+)#.*$//' -e 's/[[:space:]]+$//'
  fi
}

resolve_python() {
  local config_file python_bin conda_env conda_base env_dir
  config_file="$(select_config_file)" || exit $?
  python_bin="$(config_value PYTHON_BIN "${config_file}")"
  conda_env="$(config_value CONDA_ENV_NAME "${config_file}")"
  conda_base="$(config_value CONDA_BASE_DIR "${config_file}")"

  if [[ -n "${python_bin}" ]]; then
    resolve_from_project "${python_bin}"
  elif [[ -n "${conda_env}" ]]; then
    [[ -n "${conda_base}" ]] || die "配置了 CONDA_ENV_NAME，但 CONDA_BASE_DIR 为空"
    env_dir="$(resolve_from_project "${conda_base}")"
    [[ "${conda_env}" == "base" ]] || env_dir="${env_dir}/envs/${conda_env}"
    if [[ "${IS_WINDOWS}" -eq 1 ]]; then
      printf '%s' "${env_dir}/python.exe"
    else
      printf '%s' "${env_dir}/bin/python"
    fi
  elif [[ "${IS_WINDOWS}" -eq 1 ]]; then
    printf 'python'
  else
    printf 'python3'
  fi
}

# PID 文件记录操作系统的进程号；Windows 用 PowerShell 查询和结束进程，原因见 scripts/backend.sh。

# 判断 PID 对应的进程是否是资源监控：监控异常退出后，这个 PID 可能已被系统分给别的进程。
is_monitor() {
  local pid="$1" command_line=""
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    command_line="$(powershell.exe -NoProfile -Command \
      "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine" < /dev/null || true)"
  elif [[ -r "/proc/${pid}/cmdline" ]]; then
    command_line="$(tr '\0' ' ' 2>/dev/null < "/proc/${pid}/cmdline" || true)"
  fi
  [[ "${command_line}" == *"resource_monitor.py"* ]]
}

terminate() {
  local pid="$1" signal="$2"
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    powershell.exe -NoProfile -Command "Stop-Process -Id ${pid} -Force" < /dev/null || true
  else
    kill "-${signal}" "${pid}" 2>/dev/null || true
  fi
}

# 打印正在运行的资源监控 PID；没有运行时返回 1。
running_pid() {
  local pid
  [[ -f "${PID_FILE}" ]] || return 1
  pid="$(tr -d '[:space:]' < "${PID_FILE}")"
  [[ "${pid}" =~ ^[0-9]+$ ]] || return 1
  is_monitor "${pid}" || return 1
  printf '%s' "${pid}"
}

# 最新的记录文件：文件夹按日期、文件按小时命名，按名称排序的最后一个就是最新的。
latest_record() {
  local files=("${RECORD_DIR}"/????-??-??/??.log)
  if [[ -e "${files[-1]}" ]]; then
    printf '%s' "${files[-1]}"
  else
    printf '%s' "${RECORD_DIR}/（还没有记录）"
  fi
}

start_monitor() {
  local pid python_bin job alive
  if pid="$(running_pid)"; then
    echo "资源监控已在运行（PID ${pid}）。修改配置后请用 restart。"
    return 0
  fi

  python_bin="$(resolve_python)"
  "${python_bin}" -c '' > /dev/null 2>&1 || die "找不到 Python：${python_bin}"
  # 理由同 scripts/backend.sh：Windows 的 nohup 挡不住终端关闭，改用无控制台的 pythonw.exe。
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    local pythonw_bin
    pythonw_bin="$(dirname -- "$(command -v "${python_bin}")")/pythonw.exe"
    if [[ -x "${pythonw_bin}" ]]; then
      python_bin="${pythonw_bin}"
    else
      echo "警告：找不到 ${pythonw_bin}，关闭当前终端后资源监控会退出。" >&2
    fi
  fi

  mkdir -p "${LOG_DIR}"
  : > "${OUTPUT_FILE}"
  cd -- "${PROJECT_DIR}"
  PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8 \
    nohup "${python_bin}" scripts/resource_monitor.py --log-dir "${RECORD_DIR}" \
    >> "${OUTPUT_FILE}" 2>&1 < /dev/null &
  job=$!

  # 监控建好第一次采样后打印“资源监控已启动（PID n）”；先看进程是否还在，再读输出，避免漏掉退出前的报错。
  local deadline=$((SECONDS + START_TIMEOUT))
  while ((SECONDS < deadline)); do
    alive=1
    kill -0 "${job}" 2>/dev/null || alive=0
    pid="$(sed -nE '/资源监控已启动/s/.*PID ([0-9]+).*/\1/p' "${OUTPUT_FILE}" | tail -n 1)"
    if [[ -n "${pid}" ]]; then
      echo "${pid}" > "${PID_FILE}"
      echo "资源监控已启动（PID ${pid}），每分钟记录一次：${RECORD_DIR}/日期/小时.log"
      return 0
    fi
    if [[ "${alive}" -eq 0 ]]; then
      echo "错误：资源监控启动失败，输出如下：" >&2
      tail -n 20 "${OUTPUT_FILE}" >&2
      return 1
    fi
    sleep 0.3
  done
  kill "${job}" 2>/dev/null || true
  echo "错误：资源监控在 ${START_TIMEOUT} 秒内没有就绪，已结束该进程。输出：${OUTPUT_FILE}" >&2
  return 1
}

stop_monitor() {
  local pid deadline
  if ! pid="$(running_pid)"; then
    rm -f "${PID_FILE}"
    echo "资源监控未运行。"
    return 0
  fi
  terminate "${pid}" TERM
  deadline=$((SECONDS + STOP_TIMEOUT))
  while is_monitor "${pid}"; do
    if ((SECONDS >= deadline)); then
      terminate "${pid}" KILL
      sleep 1
      if is_monitor "${pid}"; then
        die "无法结束资源监控进程（PID ${pid}）"
      fi
      break
    fi
    sleep 0.2
  done
  rm -f "${PID_FILE}"
  echo "资源监控已停止（PID ${pid}）。"
}

show_status() {
  local pid
  if pid="$(running_pid)"; then
    echo "资源监控正在运行（PID ${pid}），最新记录：$(latest_record)"
  else
    echo "资源监控未运行。"
    return 1
  fi
}

(($# == 1)) || usage
case "$1" in
  start) start_monitor ;;
  stop) stop_monitor ;;
  restart)
    stop_monitor
    start_monitor
    ;;
  status) show_status ;;
  *) usage ;;
esac
