import { describe, expect, it } from 'vitest'
import type { MonitorRecord, MonitorSummary } from '@/api/types'
import {
  chartPath,
  findWarnings,
  formatBytes,
  formatMillis,
  formatPercent,
  formatRate,
  nearestIndex,
  niceMax,
  offSchedule,
  type ChartFrame,
} from '@/domain/monitor'
import { monitorRecord, monitorSummary } from '../helpers/monitor'

describe('数值写法与日志相同', () => {
  it('字节、速率、百分比和毫秒', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(6 * 1024 ** 3)).toBe('6.0 GB')
    expect(formatRate(102.4 * 1024)).toBe('102.4 KB/s')
    expect(formatRate(null)).toBe('—')
    expect(formatPercent(61.25)).toBe('61.3%')
    expect(formatPercent(null)).toBe('—')
    expect(formatMillis(0.42)).toBe('0.4 ms')
    expect(formatMillis(12.4)).toBe('12 ms')
  })
})

describe('需要注意的情况', () => {
  const texts = (summary: MonitorSummary) => findWarnings(summary).map((warning) => `${warning.level} ${warning.text}`)

  it('各项正常时没有提示', () => {
    expect(findWarnings(monitorSummary())).toEqual([])
  })

  it('服务器吃紧：CPU、负载、内存、交换、iowait、steal、磁盘', () => {
    const record = monitorRecord()
    record.server = {
      ...(record.server as Exclude<MonitorRecord['server'], { error: string }>),
      cpu: 95,
      load: [9.5, 8, 7],
      memory: { percent: 93, available: 1024 ** 3, total: 16 * 1024 ** 3 },
      swap: { percent: 40, in: 200 * 1024, out: 0 },
      iowait: 25,
      steal: 12,
      disk: { read: 0, write: 0, busiest: { name: 'sda', percent: 97 } },
    }
    expect(texts(monitorSummary(record))).toEqual([
      'danger 服务器 CPU 占用 95.0%，已接近满载。',
      'danger 内存已用 93.0%，只剩 1.0 GB 可用。',
      'warning 1 分钟负载 9.50 超过核心数 8，有进程在排队等 CPU。',
      'warning 正在频繁使用交换（换入 200.0 KB/s，换出 0 B/s）：内存不够，会明显变慢。',
      'warning CPU 有 25.0% 的时间在等磁盘（iowait），磁盘跟不上。',
      'warning steal 12.0%：云服务器的宿主机分给本机的算力不足。',
      'warning 磁盘 sda 繁忙 97.0%，读写跟不上。',
    ])
  })

  it('后端没有响应、找不到、返回错误、响应慢或 CPU 占满', () => {
    const record = monitorRecord()
    const backend = record.backend as Exclude<MonitorRecord['backend'], { error: string }>
    record.backend = { ...backend, process: null, response: { millis: null, status: null, error: '连接被拒绝', degraded: false } }
    expect(texts(monitorSummary(record))).toEqual([
      'danger 没有找到后端进程（本机没有进程监听端口 8577）。',
      'danger 后端没有响应：连接被拒绝。',
    ])

    record.backend = { ...backend, response: { millis: 8, status: 503, error: null, degraded: true } }
    expect(texts(monitorSummary(record))).toEqual(['danger 后端返回 HTTP 503，数据目录不可用。'])

    record.backend = { ...backend, process: { ...backend.process!, cpu: 99 }, response: { millis: 1500, status: 200, error: null, degraded: false } }
    expect(texts(monitorSummary(record))).toEqual([
      'warning 后端 CPU 99.0%：后端主要在一个线程里处理请求，接近 100% 时请求要排队。',
      'warning 后端响应慢：1500 ms。',
    ])
  })

  it('监控停止、被拖慢、统计出错，以及这段时间里后端断过', () => {
    const record = monitorRecord('2026-12-07T10:20:00')
    record.elapsed = 75
    record.frontend = { error: "ValueError('x')" }
    const summary = monitorSummary(record, '2026-12-07T10:30:20')
    summary.series.backend_failed = [true, false]
    expect(texts(summary)).toEqual([
      'danger 监控最后一次记录在 12-07 10:20（10 分钟前），可能已经停止。在服务器上运行 scripts/monitor.sh status 查看。',
      "warning 前端的数据统计出错：ValueError('x')",
      'warning 这一组统计了 75 秒（应为 60 秒）：监控自己被拖慢，说明服务器很卡；监控刚启动时也会这样。',
      'warning 近 1 小时内有 1 分钟后端没有响应。',
    ])
    expect(offSchedule({ ...record, elapsed: 64 })).toBe(false)
  })

  it('前端没有加载流量统计时提示重启前端', () => {
    const record = monitorRecord()
    const frontend = record.frontend as Exclude<MonitorRecord['frontend'], { error: string }>
    record.frontend = { ...frontend, traffic: { status: 'unsupported' } }
    expect(texts(monitorSummary(record))).toEqual([
      'warning 前端还没有加载流量统计，网速和请求数显示为“—”。在服务器上运行 pm2 restart attr-label-frontend。',
    ])
  })
})

describe('趋势图', () => {
  const frame: ChartFrame = { start: 0, end: 600_000, max: 100, width: 600, height: 100, gap: 150_000 }

  it('纵轴上限取整', () => {
    expect(niceMax(0)).toBe(1)
    expect(niceMax(7)).toBe(10)
    expect(niceMax(130)).toBe(200)
    expect(niceMax(230)).toBe(250)
    expect(niceMax(4100)).toBe(5000)
  })

  it('缺数据或相隔太久的点之间断开', () => {
    const times = [0, 60_000, 120_000, 180_000, 480_000, 540_000]
    expect(chartPath(times, [0, 50, null, 100, 20, 120], frame)).toBe('M0.0 100.0 L60.0 50.0 M180.0 0.0 M480.0 80.0 L540.0 0.0')
  })

  it('悬停取最近的点', () => {
    expect(nearestIndex([0, 60_000, 120_000], 70, frame)).toBe(1)
    expect(nearestIndex([], 70, frame)).toBe(-1)
  })
})
