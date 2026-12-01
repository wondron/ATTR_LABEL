import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createSelectedApp, settle, type MountedApp } from '../helpers/app'
import { lastRequest } from '../helpers/m5'
import { jsonResponse } from '../helpers/server'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

test('download reports no annotated data and uses the current folder ZIP filename', async () => {
  app = await createSelectedApp()
  app.server.handler = (request) => (request.path.endsWith('/export')
    ? jsonResponse({ detail: { code: 'no_annotated_data', message: '暂无已标注数据可下载' } }, 404)
    : undefined)
  app.get('downloadAnnotatedButton').click()
  await settle()
  expect(app.get('toastRegion').textContent).toMatch(/暂无已标注数据可下载/)
  expect(app.downloads).toHaveLength(0)
  app.server.handler = (request) => (request.path.endsWith('/export')
    ? new Response('zip', {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('当前文件夹.zip')}`,
      },
    })
    : undefined)
  app.get('downloadAnnotatedButton').click()
  await settle()
  expect(app.downloads.map((item) => item.name)).toEqual(['当前文件夹.zip'])
  expect(lastRequest(app, (request) => request.path.endsWith('/export'))?.params.get('directory_generation')).toBe('0')
})
