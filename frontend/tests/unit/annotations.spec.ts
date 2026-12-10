import { describe, expect, it } from 'vitest'
import {
  createEmptyAnnotations,
  normaliseAnnotations,
  normaliseMulti,
  serialiseAnnotations,
  validateDraft,
} from '@/domain/annotations'
import { resolveFieldOptions } from '@/domain/fields'
import type { FieldDefinition } from '@/api/types'

const options = resolveFieldOptions(null)

describe('normaliseMulti', () => {
  it('splits mixed separators, trims, deduplicates, and drops 无 when other values exist', () => {
    expect(normaliseMulti('烤盘、 小炸篮, 烤盘，遮挡 / 无 | 炸烤盘', ['无'])).toEqual([
      '烤盘',
      '小炸篮',
      '遮挡',
      '炸烤盘',
    ])
  })

  it('uses the fallback when the value is empty', () => {
    expect(normaliseMulti('', ['无'])).toEqual(['无'])
    expect(normaliseMulti(['', '  '], ['无'])).toEqual(['无'])
  })
})

describe('normaliseAnnotations', () => {
  it('fills default names, clears numeric blanks, and unwraps a single-item food_size array', () => {
    const draft = normaliseAnnotations({
      food_name: '  ',
      recipe_name: null,
      food_count: '无',
      quality: null,
      device_model: 'None',
      food_size: ['8'],
    })
    expect(draft.food_name).toBe('无')
    expect(draft.recipe_name).toBe('无')
    expect(draft.food_count).toBe('')
    expect(draft.quality).toBe('')
    expect(draft.device_model).toBe(null)
    expect(draft.food_size).toBe('8')
  })
})

describe('createEmptyAnnotations', () => {
  it('uses built-in defaults and lets config field defaults override them', () => {
    const builtIn = createEmptyAnnotations(null)
    expect(builtIn.food_name).toBe('无')
    expect(builtIn.container_type).toEqual(['无'])
    expect(builtIn.food_count).toBe('')

    const override = createEmptyAnnotations({
      annotation_version: '1.7',
      data_dir: '/data',
      allowed_data_roots: [],
      directory_generation: 0,
      fields: [{ name: 'food_name', default: '包子' } as FieldDefinition],
    })
    expect(override.food_name).toBe('包子')
  })
})

describe('serialiseAnnotations', () => {
  it('turns empty numeric strings into null and empty recipe names into 无', () => {
    const draft = normaliseAnnotations({ food_name: '包子', recipe_name: '', quality: '12.5' })
    draft.recipe_name = ''
    expect(serialiseAnnotations(draft)).toMatchObject({
      food_name: '包子',
      recipe_name: '无',
      quality: 12.5,
      food_count: null,
      container_type: ['无'],
    })
  })
})

describe('validateDraft', () => {
  it('returns the legacy messages for invalid values', () => {
    const draft = normaliseAnnotations({ food_name: '包子' })
    draft.food_name = '   '
    draft.food_count = '1.5'
    draft.quality = '重'
    draft.device_model = 'X100'
    draft.container_type = []
    draft.accessory_type = ['无', '烤盘']
    draft.rack_level = ['飞盘']
    draft.food_size = '0'
    expect(validateDraft(draft, options)).toEqual({
      food_name: '请填写主要食物名称。',
      food_count: '个数必须是大于或等于 0 的整数。',
      quality: '总重量必须是数字。',
      device_model: '请选择有效的设备型号。',
      container_type: '请至少选择一个值；无法判断请选择“无”。',
      accessory_type: '“无”不能与其他值同时选择。',
      rack_level: '“飞盘”不在允许的枚举中。',
      food_size: '尺寸必须是大于 0 的整数。',
    })
  })

  it('accepts empty numeric fields, zero counts, and null device models', () => {
    const draft = normaliseAnnotations({ food_name: '包子', food_count: '0' })
    expect(validateDraft(draft, options)).toEqual({})
  })

  it('keeps 未知 and 无 as device values distinct from an unspecified null', () => {
    for (const value of ['未知', '无']) {
      const draft = normaliseAnnotations({ food_name: '包子', device_model: value })
      expect(draft.device_model).toBe(value)
      expect(validateDraft(draft, options)).toEqual({})
      expect(serialiseAnnotations(draft).device_model).toBe(value)
    }
    expect(serialiseAnnotations(normaliseAnnotations({ food_name: '包子' })).device_model).toBe(null)
  })
})

describe('recipe_ingredients', () => {
  it('defaults to empty and is saved as null when blank', () => {
    const draft = createEmptyAnnotations(null)
    expect(draft.recipe_ingredients).toBe('')
    draft.food_name = '包子'
    expect(validateDraft(draft, options)).toEqual({})
    expect(serialiseAnnotations(draft).recipe_ingredients).toBe(null)
    draft.recipe_ingredients = ' \u3000 '
    expect(serialiseAnnotations(draft).recipe_ingredients).toBe(null)
  })

  it('loads and saves ingredients separated by one half-width space', () => {
    const draft = normaliseAnnotations({ food_name: '包子', recipe_ingredients: '  苹果\u3000香蕉  葡萄 ' })
    expect(draft.recipe_ingredients).toBe('苹果 香蕉 葡萄')
    draft.recipe_ingredients = ' 苹果  香蕉\t'
    expect(validateDraft(draft, options)).toEqual({})
    expect(serialiseAnnotations(draft).recipe_ingredients).toBe('苹果 香蕉')
  })

  it('rejects Chinese and English punctuation, letters, digits and invisible characters', () => {
    const draft = normaliseAnnotations({ food_name: '包子' })
    for (const [value, message] of [
      ['苹果，香蕉', '只能有中文和空格，不能有“，”。'],
      ['苹果,香蕉', '只能有中文和空格，不能有“,”。'],
      ['苹果、香蕉；葡萄。', '只能有中文和空格，不能有“、”“；”“。”。'],
      ['apple', '只能有中文和空格，不能有“a”“p”“l”“e”。'],
      ['鸡蛋2个', '只能有中文和空格，不能有“2”。'],
      ['苹果\u200b香蕉', '只能有中文和空格，不能有不可见字符 U+200B。'],
      ['abcdefg', '只能有中文和空格，不能有“a”“b”“c”“d”“e”等。'],
    ] as const) {
      draft.recipe_ingredients = value
      expect([value, validateDraft(draft, options)]).toEqual([value, { recipe_ingredients: message }])
    }
  })
})

describe('data_type', () => {
  it('defaults to 无, takes the configured default, and must be one of the options', () => {
    expect(options.data_type).toEqual(['无', '计划外'])
    const draft = createEmptyAnnotations(null)
    expect(draft.data_type).toBe('无')
    expect(normaliseAnnotations({ data_type: ' 计划外 ' }).data_type).toBe('计划外')
    expect(normaliseAnnotations({ data_type: '' }).data_type).toBe('无')
    const configured = createEmptyAnnotations({
      annotation_version: '1.7',
      data_dir: '/data',
      allowed_data_roots: [],
      directory_generation: 0,
      fields: [{ name: 'data_type', default: '计划外' } as FieldDefinition],
    })
    expect(configured.data_type).toBe('计划外')
    draft.food_name = '包子'
    draft.data_type = '补拍'
    expect(validateDraft(draft, options)).toEqual({ data_type: '请选择有效的数据类型。' })
    draft.data_type = '计划外'
    expect(validateDraft(draft, options)).toEqual({})
    expect(serialiseAnnotations(draft).data_type).toBe('计划外')
  })
})
