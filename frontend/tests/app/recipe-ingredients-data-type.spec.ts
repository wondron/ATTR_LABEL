import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { image, type ImageItem, type RecordedRequest } from '../helpers/server'
import { createSelectedApp, settle, type MountedApp } from '../helpers/app'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

function annotatedImage(name: string, annotations: Record<string, unknown>): ImageItem {
  return { ...image(name, true), annotations }
}

function putBodies(current: MountedApp): Array<Record<string, unknown>> {
  return current.requests
    .filter((request: RecordedRequest) => request.method === 'PUT')
    .map((request) => (JSON.parse(String(request.options.body)) as { annotations: Record<string, unknown> }).annotations)
}

function ingredientsInput(current: MountedApp): HTMLInputElement {
  return current.get('recipeIngredientsInput') as HTMLInputElement
}

function typeIngredients(current: MountedApp, value: string, commit = false): void {
  const input = ingredientsInput(current)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  if (commit) input.dispatchEvent(new Event('change', { bubbles: true }))
}

function dataTypeRadios(current: MountedApp): HTMLInputElement[] {
  return [...current.get('dataTypeChoices').querySelectorAll<HTMLInputElement>('input[type="radio"]')]
}

function checkedDataType(current: MountedApp): string[] {
  return dataTypeRadios(current).filter((input) => input.checked).map((input) => input.value)
}

const ALERT_COMMA = '菜谱食材列表只能有中文和空格，食材之间用空格分开，例如：苹果 香蕉 葡萄\n'
  + '不能有中英文标点符号、英文字母、数字或其他符号，请删除：“，”'

test('a new annotation saves an empty ingredient list as null and the data type as 无', async () => {
  app = await createSelectedApp()
  expect(ingredientsInput(app).value).toBe('')
  expect(ingredientsInput(app).placeholder).toBe('例如：苹果 香蕉 葡萄')
  expect(checkedDataType(app)).toEqual(['无'])
  app.edit('包子')
  app.get('saveButton').click()
  await settle()
  const saved = putBodies(app).at(-1)
  expect(saved).toMatchObject({ food_name: '包子', recipe_ingredients: null, data_type: '无' })
  expect(Object.keys(saved ?? {})).toEqual([
    'food_name', 'recipe_name', 'recipe_ingredients', 'food_count', 'quality', 'main_food_quality', 'water_quality',
    'device_model', 'container_type', 'accessory_type', 'rack_level', 'food_size', 'data_type',
  ])
})

test('ingredients are saved with one half-width space between them and load back with their image', async () => {
  app = await createSelectedApp([
    image('新图.jpg'),
    annotatedImage('已标注.jpg', { food_name: '番茄炒蛋', recipe_ingredients: '番茄 鸡蛋' }),
  ])
  typeIngredients(app, '  苹果　香蕉   葡萄 ', true)
  await settle()
  expect(app.alerts).toEqual([])
  expect(ingredientsInput(app).value).toBe('  苹果　香蕉   葡萄 ') // 输入时不改动原文
  app.get('saveButton').click()
  await settle()
  expect(putBodies(app).at(-1)?.recipe_ingredients).toBe('苹果 香蕉 葡萄')
  expect(ingredientsInput(app).value).toBe('苹果 香蕉 葡萄')

  typeIngredients(app, '   ')
  await settle()
  app.get('saveButton').click()
  await settle()
  expect(putBodies(app).at(-1)?.recipe_ingredients).toBe(null)

  await app.select('已标注.jpg')
  expect(ingredientsInput(app).value).toBe('番茄 鸡蛋')
  await app.select('新图.jpg')
  expect(ingredientsInput(app).value).toBe('')
})

test('punctuation in the ingredient list pops up a warning when leaving the box and blocks saving', async () => {
  app = await createSelectedApp()
  app.edit('苹果')
  typeIngredients(app, '苹果，香蕉', true)
  await settle()
  expect(app.alerts).toEqual([ALERT_COMMA])
  expect(app.get('recipeIngredientsError').textContent).toBe('只能有中文和空格，不能有“，”。')
  expect(ingredientsInput(app).getAttribute('aria-invalid')).toBe('true')

  // 离开输入框后紧接着点保存：不重复弹窗，也不保存
  app.get('saveButton').click()
  await settle()
  expect(putBodies(app)).toHaveLength(0)
  expect(app.alerts).toHaveLength(1)
  expect(app.get('toastRegion').textContent).toMatch(/标注尚未保存/)
  expect(document.activeElement).toBe(ingredientsInput(app))

  // 过一会儿再保存，再次弹窗
  await app.tick(2000)
  app.key('s', ingredientsInput(app), { ctrlKey: true })
  await settle()
  expect(putBodies(app)).toHaveLength(0)
  expect(app.alerts).toEqual([ALERT_COMMA, ALERT_COMMA])

  typeIngredients(app, '苹果 香蕉')
  await settle()
  expect(app.get('recipeIngredientsError').textContent).toBe('')
  app.get('saveButton').click()
  await settle()
  expect(putBodies(app).map((body) => body.recipe_ingredients)).toEqual(['苹果 香蕉'])
  expect(app.alerts).toHaveLength(2)
})

test('English letters, digits and English punctuation are rejected too', async () => {
  app = await createSelectedApp()
  for (const [value, shown] of [
    ['apple 香蕉', '“a”“p”“l”“e”'],
    ['鸡蛋2', '“2”'],
    ['苹果,香蕉;葡萄', '“,”“;”'],
    ['苹果、香蕉', '“、”'],
  ] as const) {
    typeIngredients(app, value)
    await settle()
    await app.tick(2000)
    app.get('saveButton').click()
    await settle()
    expect([value, app.get('recipeIngredientsError').textContent]).toEqual([value, `只能有中文和空格，不能有${shown}。`])
    expect([value, app.alerts.at(-1)?.split('请删除：')[1]]).toEqual([value, shown])
  }
  expect(putBodies(app)).toHaveLength(0)
})

test('the data type is a single choice from the config, saved and loaded with its image', async () => {
  app = await createSelectedApp(
    [image('新图.jpg'), annotatedImage('计划外.jpg', { food_name: '鸡翅', data_type: '补拍' })],
    {
      fields: [
        {
          name: 'data_type', label: '数据类型', type: 'select', json_type: 'string', multiple: false,
          default: '无', options: ['无', '计划外', '补拍'],
        },
      ],
    },
  )
  expect(dataTypeRadios(app).map((input) => input.parentElement?.textContent?.trim())).toEqual(['无', '计划外', '补拍'])
  expect(checkedDataType(app)).toEqual(['无'])

  dataTypeRadios(app).find((input) => input.value === '计划外')?.click()
  await settle()
  expect(checkedDataType(app)).toEqual(['计划外'])
  const leave = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(true)
  app.edit('土豆')
  app.get('saveButton').click()
  await settle()
  expect(putBodies(app).at(-1)?.data_type).toBe('计划外')

  await app.select('计划外.jpg')
  expect(checkedDataType(app)).toEqual(['补拍'])
  await app.select('新图.jpg')
  expect(checkedDataType(app)).toEqual(['计划外'])
})
