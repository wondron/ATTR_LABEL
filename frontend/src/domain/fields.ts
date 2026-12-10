import type { ConfigResponse, FieldDefinition, FieldName } from '@/api/types'

/**
 * 旧版 DEFAULT_OPTIONS（含「小炸篮」）。配置读取失败或字段未提供 options 时使用。
 * 实际选项由后端读取 config/labels.json 后经 /api/v1/config 下发；新增型号或类别时不必修改这里。
 * rack_level 保持旧顺序（「无」在末尾）；resolveFieldOptions 会把「无」移到多选列表首位。
 */
export const DEFAULT_OPTIONS = Object.freeze({
  container_type: [
    '无',
    '玻璃容器',
    '塑料容器',
    '陶瓷容器',
    '泡沫容器',
    '金属容器',
    '木质/竹制容器',
    '纸质容器',
    '珐琅锅',
    '保鲜膜',
    '铝箔纸',
  ],
  accessory_type: [
    '无',
    '玻璃蒸烤盘',
    '脆烤盘',
    '微波专用烤架',
    '烤架',
    '炸烤网架',
    '烤盘',
    '有孔蒸盘',
    '无孔蒸盘',
    '小炸篮',
    '转轴烤叉',
    '旋转烤串',
    '炸烤盘',
    '遮挡',
  ],
  rack_level: ['0', '1', '2', '3', '4', '5', '无'],
  device_model: ['C9277A', 'CQ09-i9', 'C87-i7Pro', 'CT7A-C2U', '未知', '无'],
  data_type: ['无', '计划外'],
})

/** 设备型号下拉框中非具体型号的说明；保存的值仍是原字符串，未指定保存为 null。 */
export const DEVICE_OPTION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  未知: '未知（其他厂商的一体机）',
  无: '无（不是一体机内部）',
})

export type DefaultOptions = typeof DEFAULT_OPTIONS
export type OptionField = keyof DefaultOptions
export type FieldOptions = Record<OptionField, string[]>

export const FIELD_NAMES = [
  'food_name',
  'recipe_name',
  'recipe_ingredients',
  'food_count',
  'quality',
  'main_food_quality',
  'water_quality',
  'device_model',
  'container_type',
  'accessory_type',
  'rack_level',
  'food_size',
  'data_type',
] as const satisfies readonly FieldName[]

export const FIELD_LABELS: Record<FieldName, string> = {
  food_name: '食物名称',
  recipe_name: '菜谱名称',
  recipe_ingredients: '菜谱食材列表',
  food_count: '食物数量',
  quality: '总重量（g）',
  main_food_quality: '主食材重量（g）',
  water_quality: '含水质量（g）',
  device_model: '设备型号',
  container_type: '容器类型',
  accessory_type: '附件类型',
  rack_level: '层位',
  food_size: '食物尺寸',
  data_type: '数据类型',
}

export const BUILTIN_DEFAULTS = {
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
} as const

export const FALLBACK_FIELD_DEFINITIONS: FieldDefinition[] = [
  {
    name: 'food_name',
    label: FIELD_LABELS.food_name,
    type: 'text',
    json_type: 'string',
    multiple: false,
    default: '无',
  },
  {
    name: 'recipe_name',
    label: FIELD_LABELS.recipe_name,
    type: 'text',
    json_type: 'string',
    multiple: false,
    default: '无',
  },
  {
    name: 'recipe_ingredients',
    label: FIELD_LABELS.recipe_ingredients,
    type: 'text',
    json_type: 'string | null',
    multiple: false,
    nullable: true,
    default: null,
  },
  {
    name: 'food_count',
    label: FIELD_LABELS.food_count,
    type: 'integer',
    json_type: 'int | null',
    multiple: false,
    nullable: true,
    default: null,
  },
  {
    name: 'quality',
    label: FIELD_LABELS.quality,
    type: 'number',
    json_type: 'float | null',
    multiple: false,
    nullable: true,
    default: null,
  },
  {
    name: 'main_food_quality',
    label: FIELD_LABELS.main_food_quality,
    type: 'number',
    json_type: 'float | null',
    multiple: false,
    nullable: true,
    default: null,
  },
  {
    name: 'water_quality',
    label: FIELD_LABELS.water_quality,
    type: 'number',
    json_type: 'float | null',
    multiple: false,
    nullable: true,
    default: null,
  },
  {
    name: 'device_model',
    label: FIELD_LABELS.device_model,
    type: 'select',
    json_type: 'string | null',
    multiple: false,
    nullable: true,
    default: null,
    options: [...DEFAULT_OPTIONS.device_model],
  },
  {
    name: 'container_type',
    label: FIELD_LABELS.container_type,
    type: 'select',
    json_type: 'list[string]',
    multiple: true,
    default: ['无'],
    options: [...DEFAULT_OPTIONS.container_type],
  },
  {
    name: 'accessory_type',
    label: FIELD_LABELS.accessory_type,
    type: 'select',
    json_type: 'list[string]',
    multiple: true,
    default: ['无'],
    options: [...DEFAULT_OPTIONS.accessory_type],
  },
  {
    name: 'rack_level',
    label: FIELD_LABELS.rack_level,
    type: 'select',
    json_type: 'list[string]',
    multiple: true,
    default: ['无'],
    options: [...DEFAULT_OPTIONS.rack_level],
  },
  {
    name: 'food_size',
    label: FIELD_LABELS.food_size,
    type: 'integer',
    json_type: 'int | null',
    multiple: false,
    nullable: true,
    default: null,
  },
  {
    name: 'data_type',
    label: FIELD_LABELS.data_type,
    type: 'select',
    json_type: 'string',
    multiple: false,
    default: '无',
    options: [...DEFAULT_OPTIONS.data_type],
  },
]

export function cloneOptions(source: Record<OptionField, readonly string[]>): FieldOptions {
  return {
    container_type: [...source.container_type],
    accessory_type: [...source.accessory_type],
    rack_level: [...source.rack_level],
    device_model: [...source.device_model],
    data_type: [...source.data_type],
  }
}

export function normaliseOptionList(values: readonly unknown[] | undefined, includeNone: boolean): string[] {
  const result: string[] = []
  for (const value of values || []) {
    const stringValue = String(value).trim()
    if (stringValue && !result.includes(stringValue)) result.push(stringValue)
  }
  if (includeNone) {
    const noneIndex = result.indexOf('无')
    if (noneIndex >= 0) result.splice(noneIndex, 1)
    result.unshift('无')
  }
  return result
}

type LooseConfig = ConfigResponse & {
  enums?: unknown
  options?: unknown
  attributes?: unknown
}

function findOptionArray(config: ConfigResponse | null | undefined, field: OptionField, aliases: string[]): string[] {
  const fieldConfig = Array.isArray(config?.fields)
    ? config.fields.find((item) => item && item.name === field)
    : undefined
  if (fieldConfig && Array.isArray(fieldConfig.options) && fieldConfig.options.length) {
    return fieldConfig.options
  }

  const loose = config as LooseConfig | null | undefined
  const sources: unknown[] = [loose?.enums, loose?.options, loose?.attributes, config].filter(Boolean)

  function readCandidate(source: unknown, name: string): string[] | undefined {
    if (!source || typeof source !== 'object') return undefined
    const candidate = (source as Record<string, unknown>)[name]
    if (Array.isArray(candidate) && candidate.length) return candidate as string[]
    if (candidate && typeof candidate === 'object' && Array.isArray((candidate as { options?: unknown }).options)) {
      const options = (candidate as { options: unknown[] }).options
      if (options.length) return options as string[]
    }
    return undefined
  }

  for (const source of sources) {
    for (const name of [field, ...aliases]) {
      const found = readCandidate(source, name)
      if (found) return found
    }
  }
  return [...DEFAULT_OPTIONS[field]]
}

export function resolveFieldOptions(config?: ConfigResponse | null): FieldOptions {
  return {
    container_type: normaliseOptionList(findOptionArray(config, 'container_type', ['container_types']), true),
    accessory_type: normaliseOptionList(findOptionArray(config, 'accessory_type', ['accessory_types']), true),
    rack_level: normaliseOptionList(findOptionArray(config, 'rack_level', ['rack_levels', 'rack_level']), true),
    device_model: normaliseOptionList(findOptionArray(config, 'device_model', ['device_models']), false),
    data_type: normaliseOptionList(findOptionArray(config, 'data_type', ['data_types']), true),
  }
}

export function fieldLabelTitle(definition: Pick<FieldDefinition, 'name' | 'json_type' | 'default'>): string {
  const details = [`JSON 字段 ${definition.name}`]
  if (definition.json_type) details.push(`类型 ${definition.json_type}`)
  if (Object.prototype.hasOwnProperty.call(definition, 'default')) {
    details.push(`默认 ${JSON.stringify(definition.default)}`)
  }
  return details.join('，')
}

export function annotationVersionBadge(version: string | undefined): string {
  const text = String(version || '1.7').trim() || '1.7'
  return `JSON v${text}`
}
