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
    food_count: null,
    quality: null,
    main_food_quality: null,
    water_quality: null,
    device_model: null,
    container_type: ['无'],
    accessory_type: ['无'],
    rack_level: ['无'],
    food_size: null,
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
    }
    expect(annotationFilterButtonLabel(2)).toBe('数据筛查（2）')
    expect(annotationFilterButtonLabel(0)).toBe('数据筛查')
    expect(annotationFilterSummaryText(2, 3)).toBe('2 项条件 · 匹配 3 张')
    expect(annotationFilterHoverText(filters, annotationFilterDefinitions(null))).toBe(
      '食物名称：包；菜谱名称：已填写（非空且非“无”）',
    )
  })
})
