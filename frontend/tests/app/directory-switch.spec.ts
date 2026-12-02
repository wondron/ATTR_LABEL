import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApp, createSelectedApp, settle, type MountedApp } from '../helpers/app'
import { annotatedImage, applyAnnotationFilter, lastRequest, setAnnotationFilter } from '../helpers/m5'
import { image, jsonResponse, listPayload } from '../helpers/server'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

const DIRECTORY_IDS = [
  'dataDirectoryDialog',
  'dataDirectoryForm',
  'dataDirectoryPathInput',
  'dataDirectoryGoButton',
  'dataDirectoryUpButton',
  'dataDirectoryRefreshButton',
  'dataDirectoryBreadcrumbs',
  'dataDirectoryList',
  'dataDirectoryLoading',
  'dataDirectoryEmpty',
  'selectedDataDirectoryText',
  'allowedDataRootsText',
  'dataDirectoryError',
  'cancelDataDirectoryButton',
  'cancelDataDirectoryIcon',
  'confirmDataDirectoryButton',
  'confirmDataDirectoryButtonText',
  'openStatisticsButton',
  'statisticsDialog',
] as const

function requestHeader(request: MountedApp['requests'][number], name: string): string | null {
  return new Headers(request.options.headers as HeadersInit | undefined).get(name)
}

test('root label keeps the final three path components and directory browsing uses the full path（目录浏览部分）', async () => {
  for (const [root, expected] of [
    ['/mnt/archive/project/session/photos', '…/project/session/photos'],
    ['F:\\archive\\project\\session\\photos', '…\\project\\session\\photos'],
    ['D:/鸡全翅', 'D:/鸡全翅'],
    ['/data/photos', '/data/photos'],
    ['/', '/'],
  ] as const) {
    app?.restore()
    app = await createApp([], { image_root: root, data_dir: undefined })
    expect(app.get('rootPath').textContent).toBe(expected)
    expect(app.get('rootPath').title).toBe(root)
    app.server.handler = (request) => (request.path.endsWith('/data-directories')
      ? jsonResponse({ directory_generation: 0, current_path: root, directories: [] })
      : undefined)
    app.get('chooseDataDirButton').click()
    await settle()
    expect((app.get('dataDirectoryPathInput') as HTMLInputElement).value).toBe(root)
    expect(lastRequest(app, (request) => request.path.endsWith('/data-directories'))?.params.get('path')).toBe(root)
  }
})

test('switching folders clears a selected image and waits for another click before loading', async () => {
  app = await createSelectedApp()
  const newRoot = '/mnt/archive/project/session/new-photos'
  let switched = false
  let selectedPath = ''
  app.server.handler = (request) => {
    if (request.path.endsWith('/data-directories')) {
      return jsonResponse({ directory_generation: 0, current_path: '/data', directories: [{ path: newRoot }] })
    }
    if (request.path.endsWith('/data-directory/select')) {
      selectedPath = JSON.parse(String(request.options.body)).path
      switched = true
      app.server.images = [image('新目录.jpg')]
      return jsonResponse({ directory_generation: 1, data_dir: newRoot, changed: true })
    }
    if (switched && request.path.endsWith('/config')) return jsonResponse({ directory_generation: 1, data_dir: newRoot })
    if (switched && request.path.endsWith('/images')) {
      return jsonResponse({ ...listPayload(app.server.images), directory_generation: 1 })
    }
    return undefined
  }
  const loadedAnnotations = app.requests.filter((request) => request.path.endsWith('/annotation')).length
  app.get('chooseDataDirButton').click()
  await settle()
  app.get('dataDirectoryList').querySelector('.directory-browser-item')?.dispatchEvent(new Event('click', { bubbles: true }))
  app.get('dataDirectoryForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  expect(selectedPath).toBe(newRoot)
  const open = app.sources.at(-1)?.onopen as ((event: Event) => void) | null | undefined
  open?.(new Event('open'))
  await app.tick(0)
  expect(app.visible()).toEqual(['新目录.jpg'])
  expect(app.get('rootPath').textContent).toBe('…/project/session/new-photos')
  expect(app.get('rootPath').title).toBe(newRoot)
  expect(app.selected()).toBeNull()
  expect(app.get('previewImage').getAttribute('src')).toBeNull()
  expect(app.requests.filter((request) => request.path.endsWith('/annotation')).length).toBe(loadedAnnotations)
  await app.select('新目录.jpg')
  expect(app.selected()).toBe('新目录.jpg')
  expect(lastRequest(app, (request) => request.path.endsWith('/annotation'))?.params.get('directory_generation')).toBe('1')
})

test('Windows 路径可以输入、进入和切换；不是绝对路径时不发请求', async () => {
  app = await createApp([], { image_root: 'D:/label', data_dir: 'D:/label' })
  let selectedPath = ''
  app.server.handler = (request) => {
    if (request.path.endsWith('/data-directories')) {
      return jsonResponse({
        directory_generation: 0,
        mode: 'directory',
        current_path: 'D:/label/鸡全翅',
        directories: [{ path: 'D:\\label\\鸡全翅\\第一批' }],
      })
    }
    if (request.path.endsWith('/data-directory/select')) {
      selectedPath = JSON.parse(String(request.options.body)).path
      return jsonResponse({ directory_generation: 1, data_dir: 'D:/label/鸡全翅', changed: true })
    }
    return undefined
  }
  app.get('chooseDataDirButton').click()
  await settle()
  const browsed = () => app.requests.filter((request) => request.path.endsWith('/data-directories'))
  const input = app.get('dataDirectoryPathInput') as HTMLInputElement
  const go = async (value: string) => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    app.get('dataDirectoryGoButton').click()
    await settle()
  }

  const before = browsed().length
  await go('D:label')
  expect(browsed().length).toBe(before)
  expect(app.get('dataDirectoryError').textContent).toBe('请输入服务器上的绝对路径，例如 /data/label 或 D:\\label。')

  await go('D:\\label\\鸡全翅')
  expect(browsed().at(-1)?.params.get('path')).toBe('D:\\label\\鸡全翅')
  expect(app.get('dataDirectoryError').textContent).toBe('')
  expect(app.get('dataDirectoryList').querySelector('strong')?.textContent).toBe('第一批')

  app.get('dataDirectoryForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  expect(selectedPath).toBe('D:/label/鸡全翅')
})

test('applying filters before the first click leaves matching images unloaded', async () => {
  app = await createApp([annotatedImage('a.jpg', { food_name: '包子' }), annotatedImage('b.jpg', { food_name: '鸡蛋' })])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '鸡蛋')
  await applyAnnotationFilter(app)
  await app.sync()
  expect(app.visible()).toEqual(['b.jpg'])
  expect(app.selected()).toBeNull()
  expect(app.requests.filter((request) => request.path.endsWith('/annotation')).length).toBe(0)
  await app.select('b.jpg')
  expect(app.selected()).toBe('b.jpg')
})

test('directory dialog exposes legacy ids and browse/select request contracts', async () => {
  app = await createApp()
  for (const id of DIRECTORY_IDS) {
    expect(app.get(id), `missing #${id}`).toBeTruthy()
  }
  expect(document.documentElement.innerHTML.includes('webkitdirectory')).toBe(false)
  app.get('chooseDataDirButton').click()
  await settle()
  const listRequest = lastRequest(app, (request) => request.path.endsWith('/data-directories'))
  expect(listRequest, 'GET /data-directories must run when the dialog opens').toBeTruthy()
  expect(listRequest?.params.has('directory_generation')).toBe(true)
  expect(requestHeader(listRequest!, 'X-Requested-With')).toBe('annotation-ui')
  expect(app.get('dataDirectoryBreadcrumbs').querySelector('.directory-breadcrumb')).toBeTruthy()
  const item = app.get('dataDirectoryList').querySelector('.directory-browser-item')
  expect(item, 'directory items must be rendered').toBeTruthy()
  expect(item?.tagName).toBe('BUTTON')
  expect(item?.getAttribute('data-path')).toBeTruthy()
  item?.dispatchEvent(new Event('click', { bubbles: true }))
  await settle()
  expect(item?.classList.contains('directory-browser-item--selected')).toBe(true)
  const enteredPath = item?.getAttribute('data-path') ?? ''
  item?.dispatchEvent(new Event('dblclick', { bubbles: true }))
  await settle()
  const entered = lastRequest(app, (request) => request.path.endsWith('/data-directories'))
  expect(entered?.params.get('path')).toBe(enteredPath)
  // re-open a fresh listing so confirm has a selected path
  const confirmItem = app.get('dataDirectoryList').querySelector('.directory-browser-item')
  confirmItem?.dispatchEvent(new Event('click', { bubbles: true }))
  await settle()
  app.get('dataDirectoryForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  const selectRequest = lastRequest(app, (request) => request.path.endsWith('/data-directory/select'))
  expect(selectRequest, 'POST /data-directory/select must run').toBeTruthy()
  expect(JSON.parse(String(selectRequest?.options.body))).toHaveProperty('directory_generation')
  expect(requestHeader(selectRequest!, 'X-Requested-With')).toBe('annotation-ui')
})
