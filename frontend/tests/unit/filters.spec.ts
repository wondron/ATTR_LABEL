import { describe, expect, it } from 'vitest'
import { createEmptyAnnotations } from '@/domain/annotations'
import {
  annotationFilterButtonLabel,
  annotationFilterDefinitions,
  annotationFilterHoverText,
  annotationFilterSummaryText,
  availableFilterModes,
  filterDefaultLabel,
  listFilteredImages,
  matchesAnnotationFilters,
  rackLevelCount,
  type AnnotationFilters,
} from '@/domain/filters'
import type { AnnotationValues, ImageListItem } from '@/api/types'

function item(partial: Partial<ImageListItem> & Pick<ImageListItem, 'image_id'>): ImageListItem {
  return {
    name: partial.name ?? partial.image_id,
    relative_dir: '',
    annotation_exists: partial.annotation_exists ?? Boolean(partial.annotations),
    annotation_valid: partial.annotation_valid ?? (partial.annotations ? true : null),
    annotation_error: null,
    annotations: partial.annotations ?? null,
    revision: null,
    size: 128,
    modified_at: '2026-09-05T08:00:00Z',
    image_url: '',
    ...partial,
  }
}

function values(overrides: Partial<AnnotationValues> = {}): AnnotationValues {
  return {
    food_name: '无',
    recipe_name: '无',
    recipe_ingredients: null,
    food_count: null,
    quality: null,
    main_food_quality: null,
    water_quality: null,
    device_model: null,
    container_type: ['无'],
    accessory_type: ['无'],
    rack_level: ['无'],
    food_size: null,
    data_type: '无',
    ...overrides,
  }
}

const defaults = createEmptyAnnotations(null)

describe('filterDefaultLabel', () => {
  it('renders unspecified, joined arrays, and scalar defaults', () => {
    expect(filterDefaultLabel(null)).toBe('未指定')
    expect(filterDefaultLabel(['无'])).toBe('无')
    expect(filterDefaultLabel('包子')).toBe('包子')
  })
})

describe('annotationFilterDefinitions', () => {
  it('exposes filled and keyword modes only on the legacy fields', () => {
    const fields = annotationFilterDefinitions(null)
    const food = fields.find((field) => field.name === 'food_name')
    const quality = fields.find((field) => field.name === 'quality')
    expect(availableFilterModes(food!).map(([mode]) => mode)).toEqual([
      'all',
      'default',
      'value',
      'filled',
      'contains',
    ])
    expect(availableFilterModes(quality!).map(([mode]) => mode)).toEqual(['all', 'default', 'value'])
  })

  it('offers multi-level and single-level modes only on rack levels', () => {
    const fields = annotationFilterDefinitions(null)
    const rack = fields.find((field) => field.name === 'rack_level')
    const accessory = fields.find((field) => field.name === 'accessory_type')
    expect(availableFilterModes(rack!)).toEqual([
      ['all', '不限'],
      ['default', '默认值（无）'],
      ['value', '包含任一所选值'],
      ['multi_level', '多层（勾选两层及以上）'],
      ['single_level', '单层（只勾一层）'],
    ])
    expect(availableFilterModes(accessory!).map(([mode]) => mode)).toEqual(['all', 'default', 'value'])
  })
})

describe('rack level count filters', () => {
  it('count distinct checked levels, ignore “无”, and use defaults for unlabeled images', () => {
    const cases: Array<[ImageListItem, boolean, boolean]> = [
      [item({ image_id: 'two.jpg', annotations: values({ rack_level: ['1', '3'] }) }), true, false],
      [item({ image_id: 'floor-two.jpg', annotations: values({ rack_level: ['0', '2'] }) }), true, false],
      [item({ image_id: 'one.jpg', annotations: values({ rack_level: ['2'] }) }), false, true],
      [item({ image_id: 'floor.jpg', annotations: values({ rack_level: ['0'] }) }), false, true],
      [item({ image_id: 'dup.jpg', annotations: values({ rack_level: ['2', '2'] }) }), false, true],
      [item({ image_id: 'none.jpg', annotations: values() }), false, false],
      [item({ image_id: 'new.jpg' }), false, false],
    ]
    for (const [entry, multi, single] of cases) {
      expect([
        entry.image_id,
        matchesAnnotationFilters(entry, { rack_level: { mode: 'multi_level' } }, defaults),
        matchesAnnotationFilters(entry, { rack_level: { mode: 'single_level' } }, defaults),
      ]).toEqual([entry.image_id, multi, single])
    }
    const invalid = item({ image_id: 'bad.jpg', annotation_exists: true, annotation_valid: false, annotations: null })
    expect(matchesAnnotationFilters(invalid, { rack_level: { mode: 'multi_level' } }, defaults)).toBe(false)
    expect(rackLevelCount(['无'])).toBe(0)
    expect(rackLevelCount(null)).toBe(0)
  })
})

describe('matchesAnnotationFilters', () => {
  it('ANDs fields, ORs checkbox values, matches defaults, filled names, keywords and numbers, and excludes invalid JSON', () => {
    const filters: AnnotationFilters = {
      food_name: { mode: 'contains', value: '包' },
      accessory_type: { mode: 'value', values: ['小炸篮', '烤盘'] },
      quality: { mode: 'value', value: 12.5 },
    }
    const matching = item({
      image_id: 'a.jpg',
      annotations: values({ food_name: '包子', accessory_type: ['小炸篮'], quality: 12.5 }),
    })
    const otherName = item({
      image_id: 'b.jpg',
      annotations: values({ food_name: '鸡蛋', accessory_type: ['小炸篮'], quality: 12.5 }),
    })
    const invalid = item({
      image_id: 'c.jpg',
      annotation_exists: true,
      annotation_valid: false,
      annotations: null,
    })
    expect(matchesAnnotationFilters(matching, filters, defaults)).toBe(true)
    expect(matchesAnnotationFilters(otherName, filters, defaults)).toBe(false)
    expect(matchesAnnotationFilters(invalid, filters, defaults)).toBe(false)
    expect(
      matchesAnnotationFilters(
        item({ image_id: 'd.jpg', annotations: values({ recipe_name: '蒸包' }) }),
        { recipe_name: { mode: 'filled' } },
        defaults,
      ),
    ).toBe(true)
    expect(
      matchesAnnotationFilters(
        item({ image_id: 'e.jpg', annotations: values() }),
        { recipe_name: { mode: 'filled' } },
        defaults,
      ),
    ).toBe(false)
    expect(
      matchesAnnotationFilters(
        item({ image_id: 'f.jpg', annotations: values({ container_type: ['无'] }) }),
        { container_type: { mode: 'default' } },
        defaults,
      ),
    ).toBe(true)
  })
})

describe('listFilteredImages', () => {
  it('applies search, status, and attribute filters together', () => {
    const images = [
      item({ image_id: 'bao.jpg', name: '包子.jpg', annotations: values({ food_name: '包子' }) }),
      item({ image_id: 'egg.jpg', name: '鸡蛋.jpg', annotations: values({ food_name: '鸡蛋' }) }),
      item({
        image_id: 'bad.jpg',
        name: '坏.json',
        annotation_exists: true,
        annotation_valid: false,
        annotations: null,
      }),
      item({ image_id: 'plain.jpg', name: '空白.jpg' }),
    ]
    const visible = listFilteredImages(images, {
      search: '包',
      statusFilter: 'labeled',
      annotationFilters: { food_name: { mode: 'contains', value: '包' } },
      defaults,
    })
    expect(visible.map((entry) => entry.image_id)).toEqual(['bao.jpg'])
  })
})

describe('filter summary text', () => {
  it('builds the button, summary and hover copy from the applied conditions', () => {
    const filters: AnnotationFilters = {
      food_name: { mode: 'contains', value: '包' },
      recipe_name: { mode: 'filled' },
      rack_level: { mode: 'multi_level' },
    }
    expect(annotationFilterButtonLabel(2)).toBe('数据筛查（2）')
    expect(annotationFilterButtonLabel(0)).toBe('数据筛查')
    expect(annotationFilterSummaryText(2, 3)).toBe('2 项条件 · 匹配 3 张')
    expect(annotationFilterHoverText(filters, annotationFilterDefinitions(null))).toBe(
      '食物名称：包；菜谱名称：已填写（非空且非“无”）；层位：多层（勾选两层及以上）',
    )
  })
})

describe('recipe ingredient and data type filters', () => {
  it('find ingredients by keyword, treat a missing list as empty, and match data types', () => {
    const fields = annotationFilterDefinitions(null)
    const ingredients = fields.find((field) => field.name === 'recipe_ingredients')
    const dataType = fields.find((field) => field.name === 'data_type')
    expect(availableFilterModes(ingredients!).map(([mode]) => mode)).toEqual([
      'all',
      'default',
      'value',
      'filled',
      'contains',
    ])
    expect(availableFilterModes(ingredients!)[1]).toEqual(['default', '默认值（未指定）'])
    expect(dataType?.options).toEqual(['无', '计划外'])
    expect(availableFilterModes(dataType!).map(([mode]) => mode)).toEqual(['all', 'default', 'value', 'filled'])

    const apple = item({ image_id: 'apple.jpg', annotations: values({ recipe_ingredients: '苹果 香蕉', data_type: '计划外' }) })
    const empty = item({ image_id: 'empty.jpg', annotations: values() })
    const legacy = item({ image_id: 'legacy.jpg', annotations: { food_name: '包子' } as AnnotationValues })
    const unlabeled = item({ image_id: 'new.jpg' })
    const names = (filters: AnnotationFilters) =>
      [apple, empty, legacy, unlabeled]
        .filter((entry) => matchesAnnotationFilters(entry, filters, defaults))
        .map((entry) => entry.image_id)

    expect(names({ recipe_ingredients: { mode: 'contains', value: '香蕉' } })).toEqual(['apple.jpg'])
    expect(names({ recipe_ingredients: { mode: 'contains', value: 'nul' } })).toEqual([])
    expect(names({ recipe_ingredients: { mode: 'filled' } })).toEqual(['apple.jpg'])
    expect(names({ recipe_ingredients: { mode: 'default' } })).toEqual(['empty.jpg', 'legacy.jpg', 'new.jpg'])
    expect(names({ data_type: { mode: 'value', value: '计划外' } })).toEqual(['apple.jpg'])
    expect(names({ data_type: { mode: 'filled' } })).toEqual(['apple.jpg'])
    expect(names({ data_type: { mode: 'default' } })).toEqual(['empty.jpg', 'legacy.jpg', 'new.jpg'])
  })
})
