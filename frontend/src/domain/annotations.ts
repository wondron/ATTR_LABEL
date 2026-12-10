import type { AnnotationValues, ConfigResponse, FieldDefinition, FieldName } from '@/api/types'
import { BUILTIN_DEFAULTS, type FieldOptions } from './fields'
import { normaliseIngredients, recipeIngredientsError } from './ingredients'

export type AnnotationDraft = {
  food_name: string
  recipe_name: string
  /** 输入框中的原文；保存时把空白统一为一个半角空格，空为 null。 */
  recipe_ingredients: string
  food_count: string
  quality: string
  main_food_quality: string
  water_quality: string
  device_model: string | null
  container_type: string[]
  accessory_type: string[]
  rack_level: string[]
  food_size: string
  data_type: string
}

export type ValidationErrors = Partial<Record<FieldName, string>>

export function normaliseMulti(value: unknown, fallback?: string[] | null): string[] {
  let values: unknown[]
  if (Array.isArray(value)) values = value
  else if (value == null || value === '') values = fallback || ['无']
  else values = String(value).split(/[、,，/|]/)

  const result: string[] = []
  for (const item of values) {
    const clean = String(item).trim()
    if (clean && !result.includes(clean)) result.push(clean)
  }
  if (!result.length) return Array.from(fallback || ['无'])
  if (result.length > 1 && result.includes('无')) return result.filter((item) => item !== '无')
  return result
}

export function normaliseAnnotations(input?: Partial<Record<string, unknown>> | null): AnnotationDraft {
  const source = input || {}
  const rackValue = source.rack_level
  const count = source.food_count
  const quality = source.quality
  const mainFoodQuality = source.main_food_quality
  const waterQuality = source.water_quality
  const deviceModel = source.device_model
  const ingredients = source.recipe_ingredients
  const dataType = source.data_type == null ? '' : String(source.data_type).trim()
  let foodName = source.food_name == null ? '无' : String(source.food_name).trim()
  if (!foodName) foodName = '无'
  let foodSize: unknown = source.food_size
  if (Array.isArray(foodSize)) {
    foodSize = foodSize.length === 1 ? foodSize[0] : null
  }
  return {
    food_name: foodName,
    recipe_name: source.recipe_name == null ? '无' : String(source.recipe_name).trim() || '无',
    recipe_ingredients: ingredients == null ? '' : normaliseIngredients(String(ingredients)),
    food_count: count == null || count === '' || count === '无' ? '' : String(count).trim(),
    quality: quality == null || quality === '无' ? '' : String(quality).trim(),
    main_food_quality: mainFoodQuality == null || mainFoodQuality === '无' ? '' : String(mainFoodQuality).trim(),
    water_quality: waterQuality == null || waterQuality === '无' ? '' : String(waterQuality).trim(),
    device_model:
      deviceModel == null || deviceModel === '' || deviceModel === 'None' ? null : String(deviceModel).trim(),
    container_type: normaliseMulti(source.container_type, ['无']),
    accessory_type: normaliseMulti(source.accessory_type, ['无']),
    rack_level: normaliseMulti(rackValue, ['无']),
    food_size: foodSize == null || foodSize === '' || foodSize === '无' ? '' : String(foodSize).trim(),
    data_type: dataType || '无',
  }
}

export function createEmptyAnnotations(config?: ConfigResponse | null): AnnotationDraft {
  const definitions: FieldDefinition[] = Array.isArray(config?.fields) ? config.fields : []
  const configured: Partial<Record<string, unknown>> = {}
  for (const [field, fallback] of Object.entries(BUILTIN_DEFAULTS)) {
    const definition = definitions.find((item) => item && item.name === field)
    const value =
      definition && Object.prototype.hasOwnProperty.call(definition, 'default') ? definition.default : fallback
    configured[field] = Array.isArray(value) ? Array.from(value) : value
  }
  return normaliseAnnotations(configured)
}

export function serialiseAnnotations(draft: AnnotationDraft): AnnotationValues {
  const nullableNumber = (value: string) => (value === '' ? null : Number(value))
  return {
    food_name: String(draft.food_name),
    recipe_name: draft.recipe_name || '无',
    recipe_ingredients: normaliseIngredients(draft.recipe_ingredients) || null,
    food_count: nullableNumber(draft.food_count),
    quality: nullableNumber(draft.quality),
    main_food_quality: nullableNumber(draft.main_food_quality),
    water_quality: nullableNumber(draft.water_quality),
    device_model: draft.device_model,
    container_type: draft.container_type.map(String),
    accessory_type: draft.accessory_type.map(String),
    rack_level: draft.rack_level.map(String),
    food_size: nullableNumber(draft.food_size),
    data_type: draft.data_type || '无',
  }
}

export function validateDraft(draft: AnnotationDraft, options: FieldOptions): ValidationErrors {
  const errors: ValidationErrors = {}
  if (!String(draft.food_name).trim()) {
    errors.food_name = '请填写主要食物名称。'
  }

  const ingredientsError = recipeIngredientsError(draft.recipe_ingredients)
  if (ingredientsError) errors.recipe_ingredients = ingredientsError

  if (draft.food_count !== '') {
    const count = Number(draft.food_count)
    if (!Number.isInteger(count) || count < 0) {
      errors.food_count = '个数必须是大于或等于 0 的整数。'
    }
  }

  if (draft.quality !== '') {
    if (!Number.isFinite(Number(draft.quality))) {
      errors.quality = '总重量必须是数字。'
    }
  }

  if (draft.main_food_quality !== '') {
    if (!Number.isFinite(Number(draft.main_food_quality))) {
      errors.main_food_quality = '主食材重量必须是数字。'
    }
  }

  if (draft.water_quality !== '') {
    if (!Number.isFinite(Number(draft.water_quality))) {
      errors.water_quality = '含水质量必须是数字。'
    }
  }

  if (draft.device_model !== null && !options.device_model.includes(draft.device_model)) {
    errors.device_model = '请选择有效的设备型号。'
  }

  const groups: Array<['container_type' | 'accessory_type' | 'rack_level', string[]]> = [
    ['container_type', options.container_type],
    ['accessory_type', options.accessory_type],
    ['rack_level', options.rack_level],
  ]
  for (const [field, allowed] of groups) {
    const values = draft[field]
    if (!values.length) {
      errors[field] = '请至少选择一个值；无法判断请选择“无”。'
    } else if (values.includes('无') && values.length > 1) {
      errors[field] = '“无”不能与其他值同时选择。'
    } else {
      const unknown = values.find((value) => !allowed.includes(value))
      if (unknown) errors[field] = `“${unknown}”不在允许的枚举中。`
    }
  }

  if (draft.food_size !== '') {
    const foodSize = Number(draft.food_size)
    if (!Number.isInteger(foodSize) || foodSize <= 0) {
      errors.food_size = '尺寸必须是大于 0 的整数。'
    }
  }

  if (!options.data_type.includes(draft.data_type)) {
    errors.data_type = '请选择有效的数据类型。'
  }

  return errors
}
