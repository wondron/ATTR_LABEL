#!/usr/bin/env bash
# 用 nohup 在后台运行后端（python -m backend），与前端互不依赖。
# Windows 请在 Git Bash 中运行。
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="${PROJECT_DIR}/logs"
PID_FILE="${LOG_DIR}/backend.pid"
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
用法：scripts/backend.sh <命令> [数据目录]

  start [数据目录]    后台启动；不写数据目录时使用配置中的 LABEL_DATA_DIR
  stop                停止
  restart [数据目录]  停止后重新启动
  status              查看是否在运行（未运行时退出码为 1）
USAGE
  exit 2
}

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

# 只用来读取定位 Python 所需的几项；其余配置由 python -m backend 加载并校验。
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

# PID 文件记录操作系统的进程号。Windows 上它与 Git Bash 的 PID 不同，后者在终端关闭后失效，
# 所以 Windows 用 PowerShell 查询和结束进程。

# 判断 PID 对应的进程是否是后端：后端异常退出后，这个 PID 可能已被系统分给别的进程。
is_backend() {
  local pid="$1" command_line=""
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    command_line="$(powershell.exe -NoProfile -Command \
      "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine" < /dev/null || true)"
  elif [[ -r "/proc/${pid}/cmdline" ]]; then
    command_line="$(tr '\0' ' ' 2>/dev/null < "/proc/${pid}/cmdline" || true)"
  fi
  [[ "${command_line}" == *"-m backend"* ]]
}

# Windows 上没有控制台的进程收不到终止信号，只能直接结束；其他系统先发 SIGTERM 让后端收尾。
terminate() {
  local pid="$1" signal="$2"
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    powershell.exe -NoProfile -Command "Stop-Process -Id ${pid} -Force" < /dev/null || true
  else
    kill "-${signal}" "${pid}" 2>/dev/null || true
  fi
}

# 打印正在运行的后端 PID；没有运行时返回 1。
running_pid() {
  local pid
  [[ -f "${PID_FILE}" ]] || return 1
  pid="$(tr -d '[:space:]' < "${PID_FILE}")"
  [[ "${pid}" =~ ^[0-9]+$ ]] || return 1
  is_backend "${pid}" || return 1
  printf '%s' "${pid}"
}

# 日志文件名带日期（backend-YYYY-MM-DD.log），按名称排序的最后一个就是最新的。
latest_log() {
  local files=("${LOG_DIR}"/backend-*.log)
  printf '%s' "${files[-1]}"
}

# 打印本次启动以来的日志：启动当天文件的新增部分，加上启动途中跨过零点后的新文件。
log_since_start() {
  local log_file="$1" log_offset="$2" file
  tail -c "+$((log_offset + 1))" "${log_file}"
  for file in "${LOG_DIR}"/backend-*.log; do
    if [[ "${file}" > "${log_file}" ]]; then
      cat "${file}"
    fi
  done
}

start_backend() {
  local pid python_bin today log_file log_offset deadline new_log job url alive
  if pid="$(running_pid)"; then
    echo "后端已在运行（PID ${pid}）。更换数据目录或重新加载配置请用 restart。"
    return 0
  fi

  python_bin="$(resolve_python)"
  # 日期由后端使用的 Python 给出，与它写日志时的判断一致（时区相同）。
  today="$("${python_bin}" -c 'import datetime; print(datetime.date.today())' 2>/dev/null | tr -d '\r')" \
    || die "找不到 Python：${python_bin}"
  log_file="${LOG_DIR}/backend-${today}.log"

  # 后端自己按日期写日志，跨天时换文件；nohup 的重定向只接住它接管输出之前的报错。
  local args=(-m backend --no-browser --log-dir "${LOG_DIR}")
  if [[ -n "${1:-}" ]]; then
    args+=(--data-dir "$1")
  fi

  # Windows 的 nohup 挡不住控制台关闭事件，python.exe 会随终端一起退出；
  # pythonw.exe 是同一解释器的无控制台版本，不受影响。
  if [[ "${IS_WINDOWS}" -eq 1 ]]; then
    local pythonw_bin
    pythonw_bin="$(dirname -- "$(command -v "${python_bin}")")/pythonw.exe"
    if [[ -x "${pythonw_bin}" ]]; then
      python_bin="${pythonw_bin}"
    else
      echo "警告：找不到 ${pythonw_bin}，关闭当前终端后后端会退出。" >&2
    fi
  fi

  mkdir -p "${LOG_DIR}"
  touch "${log_file}"
  log_offset="$(wc -c < "${log_file}")"

  cd -- "${PROJECT_DIR}"
  PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8 \
    nohup "${python_bin}" "${args[@]}" >> "${log_file}" 2>&1 < /dev/null &
  job=$!

  # 以本次启动写入的日志判断是否就绪：端口被别的进程占用时不会误判为成功。
  deadline=$((SECONDS + START_TIMEOUT))
  while ((SECONDS < deadline)); do
    # 先看进程是否还在，再读日志，避免漏掉退出前写入的报错。
    alive=1
    kill -0 "${job}" 2>/dev/null || alive=0
    new_log="$(log_since_start "${log_file}" "${log_offset}")"
    url="$(sed -nE 's/.*Uvicorn running on ([^ ]+).*/\1/p' <<< "${new_log}")"
    pid="$(sed -nE 's/.*Started server process \[([0-9]+)\].*/\1/p' <<< "${new_log}")"
    if [[ -n "${url}" && -n "${pid}" ]]; then
      echo "${pid}" > "${PID_FILE}"
      echo "后端已启动（PID ${pid}）：${url}"
      echo "日志：$(latest_log)"
      return 0
    fi
    if [[ "${alive}" -eq 0 ]]; then
      echo "错误：后端启动失败，日志如下：" >&2
      tail -n 20 <<< "${new_log}" >&2
      return 1
    fi
    sleep 0.3
  done
  kill "${job}" 2>/dev/null || true
  echo "错误：后端在 ${START_TIMEOUT} 秒内没有就绪，已结束该进程。日志：$(latest_log)" >&2
  return 1
}

stop_backend() {
  local pid deadline
  if ! pid="$(running_pid)"; then
    rm -f "${PID_FILE}"
    echo "后端未运行。"
    return 0
  fi
  terminate "${pid}" TERM
  deadline=$((SECONDS + STOP_TIMEOUT))
  while is_backend "${pid}"; do
    if ((SECONDS >= deadline)); then
      terminate "${pid}" KILL
      sleep 1
      if is_backend "${pid}"; then
        die "无法结束后端进程（PID ${pid}）"
      fi
      break
    fi
    sleep 0.2
  done
  rm -f "${PID_FILE}"
  echo "后端已停止（PID ${pid}）。"
}

show_status() {
  local pid
  if pid="$(running_pid)"; then
    echo "后端正在运行（PID ${pid}），日志：$(latest_log)"
  else
    echo "后端未运行。"
    return 1
  fi
}

(($# >= 1 && $# <= 2)) || usage
case "$1" in
  start) start_backend "${2:-}" ;;
  stop) stop_backend ;;
  restart)
    stop_backend
    start_backend "${2:-}"
    ;;
  status) show_status ;;
  *) usage ;;
esac
