import type { FieldName } from '@/api/types'
import type { AnnotationDraft } from './annotations'
import { FIELD_LABELS, FIELD_NAMES } from './fields'

/** 可以带入下一张的属性：全部属性，顺序与 FIELD_NAMES 相同，提示文字也按这个顺序列出。 */
export const CARRY_FIELDS: readonly FieldName[] = FIELD_NAMES
/** 这台电脑还没有设置过时带入的属性，与以前固定带入的相同。 */
export const DEFAULT_CARRY_FIELDS: readonly FieldName[] = ['food_name', 'recipe_name', 'device_model']
/** 设置保存在浏览器的 localStorage 中：每台电脑（每个浏览器）各自一份，互不影响。 */
export const CARRY_STORAGE_KEY = 'attr-label.carry-fields'

const NAME_FIELDS: readonly FieldName[] = ['food_name', 'recipe_name']
/** 标题最多列出三类，再多只写项数。 */
const MAX_TITLE_PARTS = 3

type DraftValue = AnnotationDraft[FieldName]

/** 提示和设置中的属性名；重量去掉“（g）”，读起来更顺。 */
export function carryFieldLabel(field: FieldName): string {
  return FIELD_LABELS[field].replace(/（g）$/, '')
}

/** 去掉未知或重复的项，按 CARRY_FIELDS 的顺序排列。 */
export function orderCarryFields(fields: Iterable<unknown>): FieldName[] {
  const wanted = new Set<unknown>(fields)
  return CARRY_FIELDS.filter((field) => wanted.has(field))
}

/** 读取保存的设置；没有设置或内容损坏时用默认值。 */
export function parseCarryFields(raw: string | null | undefined): FieldName[] {
  if (raw == null) return [...DEFAULT_CARRY_FIELDS]
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const fields = (parsed as { fields?: unknown }).fields
      if (Array.isArray(fields)) return orderCarryFields(fields)
    }
  } catch {
    // 内容损坏，按没有设置处理
  }
  return [...DEFAULT_CARRY_FIELDS]
}

export function serialiseCarryFields(fields: Iterable<unknown>): string {
  return JSON.stringify({ version: 1, fields: orderCarryFields(fields) })
}

export function sameCarryFields(left: readonly FieldName[], right: readonly FieldName[]): boolean {
  const a = orderCarryFields(left)
  const b = orderCarryFields(right)
  return a.length === b.length && a.every((field, index) => field === b[index])
}

/** 列举：一项原样，两项用“和”，三项起前面用顿号。 */
export function joinLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join('、')}和${labels[labels.length - 1]}`
}

/** 例如“食物名称、菜谱名称和设备型号”。 */
export function carryListText(fields: readonly FieldName[]): string {
  return joinLabels(orderCarryFields(fields).map(carryFieldLabel))
}

/** 标题里的类别：食物名称、菜谱名称合称“名称”，其余按属性名；超过三类时写项数。 */
function carryCategory(fields: readonly FieldName[], prefix: string): string {
  const ordered = orderCarryFields(fields)
  const parts: string[] = []
  if (ordered.some((field) => NAME_FIELDS.includes(field))) parts.push('名称')
  for (const field of ordered) {
    if (!NAME_FIELDS.includes(field)) parts.push(carryFieldLabel(field))
  }
  if (parts.length > MAX_TITLE_PARTS) return `${prefix} ${ordered.length} 项属性`
  return `${prefix}${joinLabels(parts)}`
}

export function carriedTitle(fields: readonly FieldName[]): string {
  return carryCategory(fields, '已带入')
}

export function carriedText(fields: readonly FieldName[]): string {
  return `已从上一张带入${carryListText(fields)}，核对其余属性后保存。`
}

export function keptTitle(fields: readonly FieldName[]): string {
  return carryCategory(fields, '保留已有')
}

export function keptText(fields: readonly FieldName[]): string {
  return `这张已有${carryListText(fields)}，未用上一张的值覆盖。`
}

function isBlank(value: DraftValue): boolean {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0)
}

/** 多选属性不计顺序。 */
export function sameDraftValue(left: DraftValue, right: DraftValue): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false
    const a = new Set(left)
    const b = new Set(right)
    return a.size === b.size && [...a].every((value) => b.has(value))
  }
  return (left ?? null) === (right ?? null)
}

export type CarryPlan = {
  next: AnnotationDraft
  /** 下一张还是默认值、已填入的属性。 */
  filled: FieldName[]
  /** 下一张已有不同的值、保留原值的属性。 */
  kept: FieldName[]
}

/**
 * 只填入下一张还是默认值的属性；下一张已有不同的值时保留原值。
 * 上一张本身是默认值或空的属性不带入。
 */
export function planCarry(
  source: AnnotationDraft,
  target: AnnotationDraft,
  defaults: AnnotationDraft,
  fields: readonly FieldName[],
): CarryPlan {
  const next: Record<FieldName, DraftValue> = { ...target }
  const filled: FieldName[] = []
  const kept: FieldName[] = []
  for (const field of orderCarryFields(fields)) {
    const value = source[field]
    if (isBlank(value) || sameDraftValue(value, defaults[field])) continue
    if (sameDraftValue(target[field], defaults[field])) {
      next[field] = Array.isArray(value) ? [...value] : value
      filled.push(field)
    } else if (!sameDraftValue(target[field], value)) {
      kept.push(field)
    }
  }
  return { next: next as AnnotationDraft, filled, kept }
}
