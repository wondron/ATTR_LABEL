import type {
  MonitorRecord,
  MonitorSectionError,
  MonitorServer,
  MonitorService,
  MonitorSummary,
  MonitorTopCpu,
  MonitorTopMemory,
} from '@/api/types'

/**
 * 资源监控页面的格式与判断。数值的写法与 scripts/resource_monitor.py 写的文本记录相同，
 * 便于对照 logs/monitor 下的日志。
 */

/** 最新一组比服务器当前时间早这么多分钟，就认为监控已经停止。 */
export const STALE_MINUTES = 3

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatBytes(value: number): string {
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < SIZE_UNITS.length - 1) {
    amount /= 1024
    unit += 1
  }
  return unit === 0 ? `${amount.toFixed(0)} B` : `${amount.toFixed(1)} ${SIZE_UNITS[unit]}`
}

export function formatRate(value: number | null | undefined): string {
  return value == null ? '—' : `${formatBytes(value)}/s`
}

export function formatPercent(value: number | null | undefined): string {
  return value == null ? '—' : `${value.toFixed(1)}%`
}

export function formatMillis(value: number | null | undefined): string {
  if (value == null) return '—'
  return value < 10 ? `${value.toFixed(1)} ms` : `${value.toFixed(0)} ms`
}

export function formatCount(value: number | null | undefined): string {
  return value == null ? '—' : new Intl.NumberFormat('zh-CN').format(Math.round(value))
}

/** 服务器本地时间 2026-12-07T10:30:00 → 10:30；不经过浏览器时区换算。 */
export function formatClock(time: string): string {
  return time.slice(11, 16)
}

/** 2026-12-07T10:30:00 → 12-07 10:30 */
export function formatDateClock(time: string): string {
  return `${time.slice(5, 10)} ${time.slice(11, 16)}`
}

/** 两个服务器本地时间相差的毫秒数；两者按同一种方式解析，与浏览器所在时区无关。 */
export function timeDifference(later: string, earlier: string): number {
  return new Date(later).getTime() - new Date(earlier).getTime()
}

export function isSectionError(value: unknown): value is MonitorSectionError {
  return value != null && typeof value === 'object' && !Array.isArray(value) && 'error' in value
}

export function serverOf(record: MonitorRecord): MonitorServer | null {
  return isSectionError(record.server) ? null : record.server
}

export function serviceOf(record: MonitorRecord, side: 'backend' | 'frontend'): MonitorService | null {
  const service = record[side]
  return isSectionError(service) ? null : service
}

export function topCpuOf(record: MonitorRecord): MonitorTopCpu[] {
  return isSectionError(record.top_cpu) ? [] : record.top_cpu
}

export function topMemoryOf(record: MonitorRecord): MonitorTopMemory[] {
  return isSectionError(record.top_memory) ? [] : record.top_memory
}

/** 这一组实际统计的时长与计划相差较多：与日志里“统计 N 秒”的条件相同。 */
export function offSchedule(record: MonitorRecord): boolean {
  return Math.abs(record.elapsed - record.interval) > Math.max(5, record.interval * 0.1)
}

export type MonitorWarning = { level: 'danger' | 'warning'; text: string }

const THRESHOLDS = {
  cpu: 90,
  memory: 90,
  swapRate: 100 * 1024,
  iowait: 20,
  steal: 10,
  diskBusy: 90,
  processCpu: 90,
  responseMillis: 1000,
}

function serverWarnings(server: MonitorServer): MonitorWarning[] {
  const warnings: MonitorWarning[] = []
  if (server.cpu >= THRESHOLDS.cpu) {
    warnings.push({ level: 'danger', text: `服务器 CPU 占用 ${formatPercent(server.cpu)}，已接近满载。` })
  }
  const load = server.load?.[0]
  if (load != null && load > server.cores) {
    warnings.push({
      level: 'warning',
      text: `1 分钟负载 ${load.toFixed(2)} 超过核心数 ${server.cores}，有进程在排队等 CPU。`,
    })
  }
  if (server.memory.percent >= THRESHOLDS.memory) {
    warnings.push({
      level: 'danger',
      text: `内存已用 ${formatPercent(server.memory.percent)}，只剩 ${formatBytes(server.memory.available)} 可用。`,
    })
  }
  const swap = server.swap
  if (swap && (swap.in ?? 0) + (swap.out ?? 0) >= THRESHOLDS.swapRate) {
    warnings.push({
      level: 'warning',
      text: `正在频繁使用交换（换入 ${formatRate(swap.in)}，换出 ${formatRate(swap.out)}）：内存不够，会明显变慢。`,
    })
  }
  if (server.iowait != null && server.iowait >= THRESHOLDS.iowait) {
    warnings.push({ level: 'warning', text: `CPU 有 ${formatPercent(server.iowait)} 的时间在等磁盘（iowait），磁盘跟不上。` })
  }
  if (server.steal != null && server.steal >= THRESHOLDS.steal) {
    warnings.push({ level: 'warning', text: `steal ${formatPercent(server.steal)}：云服务器的宿主机分给本机的算力不足。` })
  }
  const busiest = server.disk?.busiest
  if (busiest && busiest.percent >= THRESHOLDS.diskBusy) {
    warnings.push({ level: 'warning', text: `磁盘 ${busiest.name} 繁忙 ${formatPercent(busiest.percent)}，读写跟不上。` })
  }
  return warnings
}

function backendWarnings(backend: MonitorService): MonitorWarning[] {
  const warnings: MonitorWarning[] = []
  const { process, response } = backend
  if (process == null) {
    warnings.push({ level: 'danger', text: `没有找到后端进程（本机没有进程监听端口 ${backend.port}）。` })
  } else if (process.cpu != null && process.cpu >= THRESHOLDS.processCpu) {
    warnings.push({
      level: 'warning',
      text: `后端 CPU ${formatPercent(process.cpu)}：后端主要在一个线程里处理请求，接近 100% 时请求要排队。`,
    })
  }
  if (response.error != null) {
    warnings.push({ level: 'danger', text: `后端没有响应：${response.error}。` })
  } else if (response.status !== 200) {
    const reason = response.degraded ? '，数据目录不可用' : ''
    warnings.push({ level: 'danger', text: `后端返回 HTTP ${response.status}${reason}。` })
  } else if (response.millis != null && response.millis >= THRESHOLDS.responseMillis) {
    warnings.push({ level: 'warning', text: `后端响应慢：${formatMillis(response.millis)}。` })
  }
  return warnings
}

function frontendWarnings(frontend: MonitorService): MonitorWarning[] {
  // 能打开本页说明前端在运行，这里只提示慢和没有加载流量统计
  const warnings: MonitorWarning[] = []
  const { response, traffic } = frontend
  if (response.error == null && response.millis != null && response.millis >= THRESHOLDS.responseMillis) {
    warnings.push({ level: 'warning', text: `前端响应慢：${formatMillis(response.millis)}。` })
  }
  if (traffic.status === 'unsupported') {
    warnings.push({
      level: 'warning',
      text: '前端还没有加载流量统计，网速和请求数显示为“—”。在服务器上运行 pm2 restart attr-label-frontend。',
    })
  }
  return warnings
}

/** 最新一组里需要注意的情况，按严重程度排在前面。没有记录时返回空列表，由页面另行提示。 */
export function findWarnings(summary: MonitorSummary): MonitorWarning[] {
  const latest = summary.latest
  if (!latest) return []
  const warnings: MonitorWarning[] = []
  const ageMinutes = timeDifference(summary.now, latest.time) / 60_000
  if (ageMinutes > STALE_MINUTES) {
    warnings.push({
      level: 'danger',
      text: `监控最后一次记录在 ${formatDateClock(latest.time)}（${Math.floor(ageMinutes)} 分钟前），可能已经停止。在服务器上运行 scripts/monitor.sh status 查看。`,
    })
  }
  const sections: Array<[string, unknown, (value: never) => MonitorWarning[]]> = [
    ['服务器', latest.server, serverWarnings],
    ['后端', latest.backend, backendWarnings],
    ['前端', latest.frontend, frontendWarnings],
  ]
  for (const [subject, value, check] of sections) {
    if (isSectionError(value)) {
      warnings.push({ level: 'warning', text: `${subject}的数据统计出错：${value.error}` })
    } else {
      warnings.push(...check(value as never))
    }
  }
  if (offSchedule(latest)) {
    warnings.push({
      level: 'warning',
      text: `这一组统计了 ${latest.elapsed.toFixed(0)} 秒（应为 ${latest.interval} 秒）：监控自己被拖慢，说明服务器很卡；监控刚启动时也会这样。`,
    })
  }
  const latestFailed = summary.series.backend_failed.at(-1) ?? false
  const failures = summary.series.backend_failed.filter(Boolean).length
  if (failures > 0 && !latestFailed) {
    warnings.push({ level: 'warning', text: `近 ${summary.hours} 小时内有 ${failures} 分钟后端没有响应。` })
  }
  return warnings.sort((a, b) => (a.level === b.level ? 0 : a.level === 'danger' ? -1 : 1))
}

/** 纵轴上限：取最大值往上的“整”数（1、2、2.5、5 乘 10 的幂），百分比类给定固定上限时用固定值。 */
export function niceMax(value: number): number {
  if (!(value > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (value <= step * power) return step * power
  }
  return 10 * power
}

export type ChartSeries = {
  label: string
  values: Array<number | null>
  color: string
}

export type ChartFrame = {
  /** 横轴起止时刻（毫秒），即所选时间范围 */
  start: number
  end: number
  /** 纵轴上限 */
  max: number
  width: number
  height: number
  /** 相邻两点相隔超过这么多毫秒时断开，表示监控在这段时间没有记录 */
  gap: number
}

export function chartX(time: number, frame: ChartFrame): number {
  const span = frame.end - frame.start
  const ratio = span > 0 ? (time - frame.start) / span : 1
  return Math.min(frame.width, Math.max(0, ratio * frame.width))
}

export function chartY(value: number, frame: ChartFrame): number {
  const ratio = frame.max > 0 ? value / frame.max : 0
  return frame.height - Math.min(1, Math.max(0, ratio)) * frame.height
}

/** SVG 折线：值为 null 或相邻两点间隔过大时断开。 */
export function chartPath(times: number[], values: Array<number | null>, frame: ChartFrame): string {
  const parts: string[] = []
  let previous: number | null = null
  values.forEach((value, index) => {
    const time = times[index]
    if (value == null || time == null) {
      previous = null
      return
    }
    const command = previous == null || time - previous > frame.gap ? 'M' : 'L'
    parts.push(`${command}${chartX(time, frame).toFixed(1)} ${chartY(value, frame).toFixed(1)}`)
    previous = time
  })
  return parts.join(' ')
}

/** 离横坐标 x 最近的点的下标，鼠标悬停时用。 */
export function nearestIndex(times: number[], x: number, frame: ChartFrame): number {
  let best = -1
  let distance = Infinity
  times.forEach((time, index) => {
    const current = Math.abs(chartX(time, frame) - x)
    if (current < distance) {
      distance = current
      best = index
    }
  })
  return best
}
