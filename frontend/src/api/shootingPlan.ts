import { requestJson } from './http'
import type { ShootingPlanConfig, ShootingPlanRequest, ShootingPlanResponse } from './types'

export function getShootingPlanConfig(): Promise<ShootingPlanConfig> {
  return requestJson<ShootingPlanConfig>('/shooting-plan/config')
}

export function createShootingPlan(body: ShootingPlanRequest): Promise<ShootingPlanResponse> {
  return requestJson<ShootingPlanResponse>('/shooting-plan', { method: 'POST', json: body })
}
