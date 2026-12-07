import type { MonitorRecord, MonitorSeries, MonitorSummary } from '@/api/types'

/** 资源监控的一组记录，数值取自 README 的示例。 */
export function monitorRecord(time = '2026-12-07T10:30:00'): MonitorRecord {
  return {
    time,
    interval: 60,
    elapsed: 60,
    server: {
      cpu: 23.5,
      cores: 8,
      busiest_core: 61,
      iowait: 2.1,
      steal: 0,
      load: [1.2, 0.9, 0.8],
      memory: { percent: 61.2, available: 6 * 1024 ** 3, total: 16 * 1024 ** 3 },
      swap: { percent: 0, in: 0, out: 0 },
      disk: { read: 1.2 * 1024 ** 2, write: 300 * 1024, busiest: { name: 'sda', percent: 12 } },
      nics: [{ name: 'eth0', received: 2 * 1024 ** 2, sent: 15 * 1024 ** 2, errors: 0, drops: 0 }],
      loopback: 8 * 1024 ** 2,
    },
    backend: {
      port: 8577,
      process: { pid: 1234, children: 0, cpu: 12, memory: 180 * 1024 ** 2, threads: 12, handles: 35, read: 0, write: 1024 },
      traffic: { status: 'ok', received: 12 * 1024, sent: 8 * 1024 ** 2, requests: 340, active: 3 },
      response: { millis: 15, status: 200, error: null, degraded: false },
    },
    frontend: {
      port: 5173,
      process: { pid: 2345, children: 1, cpu: 1, memory: 95 * 1024 ** 2, threads: 11, handles: 40, read: 0, write: 0 },
      traffic: { status: 'ok', received: 20 * 1024, sent: 8.2 * 1024 ** 2, requests: 350, active: 4, connections: 12, clients: 3 },
      response: { millis: 2.6, status: 200, error: null, degraded: false },
    },
    top_cpu: [{ pid: 777, label: 'python3[777] train.py', cpu: 95 }],
    top_memory: [{ pid: 999, label: 'java[999]', memory: 2.1 * 1024 ** 3 }],
  }
}

/** 只含这一组的接口返回；序列里每项都是 1。 */
export function monitorSummary(record: MonitorRecord | null = monitorRecord(), now = '2026-12-07T10:30:20'): MonitorSummary {
  const times = record ? [record.time] : []
  const series = Object.fromEntries(
    [
      'server_cpu', 'server_busiest_core', 'server_iowait', 'server_steal', 'server_load', 'server_memory',
      'server_swap_in', 'server_swap_out', 'disk_read', 'disk_write', 'disk_busy', 'network_received', 'network_sent',
      'backend_cpu', 'backend_memory', 'backend_response', 'backend_requests', 'backend_received', 'backend_sent',
      'frontend_cpu', 'frontend_memory', 'frontend_response', 'frontend_requests', 'frontend_received',
      'frontend_sent', 'frontend_clients',
    ].map((name) => [name, times.map(() => 1)]),
  )
  return {
    now,
    hours: 1,
    latest: record,
    network_interface: record ? 'eth0' : null,
    series: { ...series, time: times, backend_failed: times.map(() => false), frontend_failed: times.map(() => false) } as MonitorSeries,
  }
}
