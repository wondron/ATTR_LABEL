import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CARRY_STORAGE_KEY } from '@/domain/carry'
import { image, type RecordedRequest } from '../helpers/server'
import { createSelectedApp, settle, type MountedApp } from '../helpers/app'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

function putBodies(current: MountedApp): Array<Record<string, unknown> & { id: string | null }> {
  return current.requests
    .filter((request: RecordedRequest) => request.method === 'PUT')
    .map((request) => ({
      id: request.params.get('image_id'),
      ...(JSON.parse(String(request.options.body)) as { annotations: Record<string, unknown> }).annotations,
    }))
}

function dialog(current: MountedApp): HTMLDialogElement {
  return current.get('carrySettingsDialog') as HTMLDialogElement
}

function carryBoxes(current: MountedApp): HTMLInputElement[] {
  return [...current.get('carrySettingsFields').querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
}

function checkedCarry(current: MountedApp): string[] {
  return carryBoxes(current).filter((input) => input.checked).map((input) => input.value)
}

async function toggleCarry(current: MountedApp, field: string): Promise<void> {
  const box = carryBoxes(current).find((input) => input.value === field)
  if (!box) throw new Error(`missing carry option ${field}`)
  box.click()
  await settle()
}

function chooseDevice(current: MountedApp, value: string): void {
  const select = current.get('deviceModelSelect') as HTMLSelectElement
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

function clickChip(current: MountedApp, groupId: string, value: string): void {
  const input = [...current.get(groupId).querySelectorAll<HTMLInputElement>('input')].find((item) => item.value === value)
  if (!input) throw new Error(`missing ${value} in #${groupId}`)
  input.click()
}

function stored(): unknown {
  const raw = window.localStorage.getItem(CARRY_STORAGE_KEY)
  return raw == null ? null : JSON.parse(raw)
}

test('without a saved choice, R carries the names and device model and the panel says so', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg')])
  expect(app.get('carrySummary').textContent).toBe('带入：食物名称、菜谱名称和设备型号')
  expect(app.get('saveCarryButton').title).toBe(
    '保存后进入下一张，并把本张的食物名称、菜谱名称和设备型号带入下一张；下一张已有值时保留原值。快捷键 R',
  )
  expect(stored()).toBe(null)

  app.get('openCarrySettingsButton').click()
  await settle()
  expect(dialog(app).open).toBe(true)
  expect(document.body.classList.contains('dialog-open')).toBe(true)
  expect(carryBoxes(app).map((input) => input.parentElement?.textContent?.trim())).toEqual([
    '食物名称', '菜谱名称', '菜谱食材列表', '食物数量', '总重量', '主食材重量', '含水质量',
    '设备型号', '容器类型', '附件类型', '层位', '食物尺寸', '数据类型',
  ])
  expect(checkedCarry(app)).toEqual(['food_name', 'recipe_name', 'device_model'])
  expect((app.get('resetCarrySettingsButton') as HTMLButtonElement).disabled).toBe(true)
})

test('the ticked attributes are carried on R, remembered in this browser, and never sent to the server', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg'), image('第三张.jpg')])
  app.get('openCarrySettingsButton').click()
  await settle()
  await toggleCarry(app, 'device_model')
  await toggleCarry(app, 'container_type')
  await toggleCarry(app, 'data_type')
  expect(checkedCarry(app)).toEqual(['food_name', 'recipe_name', 'container_type', 'data_type'])
  expect(stored()).toEqual({ version: 1, fields: ['food_name', 'recipe_name', 'container_type', 'data_type'] })
  expect(app.get('carrySettingsSummary').textContent).toBe('将带入食物名称、菜谱名称、容器类型和数据类型。')

  // 打开设置时 R 不起作用
  app.key('r')
  await settle()
  expect(putBodies(app)).toHaveLength(0)
  app.get('doneCarrySettingsButton').click()
  await settle()
  expect(dialog(app).open).toBe(false)
  expect(document.body.classList.contains('dialog-open')).toBe(false)
  expect(app.get('carrySummary').textContent).toBe('带入：食物名称、菜谱名称、容器类型和数据类型')

  app.edit('鸡翅')
  chooseDevice(app, 'C9277A')
  clickChip(app, 'containerChoices', '陶瓷容器')
  clickChip(app, 'dataTypeChoices', '计划外')
  await settle()
  app.key('r')
  await settle()
  expect(putBodies(app).map((body) => [body.id, body.device_model, body.container_type, body.data_type])).toEqual([
    ['第一张.jpg', 'C9277A', ['陶瓷容器'], '计划外'],
  ])
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('鸡翅')
  expect((app.get('deviceModelSelect') as HTMLSelectElement).value).toBe('') // 没勾选型号
  const checkedIn = (id: string) =>
    [...app.get(id).querySelectorAll<HTMLInputElement>('input')].filter((input) => input.checked).map((input) => input.value)
  expect(checkedIn('containerChoices')).toEqual(['陶瓷容器'])
  expect(checkedIn('dataTypeChoices')).toEqual(['计划外'])
  expect(app.get('statusBannerTitle').textContent).toBe('已带入名称、容器类型和数据类型')
  expect(app.get('statusBannerText').textContent).toBe('已从上一张带入食物名称、容器类型和数据类型，核对其余属性后保存。')

  const settingRequests = app.requests.filter((request) =>
    String(request.options.body ?? '').includes('carry') || request.path.includes('carry'))
  expect(settingRequests).toEqual([])
})

test('a choice saved earlier on this computer applies from the start, and 恢复默认 forgets it', async () => {
  window.localStorage.setItem(CARRY_STORAGE_KEY, JSON.stringify({ version: 1, fields: ['quality'] }))
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg')])
  expect(app.get('carrySummary').textContent).toBe('带入：总重量')

  app.edit('鸡翅')
  const quality = app.get('qualityInput') as HTMLInputElement
  quality.value = '250'
  quality.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  app.key('r')
  await settle()
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('无')
  expect((app.get('qualityInput') as HTMLInputElement).value).toBe('250')
  expect(app.get('statusBannerTitle').textContent).toBe('已带入总重量')

  app.get('openCarrySettingsButton').click()
  await settle()
  app.get('resetCarrySettingsButton').click()
  await settle()
  expect(checkedCarry(app)).toEqual(['food_name', 'recipe_name', 'device_model'])
  expect(stored()).toBe(null)
  expect(app.get('carrySummary').textContent).toBe('带入：食物名称、菜谱名称和设备型号')
})

test('with nothing ticked, R only saves and moves on', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg')])
  app.get('openCarrySettingsButton').click()
  await settle()
  for (const field of ['food_name', 'recipe_name', 'device_model']) await toggleCarry(app, field)
  expect(app.get('carrySettingsSummary').textContent).toBe('未勾选任何属性：只保存并进入下一张，不带入。')
  dialog(app).dispatchEvent(new Event('cancel', { cancelable: true }))
  await settle()
  expect(dialog(app).open).toBe(false)
  expect(app.get('carrySummary').textContent).toBe('带入：未勾选，只保存并进入下一张')
  expect(app.get('saveCarryButton').title).toBe(
    '保存后进入下一张；这台电脑没有勾选要带入的属性，可在“带入设置”中选择。快捷键 R',
  )

  app.edit('鸡翅')
  app.key('r')
  await settle()
  expect(putBodies(app).map((body) => body.id)).toEqual(['第一张.jpg'])
  expect(app.selected()).toBe('第二张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('无')
  expect(app.get('statusBannerTitle').textContent).toBe('未标注')
})

test('a change made in another tab of the same browser is picked up', async () => {
  app = await createSelectedApp([image('第一张.jpg'), image('第二张.jpg')])
  const value = JSON.stringify({ version: 1, fields: ['data_type'] })
  window.localStorage.setItem(CARRY_STORAGE_KEY, value)
  window.dispatchEvent(new StorageEvent('storage', { key: CARRY_STORAGE_KEY, newValue: value }))
  await settle()
  expect(app.get('carrySummary').textContent).toBe('带入：数据类型')
})
