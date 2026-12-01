import { describe, expect, it, test } from 'vitest'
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

function payload(changes: Partial<Parameters<typeof estimatePlan>[0]> = {}) {
  return {
    foods: ['鸡翅', '土豆'],
    containers: ['无', '玻璃容器'],
    accessories: ['无', '烤盘'],
    rack_level_min: 1,
    rack_level_max: 3,
    portion_count: 3,
    photos_per_case: 5,
    target_per_food: null,
    ...changes,
  }
}

test('food-list parsing removes duplicate names and blank lines', () => {
  expect(parseFoods(' 鸡翅 \n\n土豆\n鸡翅\n 土豆 \n玉米')).toEqual([
    '鸡翅', '土豆', '玉米',
  ])
})

test('three portions use 小中大; other counts keep numeric order', () => {
  expect(portionLabels(3)).toEqual(['小', '中', '大'])
  expect(portionLabels(5)).toEqual(['1', '2', '3', '4', '5'])
  expect(portionLabels(12)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)))
})

test('blank target estimates every layer and every complete case for each food', () => {
  const estimate = estimatePlan(payload())
  expect(estimate.food_count).toBe(2)
  expect(estimate.cases_per_food).toBe(36)
  expect(estimate.available_per_food).toBe(180)
  expect(estimate.selected_per_food).toBe(180)
  expect(estimate.total_photos).toBe(360)
  expect(estimate.sampled).toBe(false)
})

test('target is a per-food count and need not be a multiple of case size', () => {
  const estimate = estimatePlan(payload({ target_per_food: 7 }))
  expect(estimate.selected_per_food).toBe(7)
  expect(estimate.total_photos).toBe(14)
  expect(estimate.sampled).toBe(true)
})

test('an explicit target equal to capacity keeps all tasks', () => {
  const estimate = estimatePlan(payload({ target_per_food: 180 }))
  expect(estimate.selected_per_food).toBe(180)
  expect(estimate.total_photos).toBe(360)
  expect(estimate.sampled).toBe(false)
})

test('layer zero is a valid inclusive range endpoint', () => {
  const estimate = estimatePlan(payload({
    foods: ['包子'],
    containers: ['无'],
    accessories: ['烤盘'],
    rack_level_min: 0,
    rack_level_max: 0,
    portion_count: 5,
    photos_per_case: 2,
  }))
  expect(estimate.cases_per_food).toBe(5)
  expect(estimate.available_per_food).toBe(10)
  expect(estimate.total_photos).toBe(10)
})
