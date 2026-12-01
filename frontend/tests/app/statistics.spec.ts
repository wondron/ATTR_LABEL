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
    annotatedImage('alpha-c.jpg', { food_name: '鸡蛋', device_model: 'DB677' }),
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
