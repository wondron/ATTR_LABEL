import { describe, expect, it } from 'vitest'
import { estimatePlan, parseFoods, portionLabels } from '@/domain/shootingPlan'

describe('parseFoods', () => {
  it('splits, trims and deduplicates food names', () => {
    expect(parseFoods('包子，包子、 馒头;\n鸡蛋')).toEqual(['包子', '馒头', '鸡蛋'])
  })
})

describe('portionLabels', () => {
  it('uses 小中大 for three portions and numbers otherwise', () => {
    expect(portionLabels(3)).toEqual(['小', '中', '大'])
    expect(portionLabels(2)).toEqual(['1', '2'])
    expect(portionLabels(0)).toEqual([])
  })
})

describe('estimatePlan', () => {
  it('multiplies cases and uses the target count when sampling', () => {
    const estimate = estimatePlan({
      foods: ['包子', '馒头'],
      containers: ['无', '陶瓷容器'],
      accessories: ['无'],
      rack_level_min: 0,
      rack_level_max: 1,
      portion_count: 3,
      photos_per_case: 2,
      target_per_food: 10,
    })
    expect(estimate.cases_per_food).toBe(12)
    expect(estimate.available_per_food).toBe(24)
    expect(estimate.selected_per_food).toBe(10)
    expect(estimate.total_photos).toBe(20)
    expect(estimate.sampled).toBe(true)
  })
})
