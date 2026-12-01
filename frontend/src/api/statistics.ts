import { requestJson, withGeneration } from './http'
import type { StatisticsResponse, StatisticsScopeRequest } from './types'

export function getStatistics(): Promise<StatisticsResponse> {
  return requestJson<StatisticsResponse>(withGeneration('/statistics'))
}

export function postStatistics(imageIds: string[]): Promise<StatisticsResponse> {
  const body: StatisticsScopeRequest = { image_ids: imageIds }
  return requestJson<StatisticsResponse>(withGeneration('/statistics'), {
    method: 'POST',
    json: body,
  })
}
