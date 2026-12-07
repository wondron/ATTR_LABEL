import { requestJson } from './http'
import type { MonitorHours, MonitorSummary } from './types'

export function getMonitorSummary(hours: MonitorHours): Promise<MonitorSummary> {
  return requestJson<MonitorSummary>(`/monitor?hours=${hours}`)
}
