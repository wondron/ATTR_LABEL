import { describe, expect, it } from 'vitest'
import {
  annotationVersionBadge,
  cloneOptions,
  DEFAULT_OPTIONS,
  fieldLabelTitle,
  FIELD_LABELS,
  FIELD_NAMES,
  FALLBACK_FIELD_DEFINITIONS,
  normaliseOptionList,
  resolveFieldOptions,
} from '@/domain/fields'

describe('DEFAULT_OPTIONS', () => {
  it('keeps the legacy small frying basket spelling', () => {
    expect(DEFAULT_OPTIONS.accessory_type).toContain('小炸篮')
  })
})

describe('FIELD_NAMES and FIELD_LABELS', () => {
  it('lists all thirteen field names with Chinese labels', () => {
    expect(FIELD_NAMES).toHaveLength(13)
    expect(FIELD_LABELS.food_name).toBe('食物名称')
    expect(FIELD_LABELS.accessory_type).toBe('附件类型')
    expect(FIELD_LABELS.recipe_ingredients).toBe('菜谱食材列表')
    expect(FIELD_LABELS.data_type).toBe('数据类型')
    expect(FALLBACK_FIELD_DEFINITIONS.map((item) => item.name)).toEqual([...FIELD_NAMES])
  })
})

describe('cloneOptions', () => {
  it('copies arrays so later mutations do not change the source', () => {
    const copied = cloneOptions(DEFAULT_OPTIONS)
    copied.accessory_type.push('额外')
    expect(DEFAULT_OPTIONS.accessory_type).not.toContain('额外')
  })
})

describe('normaliseOptionList', () => {
  it('puts 无 first for multiple-choice fields', () => {
    expect(normaliseOptionList(['1', '无', '2'], true)).toEqual(['无', '1', '2'])
  })
})

describe('resolveFieldOptions', () => {
  it('uses built-in defaults when config is missing, moving 无 to the front of rack levels', () => {
    const options = resolveFieldOptions(null)
    expect(options.accessory_type).toContain('小炸篮')
    expect(options.rack_level[0]).toBe('无')
    expect(options.data_type).toEqual(['无', '计划外'])
  })

  it('reads configured data types and always puts 无 first', () => {
    const options = resolveFieldOptions({
      annotation_version: '1.7',
      data_dir: '/data',
      allowed_data_roots: [],
      directory_generation: 0,
      fields: [
        { name: 'data_type', label: '数据类型', type: 'select', json_type: 'string', multiple: false, default: '无', options: ['计划外', '补拍', '无'] },
      ],
    })
    expect(options.data_type).toEqual(['无', '计划外', '补拍'])
  })

  it('lets field options and defaults from config override the built-ins', () => {
    const options = resolveFieldOptions({
      annotation_version: '1.7',
      data_dir: '/data',
      allowed_data_roots: [],
      directory_generation: 0,
      fields: [
        {
          name: 'device_model',
          label: '设备型号',
          type: 'select',
          json_type: 'string | null',
          multiple: false,
          default: null,
          options: ['X1'],
        },
      ],
    })
    expect(options.device_model).toEqual(['X1'])
  })
})

describe('fieldLabelTitle', () => {
  it('joins JSON field, type and default for the label tooltip', () => {
    expect(
      fieldLabelTitle({ name: 'food_name', json_type: 'string', default: '无' }),
    ).toBe('JSON 字段 food_name，类型 string，默认 "无"')
  })
})

describe('annotationVersionBadge', () => {
  it('falls back to JSON v1.7', () => {
    expect(annotationVersionBadge(undefined)).toBe('JSON v1.7')
    expect(annotationVersionBadge('1.7')).toBe('JSON v1.7')
  })
})
