import type { ShootingPlanConfig, ShootingPlanRequest } from '@/api/types'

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


const numberFormat = new Intl.NumberFormat('zh-CN')

export function formatPlanNumber(value: number): string {
  return numberFormat.format(value)
}

export function rackLevelLabel(level: number): string {
  return level === 0 ? '0（底板层）' : `第 ${level} 层`
}

export function planDownloadFileName(now = new Date()): string {
  const timestamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('')
  return `拍摄计划_${timestamp}.txt`
}

export type PlanFormValues = {
  foodsText: string
  containers: string[]
  accessories: string[]
  rackLevelMin: string
  rackLevelMax: string
  portionCount: string
  photosPerCase: string
  targetPerFood: string
}

export function integerFieldValue(
  raw: string,
  label: string,
  options: { optional?: boolean; min?: number; max?: number } = {},
): number | null {
  const optional = Boolean(options.optional)
  const min = options.min ?? 1
  const max = options.max ?? Number.MAX_SAFE_INTEGER
  const text = String(raw).trim()
  if (optional && !text) return null
  const value = Number(text)
  if (!text || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label}请填写 ${min}${max < Number.MAX_SAFE_INTEGER ? `～${formatPlanNumber(max)}` : ' 及以上'}的整数。`)
  }
  return value
}

export function readPlanPayload(values: PlanFormValues, config: ShootingPlanConfig | null): ShootingPlanRequest {
  const limits = config?.limits ?? {
    portion_count: 100,
    max_foods: 1000,
    max_food_name_length: 200,
    max_rows: 0,
    max_sampled_photos: 0,
    max_available_per_food: 1000000000,
  }
  const foods = parseFoods(values.foodsText)
  if (!foods.length) throw new Error('请至少填写一种食物名称。')
  if (foods.length > (limits.max_foods || 1000)) {
    throw new Error(`一次最多填写 ${formatPlanNumber(limits.max_foods || 1000)} 种食物。`)
  }
  if (foods.some((name) => Array.from(name).length > (limits.max_food_name_length || 200))) {
    throw new Error(`食物名称不能超过 ${limits.max_food_name_length || 200} 个字符。`)
  }
  if (foods.some((name) => /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name))) {
    throw new Error('食物名称不能包含制表符、换行或其他控制字符。')
  }
  const containers = values.containers
  const accessories = values.accessories
  if (!containers.length) throw new Error('请至少选择一种容器，不使用容器可选择“无”。')
  if (!accessories.length) throw new Error('请至少选择一种配件，不使用配件可选择“无”。')
  const rackMin = integerFieldValue(values.rackLevelMin, '起始层位', { min: 0, max: 5 })
  const rackMax = integerFieldValue(values.rackLevelMax, '结束层位', { min: 0, max: 5 })
  if (rackMin == null || rackMax == null) throw new Error('请填写层位范围。')
  if (rackMin > rackMax) throw new Error('起始层位不能大于结束层位。')
  const payload: ShootingPlanRequest = {
    foods,
    containers,
    accessories,
    rack_level_min: rackMin,
    rack_level_max: rackMax,
    portion_count: integerFieldValue(values.portionCount, '分量规格数量', { max: limits.portion_count || 100 }) ?? 0,
    photos_per_case: integerFieldValue(values.photosPerCase, '每种情况采集数量') ?? 0,
    target_per_food: integerFieldValue(values.targetPerFood, '每种食物的目标张数', { optional: true }),
  }
  const estimate = estimatePlan(payload)
  if (!Number.isSafeInteger(estimate.available_per_food) || estimate.available_per_food > (limits.max_available_per_food || 1000000000)) {
    throw new Error(`每种食物的完整计划最多 ${formatPlanNumber(limits.max_available_per_food || 1000000000)} 张，请减少条件或每种情况张数。`)
  }
  if (estimate.selected_per_food > estimate.available_per_food) {
    throw new Error(`每种食物最多可拍 ${formatPlanNumber(estimate.available_per_food)} 张，目标张数不能超过该数量。`)
  }
  return payload
}
