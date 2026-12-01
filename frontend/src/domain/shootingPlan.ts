import type { ShootingPlanRequest } from '@/api/types'

export function parseFoods(raw: string | null | undefined): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\r\n,，、;；]+/)
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  )
}

export function portionLabels(count: number): string[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) return []
  return count === 3 ? ['小', '中', '大'] : Array.from({ length: count }, (_, index) => String(index + 1))
}

export type PlanEstimate = {
  food_count: number
  cases_per_food: number
  available_per_food: number
  selected_per_food: number
  total_photos: number
  sampled: boolean
}

export function estimatePlan(payload: ShootingPlanRequest): PlanEstimate {
  const foodCount = payload.foods.length
  const casesPerFood =
    payload.containers.length *
    payload.accessories.length *
    (payload.rack_level_max - payload.rack_level_min + 1) *
    payload.portion_count
  const availablePerFood = casesPerFood * payload.photos_per_case
  const selectedPerFood = payload.target_per_food === null ? availablePerFood : payload.target_per_food
  return {
    food_count: foodCount,
    cases_per_food: casesPerFood,
    available_per_food: availablePerFood,
    selected_per_food: selectedPerFood,
    total_photos: selectedPerFood * foodCount,
    sampled: selectedPerFood < availablePerFood,
  }
}
