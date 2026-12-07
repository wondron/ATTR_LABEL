import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { image, type ImageItem, type RecordedRequest } from '../helpers/server'
import { createApp, createSelectedApp, settle, type MountedApp } from '../helpers/app'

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

function putBodies(current: MountedApp): Array<Record<string, unknown> & { id: string | null }> {
  return current.requests
    .filter((request: RecordedRequest) => request.method === 'PUT')
    .map((request) => ({
      id: request.params.get('image_id'),
      ...(JSON.parse(String(request.options.body)) as { annotations: Record<string, unknown> }).annotations,
    }))
}


function findLastPut(current: MountedApp): RecordedRequest | undefined {
  return current.requests.filter((request) => request.method === 'PUT').at(-1)
}

function typeRecipe(current: MountedApp, value: string): void {
  const input = current.get('recipeNameInput') as HTMLInputElement
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function chooseDevice(current: MountedApp, value: string): void {
  const select = current.get('deviceModelSelect') as HTMLSelectElement
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

function accessoryChoices(current: MountedApp): HTMLInputElement[] {
  return [...current.get('accessoryChoices').querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
}

function dispatchLeave(): Event {
  const leave = new Event('beforeunload', { bubbles: false, cancelable: true })
  window.dispatchEvent(leave)
  return leave
}

test('transient preview load errors retry without replacing an unsaved annotation', async () => {
  app = await createSelectedApp()
  app.edit('保持草稿')
  const preview = app.get('previewImage') as HTMLImageElement
  const originalSource = preview.src
  preview.dispatchEvent(new Event('error', { bubbles: false }))
  expect(app.get('imageError').classList.contains('hidden')).toBe(true)
  await app.tick(300)
  expect(preview.src).not.toBe(originalSource)
  expect(preview.src).toMatch(/retry=1/)
  preview.dispatchEvent(new Event('load', { bubbles: false }))
  await settle()
  expect(preview.hidden).toBe(false)
  expect(app.get('imageError').classList.contains('hidden')).toBe(true)
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('保持草稿')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
})

for (const [field, inputId, errorId, label] of [
  ['main_food_quality', 'mainFoodQualityInput', 'mainFoodQualityError', '主食材重量'],
  ['water_quality', 'waterQualityInput', 'waterQualityError', '含水质量'],
] as const) {
  test(`${field} loads legacy defaults, tracks edits, and saves decimals, zero, and cleared values`, async () => {
    app = await createSelectedApp([
      annotatedImage('legacy.jpg', { food_name: '包子', quality: 125.5 }),
      annotatedImage('saved.jpg', { food_name: '鸡蛋', quality: 200, [field]: 90.25 }),
    ])
    const input = app.get(inputId) as HTMLInputElement
    expect(input.value).toBe('')
    expect((app.get('qualityInput') as HTMLInputElement).value).toBe('125.5')
    for (const [value, expected] of [
      ['42.75', 42.75],
      ['0', 0],
      ['', null],
    ] as const) {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      const leave = dispatchLeave()
      expect(leave.defaultPrevented).toBe(true)
      app.get('saveButton').click()
      await settle()
      const lastPut = findLastPut(app)
      expect(lastPut).toBeTruthy()
      const saved = (JSON.parse(String(lastPut?.options.body)) as { annotations: Record<string, unknown> }).annotations
      expect(saved[field]).toBe(expected)
      expect(saved.quality).toBe(125.5)
    }
    await app.select('saved.jpg')
    expect(input.value).toBe('90.25')
  })

  test(`invalid ${field} prevents saving and clearing it removes the validation error`, async () => {
    app = await createSelectedApp()
    const input = app.get(inputId) as HTMLInputElement
    input.value = 'Infinity'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    app.get('saveButton').click()
    await settle()
    expect(app.requests.filter((request) => request.method === 'PUT')).toHaveLength(0)
    expect(app.get(errorId).textContent).toBe(`${label}必须是数字。`)
    expect(document.activeElement).toBe(input)
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    app.get('saveButton').click()
    await settle()
    expect(app.get(errorId).textContent).toBe('')
    expect(app.requests.filter((request) => request.method === 'PUT')).toHaveLength(1)
  })
}

test('the covered accessory option combines with visible accessories, and only “无” stays exclusive', async () => {
  app = await createSelectedApp([
    annotatedImage('two-layers.jpg', { food_name: '鸡翅', rack_level: ['1', '3'] }),
    image('next.jpg'),
  ])
  for (const [value, expected] of [
    ['烤架', ['烤架']], // 勾选具体附件会取消默认的“无”
    ['遮挡', ['烤架', '遮挡']], // 上层烤架看得清，下层附件被盖住、认不出类型
    ['烤盘', ['烤架', '烤盘', '遮挡']],
    ['无', ['无']],
    ['遮挡', ['遮挡']],
    ['烤盘', ['烤盘', '遮挡']], // 上层认不出，下层烤盘看得清
    ['烤盘', ['遮挡']],
    ['遮挡', ['无']], // 全部取消时勾回“无”
    ['遮挡', ['遮挡']],
    ['烤架', ['烤架', '遮挡']],
  ] as const) {
    const choice = accessoryChoices(app).find((input) => input.value === value)
    expect(choice, `missing choice ${value}`).toBeTruthy()
    choice?.click()
    await settle()
    expect(accessoryChoices(app).filter((input) => input.checked).map((input) => input.value)).toEqual(expected)
  }
  app.get('saveButton').click()
  await settle()
  const saved = putBodies(app).at(-1)
  expect(new Set(saved?.accessory_type as string[])).toEqual(new Set(['烤架', '遮挡']))
  expect(saved?.rack_level).toEqual(['1', '3'])
  await app.select('next.jpg')
  await app.select('two-layers.jpg')
  expect(accessoryChoices(app).filter((input) => input.checked).map((input) => input.value)).toEqual(['烤架', '遮挡'])
})

test('recipe names load legacy defaults, save trimmed edits and cleared defaults, and stay with their image', async () => {
  app = await createSelectedApp([
    annotatedImage('legacy.jpg', { food_name: '鸡蛋', food_count: 2 }),
    annotatedImage('saved.jpg', { food_name: '番茄、鸡蛋', recipe_name: '番茄炒蛋' }),
    image('new.jpg'),
  ])
  const input = app.get('recipeNameInput') as HTMLInputElement
  expect(input.value).toBe('无')
  for (const [value, expected] of [
    ['  蒸鸡蛋  ', '蒸鸡蛋'],
    ['   ', '无'],
  ] as const) {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const leave = dispatchLeave()
    expect(leave.defaultPrevented).toBe(true)
    app.get('saveButton').click()
    await settle()
    const lastPut = findLastPut(app)
    const saved = (JSON.parse(String(lastPut?.options.body)) as { annotations: Record<string, unknown> }).annotations
    expect(saved.recipe_name).toBe(expected)
    expect(saved.food_name).toBe('鸡蛋')
    expect(saved.food_count).toBe(2)
    expect(input.value).toBe(expected)
  }
  await app.select('saved.jpg')
  expect(input.value).toBe('番茄炒蛋')
  await app.select('new.jpg')
  expect(input.value).toBe('无')
})

test('R saves, moves next, and carries food and recipe names into the next image as an unsaved draft', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg'), image('第三张.jpg')])
  app.edit('鸡翅')
  typeRecipe(app, '奥尔良烤翅')
  app.key('r')
  await settle()
  expect(putBodies(app).map((body) => [body.id, body.food_name, body.recipe_name])).toEqual([
    ['第一张.jpg', '鸡翅', '奥尔良烤翅'],
  ])
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('鸡翅')
  expect((app.get('recipeNameInput') as HTMLInputElement).value).toBe('奥尔良烤翅')
  expect(app.get('statusBannerTitle').textContent).toBe('已带入名称')
  const leave = dispatchLeave()
  expect(leave.defaultPrevented).toBe(true)
  expect(app.server.images.find((item: ImageItem) => item.id === '第二张.jpg')?.annotated).toBe(false)

  app.get('saveCarryButton').click()
  await settle()
  expect(putBodies(app).map((body) => [body.id, body.food_name])).toEqual([
    ['第一张.jpg', '鸡翅'],
    ['第二张.jpg', '鸡翅'],
  ])
  expect(app.selected()).toBe('第三张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('鸡翅')
  expect((app.get('recipeNameInput') as HTMLInputElement).value).toBe('奥尔良烤翅')
})

test('R also carries the device model, but no other attribute', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg')])
  app.edit('鸡翅')
  typeRecipe(app, '奥尔良烤翅')
  chooseDevice(app, 'C9277A')
  const count = app.get('foodCountInput') as HTMLInputElement
  count.value = '6'
  count.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  app.key('r')
  await settle()
  expect(putBodies(app).map((body) => [body.id, body.device_model, body.food_count])).toEqual([
    ['第一张.jpg', 'C9277A', 6],
  ])
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('deviceModelSelect') as HTMLSelectElement).value).toBe('C9277A')
  expect((app.get('foodCountInput') as HTMLInputElement).value).toBe('')
  expect(app.get('statusBannerTitle').textContent).toBe('已带入名称和设备型号')
  expect(app.get('statusBannerText').textContent).toBe('已从上一张带入食物名称、菜谱名称和设备型号，核对其余属性后保存。')
})

test('the device model fills an empty model even when the next image already has its names', async () => {
  app = await createSelectedApp([
    image('第一张.jpg'),
    annotatedImage('第二张.jpg', { food_name: '鸡翅', recipe_name: '奥尔良烤翅' }),
  ])
  app.edit('鸡翅')
  typeRecipe(app, '奥尔良烤翅')
  chooseDevice(app, 'CQ09-i9')
  app.get('saveCarryButton').click()
  await settle()
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('deviceModelSelect') as HTMLSelectElement).value).toBe('CQ09-i9')
  expect(app.get('statusBannerTitle').textContent).toBe('已带入设备型号')
  expect(app.get('toastRegion').textContent).not.toMatch(/保留已有/)
})

test('a device model the next image already has is kept', async () => {
  app = await createSelectedApp([
    image('第一张.jpg'),
    annotatedImage('第二张.jpg', { food_name: '土豆', device_model: 'CT7A-C2U' }),
  ])
  app.edit('鸡翅')
  chooseDevice(app, 'C9277A')
  app.get('saveCarryButton').click()
  await settle()
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('土豆')
  expect((app.get('deviceModelSelect') as HTMLSelectElement).value).toBe('CT7A-C2U')
  expect(app.get('toastRegion').textContent).toMatch(/保留已有名称和设备型号/)
  expect(app.get('toastRegion').textContent).toMatch(/这张已有食物名称和设备型号，未用上一张的值覆盖。/)
  expect(putBodies(app)).toHaveLength(1)
})

test('carried names only fill default fields and never overwrite names the next image already has', async () => {
  app = await createSelectedApp([
    image('第一张.jpg'),
    annotatedImage('第二张.jpg', { food_name: '土豆', recipe_name: '无' }),
  ])
  app.edit('鸡翅')
  typeRecipe(app, '奥尔良烤翅')
  app.get('saveCarryButton').click()
  await settle()
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('土豆')
  expect((app.get('recipeNameInput') as HTMLInputElement).value).toBe('奥尔良烤翅')
  expect(app.get('toastRegion').textContent).toMatch(/保留已有名称/)
  expect(putBodies(app)).toHaveLength(1)
})

test('R on an unchanged labelled image moves on without saving and still carries its names', async () => {
  app = await createSelectedApp([
    annotatedImage('第一张.jpg', { food_name: '红薯', recipe_name: '烤红薯' }),
    image('第二张.jpg'),
  ])
  expect((app.get('saveNextButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('saveCarryButton') as HTMLButtonElement).disabled).toBe(false)
  app.key('R')
  await settle()
  expect(putBodies(app)).toHaveLength(0)
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('红薯')
  expect((app.get('recipeNameInput') as HTMLInputElement).value).toBe('烤红薯')
})

test('R does nothing while typing, repeating, or using modifiers', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg')])
  app.edit('鸡翅')
  app.key('r', app.get('foodNameInput'))
  app.key('r', app.get('recipeNameInput'))
  for (const flag of ['repeat', 'ctrlKey', 'metaKey', 'altKey', 'isComposing']) {
    app.key('r', document.body, { [flag]: true })
  }
  await settle()
  expect(putBodies(app)).toHaveLength(0)
  expect(app.selected()).toBe('第一张.jpg')
})

test('the bottom-right corner shows every shortcut: E and R on their buttons, the rest in one row', async () => {
  app = await createApp()
  const saveNext = app.get('saveNextButton')
  const saveCarry = app.get('saveCarryButton')
  expect(saveNext.innerHTML).toMatch(
    /保存并下一张<kbd class="button-key" aria-hidden="true">E<\/kbd>/,
  )
  expect(saveCarry.innerHTML).toMatch(
    /保存并带入下一张<kbd class="button-key" aria-hidden="true">R<\/kbd>/,
  )
  const legend = document.querySelector('.save-shortcut')?.innerHTML ?? ''
  for (const [key, action] of [
    ['Q', '上一张'],
    ['W', '下一张'],
    ['D', '删除'],
  ] as const) {
    expect(legend).toMatch(new RegExp(`<kbd>${key}</kbd>${action}<`))
  }
  expect(legend).toMatch(/<kbd>Ctrl<\/kbd><kbd>S<\/kbd>保存/)
})
