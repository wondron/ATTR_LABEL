import { describe, expect, it } from 'vitest'
import { createEmptyAnnotations, normaliseAnnotations } from '@/domain/annotations'
import {
  CARRY_FIELDS,
  DEFAULT_CARRY_FIELDS,
  carriedText,
  carriedTitle,
  carryFieldLabel,
  carryListText,
  keptText,
  keptTitle,
  parseCarryFields,
  planCarry,
  serialiseCarryFields,
} from '@/domain/carry'
import { FIELD_NAMES } from '@/domain/fields'

const defaults = createEmptyAnnotations(null)

describe('carry settings storage', () => {
  it('defaults to the names and device model when nothing or something broken is stored', () => {
    expect(DEFAULT_CARRY_FIELDS).toEqual(['food_name', 'recipe_name', 'device_model'])
    expect(parseCarryFields(null)).toEqual(['food_name', 'recipe_name', 'device_model'])
    for (const raw of ['{bad', '[]', '"food_name"', '{"fields":"food_name"}', 'null']) {
      expect([raw, parseCarryFields(raw)]).toEqual([raw, ['food_name', 'recipe_name', 'device_model']])
    }
  })

  it('round-trips a choice in form order, drops unknown names, and keeps an empty choice', () => {
    const stored = serialiseCarryFields(['data_type', 'food_name', 'unknown', 'data_type', 'container_type'])
    expect(JSON.parse(stored)).toEqual({ version: 1, fields: ['food_name', 'container_type', 'data_type'] })
    expect(parseCarryFields(stored)).toEqual(['food_name', 'container_type', 'data_type'])
    expect(parseCarryFields(serialiseCarryFields([]))).toEqual([])
  })

  it('offers every attribute', () => {
    expect([...CARRY_FIELDS]).toEqual([...FIELD_NAMES])
    expect(CARRY_FIELDS.map(carryFieldLabel)).toEqual([
      '食物名称', '菜谱名称', '菜谱食材列表', '食物数量', '总重量', '主食材重量', '含水质量',
      '设备型号', '容器类型', '附件类型', '层位', '食物尺寸', '数据类型',
    ])
  })
})

describe('carry messages', () => {
  it('keeps the previous wording for names and device models', () => {
    expect(carriedTitle(['food_name', 'recipe_name'])).toBe('已带入名称')
    expect(carriedTitle(['device_model'])).toBe('已带入设备型号')
    expect(carriedTitle(['device_model', 'recipe_name', 'food_name'])).toBe('已带入名称和设备型号')
    expect(carriedText(['food_name', 'recipe_name', 'device_model'])).toBe(
      '已从上一张带入食物名称、菜谱名称和设备型号，核对其余属性后保存。',
    )
    expect(keptTitle(['food_name', 'device_model'])).toBe('保留已有名称和设备型号')
    expect(keptText(['food_name', 'device_model'])).toBe('这张已有食物名称和设备型号，未用上一张的值覆盖。')
  })

  it('names up to three kinds in the title and counts beyond that', () => {
    expect(carriedTitle(['food_name', 'device_model', 'data_type'])).toBe('已带入名称、设备型号和数据类型')
    expect(carriedTitle(['quality', 'container_type', 'rack_level', 'data_type'])).toBe('已带入 4 项属性')
    expect(keptTitle(['food_name', 'recipe_name', 'quality', 'container_type', 'data_type'])).toBe('保留已有 5 项属性')
    expect(carryListText(['water_quality', 'quality'])).toBe('总重量和含水质量')
  })
})

describe('planCarry', () => {
  const source = normaliseAnnotations({
    food_name: '鸡翅',
    recipe_name: '奥尔良烤翅',
    recipe_ingredients: '鸡翅 盐',
    food_count: 6,
    quality: 250.5,
    device_model: 'C9277A',
    container_type: ['陶瓷容器'],
    accessory_type: ['烤架', '遮挡'],
    rack_level: ['2'],
    data_type: '计划外',
  })

  it('fills only the chosen fields that the next image still has at their defaults', () => {
    const target = normaliseAnnotations({ food_name: '土豆', accessory_type: ['遮挡', '烤架'] })
    const plan = planCarry(source, target, defaults, [...CARRY_FIELDS])
    expect(plan.filled).toEqual([
      'recipe_name', 'recipe_ingredients', 'food_count', 'quality', 'device_model', 'container_type', 'rack_level', 'data_type',
    ])
    expect(plan.kept).toEqual(['food_name']) // 下一张已有名称；附件相同（不计顺序）不算保留
    expect(plan.next).toMatchObject({
      food_name: '土豆',
      recipe_name: '奥尔良烤翅',
      recipe_ingredients: '鸡翅 盐',
      food_count: '6',
      quality: '250.5',
      main_food_quality: '',
      device_model: 'C9277A',
      container_type: ['陶瓷容器'],
      accessory_type: ['遮挡', '烤架'],
      rack_level: ['2'],
      data_type: '计划外',
    })
    expect(target.recipe_name).toBe('无') // 不改动传入的草稿
    expect(plan.next.container_type).not.toBe(source.container_type)
  })

  it('carries nothing that is unchosen, empty, or at its default in the previous image', () => {
    const target = createEmptyAnnotations(null)
    expect(planCarry(source, target, defaults, []).filled).toEqual([])
    expect(planCarry(source, target, defaults, ['quality']).filled).toEqual(['quality'])
    const blank = createEmptyAnnotations(null)
    const plan = planCarry(blank, normaliseAnnotations({ food_name: '土豆', data_type: '计划外' }), defaults, [...CARRY_FIELDS])
    expect(plan.filled).toEqual([])
    expect(plan.kept).toEqual([])
  })
})
