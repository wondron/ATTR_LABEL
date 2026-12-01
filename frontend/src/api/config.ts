import { requestJson } from './http'
import type { ConfigResponse, HealthResponse } from './types'

export function getConfig(): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/config')
}

export function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/health', { allowedStatuses: [503] })
}
