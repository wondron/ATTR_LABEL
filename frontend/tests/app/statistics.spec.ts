import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApp, settle, type MountedApp } from '../helpers/app'
import { annotatedImage, applyAnnotationFilter, deferred, lastRequest, setAnnotationFilter } from '../helpers/m5'
import { image, jsonResponse } from '../helpers/server'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

test('statistics use the applied attribute, filename, and status filter intersection', async () => {
  app = await createApp([
    annotatedImage('alpha-a.jpg', { food_name: '包子', device_model: 'C9277A' }),
    annotatedImage('alpha-b.jpg', { food_name: '无', device_model: 'C9277A' }),
    annotatedImage('alpha-c.jpg', { food_name: '鸡蛋', device_model: 'CT7A-C2U' }),
    annotatedImage('beta-a.jpg', { food_name: '包子', device_model: 'C9277A' }),
    image('alpha-new.jpg'),
  ])
  const search = app.get('imageSearch') as HTMLInputElement
  search.value = 'alpha'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  const status = app.get('statusFilter') as HTMLSelectElement
  status.value = 'labeled'
  status.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'filled')
  setAnnotationFilter(app, 'device_model', 'value', 'C9277A')
  await applyAnnotationFilter(app)
  app.get('openStatisticsButton').click()
  await settle()
  const request = lastRequest(app, (item) => item.path.endsWith('/statistics'))
  expect(request?.method).toBe('POST')
  expect(request?.params.get('directory_generation')).toBe('0')
  expect(JSON.parse(String(request?.options.body)).image_ids).toEqual(['alpha-a.jpg'])
  expect(app.get('statisticsTotalDetail').textContent).toBe('筛选范围共 1 张图像')
  expect(app.get('statisticsValidCount').textContent).toBe('1')
  expect(app.get('statisticsCoverage').textContent).toBe('100%')
  app.get('closeStatisticsButton').click()
  app.get('clearAnnotationFilterButton').click()
  await settle()
  app.get('openStatisticsButton').click()
  await settle()
  expect(app.get('statisticsTotalDetail').textContent).toBe('筛选范围共 3 张图像')
  app.get('closeStatisticsButton').click()
  search.value = ''
  search.dispatchEvent(new Event('input', { bubbles: true }))
  status.value = 'all'
  status.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  app.get('openStatisticsButton').click()
  await settle()
  expect(app.get('statisticsTotalDetail').textContent).toBe('筛选范围共 5 张图像')
  expect(app.get('statisticsCoverage').textContent).toBe('80%')
})

test('an empty filter result sends an empty statistics scope and displays zero totals', async () => {
  app = await createApp([annotatedImage('a.jpg', { food_name: '包子' })])
  const search = app.get('imageSearch') as HTMLInputElement
  search.value = 'missing'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  app.get('openStatisticsButton').click()
  await settle()
  const request = lastRequest(app, (item) => item.path.endsWith('/statistics'))
  expect(JSON.parse(String(request?.options.body)).image_ids).toEqual([])
  expect(app.get('statisticsTotalDetail').textContent).toBe('筛选范围共 0 张图像')
  expect(app.get('statisticsValidCount').textContent).toBe('0')
  expect(app.get('statisticsCoverage').textContent).toBe('0%')
  expect(app.get('statisticsContent').textContent).toMatch(/当前筛选结果为空/)
})

/** 有一项属性、若干张有效标注的统计结果 */
function report(valid: number): Response {
  return jsonResponse({
    directory_generation: 0,
    summary: { total: valid, labeled: valid, valid, unlabeled: 0, invalid: 0 },
    fields: [{
      name: 'food_name', label: '食物名称', multiple: false, nullable: false, valid_annotations: valid, filled: valid, missing: 0, observed_values: 1,
      values: [{ value: '包子', label: '包子', count: valid, percentage: 100, is_missing: false }],
    }],
  })
}

/** 逐个接管统计请求，由测试决定何时返回 */
function holdStatistics(): ReturnType<typeof deferred<Response>>[] {
  const held: ReturnType<typeof deferred<Response>>[] = []
  app.server.handler = (request) => {
    if (!request.path.endsWith('/statistics')) return undefined
    held.push(deferred<Response>())
    return held.at(-1)!.promise
  }
  return held
}

const loadingShown = () => document.querySelector('.statistics-loading') !== null
const refreshButton = () => app.get('refreshStatisticsButton') as HTMLButtonElement

async function openWithReport(valid: number) {
  app = await createApp([annotatedImage('a.jpg', { food_name: '包子' })])
  const held = holdStatistics()
  app.get('openStatisticsButton').click()
  await settle()
  expect(loadingShown()).toBe(true)
  expect(refreshButton().textContent).toContain('汇总中…')
  held[0]!.resolve(report(valid))
  await settle()
  expect(loadingShown()).toBe(false)
  return held
}

test('a list refresh updates open statistics in place without clearing them', async () => {
  const held = await openWithReport(1)
  const card = document.querySelector('.statistics-field-card')
  expect(card?.textContent).toContain('1 张')

  // 没有图片事件时，定时校准也会触发；这里实时连接没有建立，每 2 秒一次，期间这份结果一直没返回
  await app.tick(15100)
  expect(held).toHaveLength(2)
  expect(loadingShown()).toBe(false)
  expect((app.get('statisticsOverview') as HTMLElement).hidden).toBe(false)
  expect((app.get('statisticsContext') as HTMLElement).hidden).toBe(false)
  expect(refreshButton().textContent).toContain('刷新')
  expect(refreshButton().disabled).toBe(false)

  held[1]!.resolve(report(2))
  await settle()
  expect(app.get('statisticsValidCount').textContent, 'a slow response is still shown').toBe('2')
  expect(card?.textContent).toContain('2 张')
  // 同一个元素只换数字，滚动位置才不会丢
  expect(document.querySelector('.statistics-field-card')).toBe(card)
})

test('new images during a background update queue another one without showing progress', async () => {
  const held = await openWithReport(1)
  app.server.images.push(image('b.jpg'))
  await app.sync()
  app.server.images.push(image('c.jpg'))
  await app.sync()
  expect(held).toHaveLength(2)

  held[1]!.resolve(report(2))
  await settle()
  expect(held).toHaveLength(3)
  expect(app.get('statisticsValidCount').textContent, 'the outdated scope is dropped').toBe('1')
  expect(refreshButton().textContent).toContain('刷新')

  held[2]!.resolve(report(3))
  await settle()
  expect(app.get('statisticsValidCount').textContent).toBe('3')
})

test('manual refresh keeps the numbers and supersedes a background update', async () => {
  const held = await openWithReport(1)
  await app.sync()
  expect(held).toHaveLength(2)

  refreshButton().click()
  await settle()
  expect(held, 'requests must not run concurrently').toHaveLength(2)
  expect(refreshButton().textContent).toContain('汇总中…')
  expect(refreshButton().disabled).toBe(true)
  expect(document.querySelector('.statistics-field-card')?.textContent).toContain('1 张')

  held[1]!.resolve(report(2))
  await settle()
  expect(held).toHaveLength(3)
  expect(app.get('statisticsValidCount').textContent, 'the superseded response is dropped').toBe('1')
  expect(refreshButton().textContent).toContain('汇总中…')

  held[2]!.resolve(report(3))
  await settle()
  expect(app.get('statisticsValidCount').textContent).toBe('3')
  expect(refreshButton().textContent).toContain('刷新')
  expect(refreshButton().disabled).toBe(false)
})

test('reopening statistics shows progress instead of numbers from the previous scope', async () => {
  const held = await openWithReport(1)
  await app.sync()
  app.get('closeStatisticsButton').click()
  app.get('openStatisticsButton').click()
  await settle()
  expect(loadingShown()).toBe(true)
  expect((app.get('statisticsOverview') as HTMLElement).hidden).toBe(true)

  held[1]!.resolve(report(2))
  await settle()
  expect(loadingShown(), 'the response for the previous scope is dropped').toBe(true)
  held[2]!.resolve(report(3))
  await settle()
  expect(app.get('statisticsValidCount').textContent).toBe('3')
})

test('an empty or failed result stays on screen until the background update returns', async () => {
  app = await createApp([image('a.jpg')])
  const held = holdStatistics()
  app.get('openStatisticsButton').click()
  await settle()
  held[0]!.resolve(report(0))
  await settle()
  expect(app.get('statisticsContent').textContent).toContain('当前筛选结果为空')
  await app.sync()
  expect(loadingShown()).toBe(false)
  expect(app.get('statisticsContent').textContent).toContain('当前筛选结果为空')

  held[1]!.resolve(jsonResponse({ detail: '磁盘读取失败' }, 500))
  await settle()
  expect(app.get('statisticsContent').textContent).toContain('统计加载失败')
  await app.sync()
  expect(app.get('statisticsContent').textContent).toContain('统计加载失败')
  held[2]!.resolve(report(1))
  await settle()
  expect(app.get('statisticsValidCount').textContent).toBe('1')
  expect(document.querySelector('.statistics-field-card')).not.toBeNull()
})

test('statistics discard an outdated response and coalesce live updates into the latest scope', async () => {
  app = await createApp([
    annotatedImage('a.jpg', { food_name: '包子' }),
    annotatedImage('b.jpg', { food_name: '无' }),
    annotatedImage('c.jpg', { food_name: '无' }),
  ])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'filled')
  await applyAnnotationFilter(app)
  const first = deferred<Response>()
  const second = deferred<Response>()
  let calls = 0
  app.server.handler = (request) => (request.path.endsWith('/statistics')
    ? (++calls === 1 ? first.promise : second.promise)
    : undefined)
  app.get('openStatisticsButton').click()
  await settle()
  app.server.images[0]!.annotations!.food_name = '无'
  app.server.images[1]!.annotations!.food_name = '包子'
  app.server.images[2]!.annotations!.food_name = '鸡蛋'
  await app.sync()
  await app.sync()
  expect(calls, 'live updates must not start concurrent statistics requests').toBe(1)
  first.resolve(jsonResponse({ directory_generation: 0, summary: { total: 1, labeled: 1, valid: 1 }, fields: [] }))
  await settle()
  expect(calls).toBe(2)
  expect((app.get('statisticsOverview') as HTMLElement).hidden, 'outdated totals must not be displayed').toBe(true)
  const request = lastRequest(app, (item) => item.path.endsWith('/statistics'))
  expect(JSON.parse(String(request?.options.body)).image_ids).toEqual(['b.jpg', 'c.jpg'])
  second.resolve(jsonResponse({ directory_generation: 0, summary: { total: 2, labeled: 2, valid: 2 }, fields: [] }))
  await settle()
  expect(app.get('statisticsTotalDetail').textContent).toBe('筛选范围共 2 张图像')
  expect(app.get('statisticsValidCount').textContent).toBe('2')
  expect(app.get('statisticsContent').getAttribute('aria-busy')).toBe('false')
})
