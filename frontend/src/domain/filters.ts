import type { ConfigResponse, FieldName, ImageListItem } from '@/api/types'
import { createEmptyAnnotations, type AnnotationDraft } from './annotations'
import { FIELD_LABELS, resolveFieldOptions, type FieldOptions } from './fields'
import { imageStatus, type ImageStatus, type StatusFilter } from './images'

export type FilterMode =
  | 'all'
  | 'default'
  | 'value'
  | 'filled'
  | 'contains'
  | 'multi_level'
  | 'single_level'

export type AnnotationFilterCondition = {
  mode: Exclude<FilterMode, 'all'>
  values?: string[]
  value?: string | number
}

export type AnnotationFilters = Partial<Record<FieldName, AnnotationFilterCondition>>

export type FilterFieldDefinition = {
  name: FieldName
  label: string
  default: unknown
  multiple: boolean
  numeric: boolean
  decimal: boolean
  options: string[]
}

const NUMERIC_FIELDS: FieldName[] = [
  'food_count',
  'quality',
  'main_food_quality',
  'water_quality',
  'food_size',
]
const DECIMAL_FIELDS: FieldName[] = ['quality', 'main_food_quality', 'water_quality']
const FILLED_FIELDS: FieldName[] = ['food_name', 'recipe_name', 'recipe_ingredients', 'device_model', 'data_type']
const KEYWORD_FIELDS: FieldName[] = ['food_name', 'recipe_name', 'recipe_ingredients']
// 多层摆放时标注勾选实际各层，训练只用最上层；按勾选的层数筛查，便于集中复核多层图片
const LEVEL_COUNT_FIELDS: FieldName[] = ['rack_level']
const MODE_LABELS: Partial<Record<FilterMode, string>> = {
  filled: '已填写（非空且非“无”）',
  multi_level: '多层（勾选两层及以上）',
  single_level: '单层（只勾一层）',
}

/** 选择后不用再填写或勾选值的模式。 */
export const VALUELESS_FILTER_MODES: ReadonlySet<FilterMode> = new Set<FilterMode>([
  'default',
  'filled',
  'multi_level',
  'single_level',
])

/** 勾选的层数，不计“无”。 */
export function rackLevelCount(value: unknown): number {
  if (!Array.isArray(value)) return 0
  const levels = value.map((entry) => String(entry).trim()).filter((entry) => entry !== '' && entry !== '无')
  return new Set(levels).size
}

export function filterDefaultLabel(value: unknown): string {
  if (value == null || value === '') return '未指定'
  return Array.isArray(value) ? value.join('、') : String(value)
}

export function annotationFilterDefinitions(
  config?: ConfigResponse | null,
  options?: FieldOptions,
): FilterFieldDefinition[] {
  const defaults = createEmptyAnnotations(config)
  const fieldOptions = options ?? resolveFieldOptions(config)
  return (Object.entries(FIELD_LABELS) as Array<[FieldName, string]>).map(([name, label]) => ({
    name,
    label,
    default: defaults[name],
    multiple: Array.isArray(defaults[name]),
    numeric: NUMERIC_FIELDS.includes(name),
    decimal: DECIMAL_FIELDS.includes(name),
    options: fieldOptions[name as keyof FieldOptions] || [],
  }))
}

export function availableFilterModes(field: FilterFieldDefinition): Array<[FilterMode, string]> {
  const modes: Array<[FilterMode, string]> = [
    ['all', '不限'],
    ['default', `默认值（${filterDefaultLabel(field.default)}）`],
    ['value', field.multiple ? '包含任一所选值' : '等于指定值'],
  ]
  if (FILLED_FIELDS.includes(field.name)) {
    modes.push(['filled', MODE_LABELS.filled!])
  }
  if (KEYWORD_FIELDS.includes(field.name)) {
    modes.push(['contains', '包含关键词'])
  }
  if (LEVEL_COUNT_FIELDS.includes(field.name)) {
    modes.push(['multi_level', MODE_LABELS.multi_level!], ['single_level', MODE_LABELS.single_level!])
  }
  return modes
}

export function matchesAnnotationFilters(
  item: Pick<ImageListItem, 'annotation_valid' | 'annotations'>,
  filters: AnnotationFilters,
  defaults: AnnotationDraft,
): boolean {
  if (!Object.keys(filters).length) return true
  if (item.annotation_valid === false) return false
  const annotations = { ...defaults, ...item.annotations } as Record<string, unknown>
  return (Object.entries(filters) as Array<[FieldName, AnnotationFilterCondition]>).every(([name, condition]) => {
    const value = annotations[name]
    if (condition.mode === 'filled') {
      const text = value == null ? '' : String(value).trim()
      return text !== '' && text !== '无'
    }
    if (condition.mode === 'default') {
      const fallback = defaults[name]
      if (Array.isArray(fallback)) {
        return Array.isArray(value) && value.length === fallback.length && fallback.every((entry) => value.includes(entry))
      }
      if (fallback == null || fallback === '') return value == null || value === ''
      return String(value) === String(fallback)
    }
    if (condition.mode === 'multi_level') return rackLevelCount(value) >= 2
    if (condition.mode === 'single_level') return rackLevelCount(value) === 1
    if (condition.values) return Array.isArray(value) && condition.values.some((entry) => value.includes(entry))
    if (condition.mode === 'contains') {
      return String(value ?? '')
        .toLocaleLowerCase('zh-CN')
        .includes(String(condition.value).toLocaleLowerCase('zh-CN'))
    }
    if (typeof condition.value === 'number') {
      return value != null && value !== '' && Number(value) === condition.value
    }
    return value === condition.value
  })
}

export function listFilteredImages(
  images: ImageListItem[],
  options: {
    search?: string
    statusFilter?: StatusFilter
    annotationFilters?: AnnotationFilters
    defaults: AnnotationDraft
    draftImageIds?: ReadonlySet<string>
  },
): ImageListItem[] {
  const query = String(options.search ?? '')
    .trim()
    .toLocaleLowerCase('zh-CN')
  const statusFilter = options.statusFilter ?? 'all'
  const filters = options.annotationFilters ?? {}
  const draftImageIds = options.draftImageIds ?? new Set<string>()
  return images.filter((item) => {
    const name = String(item.name || item.image_id || '')
      .toLocaleLowerCase('zh-CN')
    if (query && !name.includes(query)) return false
    if (!matchesAnnotationFilters(item, filters, options.defaults)) return false
    const status: ImageStatus = imageStatus(item, draftImageIds)
    if (statusFilter === 'all') return true
    if (statusFilter === 'unlabeled') return status === 'unlabeled' || status === 'draft'
    if (statusFilter === 'labeled') return Boolean(item.annotation_exists)
    return status === statusFilter
  })
}

export function annotationFilterButtonLabel(count: number): string {
  return count ? `数据筛查（${count}）` : '数据筛查'
}

export function annotationFilterSummaryText(count: number, matchCount: number): string {
  return count ? `${count} 项条件 · 匹配 ${matchCount} 张` : ''
}

export function annotationFilterHoverText(
  filters: AnnotationFilters,
  definitions: FilterFieldDefinition[],
): string {
  return definitions
    .filter((field) => filters[field.name])
    .map((field) => {
      const condition = filters[field.name]
      if (!condition) return ''
      const valueText =
        condition.mode === 'default'
          ? filterDefaultLabel(field.default)
          : MODE_LABELS[condition.mode]
            ?? (condition.values ? condition.values.join(' / ') : String(condition.value))
      return `${field.label}：${valueText}`
    })
    .join('；')
}
