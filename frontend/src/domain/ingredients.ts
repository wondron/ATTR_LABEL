/**
 * 菜谱食材列表的写法：只能有中文和空格，食材之间用空格分开，例如“苹果 香蕉 葡萄”。
 * 后端 backend/core/ingredients.py 使用同一套字符范围，两边须同时修改。
 */

// 中日韩统一表意文字（基本区、扩展 A～H）和兼容表意文字；不含“〇”“々”、部首和标点。
const CHINESE_CHARACTERS = '\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\u{20000}-\\u{323AF}'
// 看起来是空格的字符（含全角空格、不换行空格），统一换成一个半角空格。只列 JavaScript 与 Python
// 都视为空白的字符，两边的判定才一致。
const SPACE_CHARACTERS = '\\t\\n\\v\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000'
const SPACES = new RegExp(`[${SPACE_CHARACTERS}]+`, 'gu')
const NOT_ALLOWED = new RegExp(`[^${CHINESE_CHARACTERS}${SPACE_CHARACTERS}]`, 'gu')
const INVISIBLE = /[\p{C}\p{Z}]/u

export const MAX_SHOWN_CHARACTERS = 5
export const INGREDIENTS_EXAMPLE = '苹果 香蕉 葡萄'

/** 空白统一为一个半角空格并去掉首尾空格；不检查字符。 */
export function normaliseIngredients(value: string): string {
  return String(value ?? '').replace(SPACES, ' ').trim()
}

/** 按出现顺序返回不允许的字符，去重。 */
export function invalidIngredientCharacters(value: string): string[] {
  const found: string[] = []
  for (const match of String(value ?? '').matchAll(NOT_ALLOWED)) {
    if (!found.includes(match[0])) found.push(match[0])
  }
  return found
}

/** 提示中的字符：看得见的加引号，看不见的（控制、格式字符）写成码位。 */
export function describeCharacter(char: string): string {
  if (INVISIBLE.test(char)) {
    const code = (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')
    return `不可见字符 U+${code}`
  }
  return `“${char}”`
}

function shownCharacters(invalid: string[]): string {
  const shown = invalid.slice(0, MAX_SHOWN_CHARACTERS).map(describeCharacter).join('')
  return invalid.length > MAX_SHOWN_CHARACTERS ? `${shown}等` : shown
}

/** 表单下方的错误说明；符合要求时为 null。空值符合要求。 */
export function recipeIngredientsError(value: string): string | null {
  const invalid = invalidIngredientCharacters(normaliseIngredients(value))
  if (!invalid.length) return null
  return `只能有中文和空格，不能有${shownCharacters(invalid)}。`
}

/** 弹窗中的说明。 */
export function recipeIngredientsAlertText(value: string): string {
  const invalid = invalidIngredientCharacters(normaliseIngredients(value))
  return [
    `菜谱食材列表只能有中文和空格，食材之间用空格分开，例如：${INGREDIENTS_EXAMPLE}`,
    `不能有中英文标点符号、英文字母、数字或其他符号，请删除：${shownCharacters(invalid)}`,
  ].join('\n')
}
