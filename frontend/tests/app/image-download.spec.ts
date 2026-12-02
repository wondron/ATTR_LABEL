import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApp, createSelectedApp, settle, type MountedApp } from '../helpers/app'
import { deferred, lastRequest } from '../helpers/m5'
import { image, jsonResponse, listPayload } from '../helpers/server'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

function requestHeader(request: MountedApp['requests'][number], name: string): string | null {
  return new Headers(request.options.headers as HeadersInit | undefined).get(name)
}

function checkboxes(): HTMLInputElement[] {
  return [...document.querySelectorAll<HTMLInputElement>('#imageList input[type="checkbox"]')]
}

function checkboxFor(id: string): HTMLInputElement {
  const box = checkboxes().find((input) => input.getAttribute('aria-label') === `选择 ${id}`)
  if (!box) throw new Error(`missing checkbox for ${id}`)
  return box
}

function clickCheckbox(id: string, shift = false): void {
  const box = checkboxFor(id)
  const before = box.checked
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: shift })
  box.dispatchEvent(event)
  // 模拟浏览器：click 被取消时，派发结束（Vue 已更新之后）把勾选状态恢复为点击前的值；happy-dom 不做这一步。
  queueMicrotask(() => {
    if (event.defaultPrevented) box.checked = before
  })
}

async function enableMultiSelect(mounted: MountedApp): Promise<void> {
  mounted.get('multiSelectToggle').click()
  await settle()
}

test('current image download uses image_id, download=true, directory_generation, and a Content-Disposition or basename filename', async () => {
  app = await createSelectedApp([image('子目录/同名.jpg'), image('第二张.jpg')])
  app.server.handler = (request) => (request.method === 'GET' && request.path.endsWith('/image') && request.params.get('download') === 'true'
    ? new Response('bytes', {
      status: 200,
      headers: {
        'content-type': 'image/jpeg',
        'content-disposition': "attachment; filename*=UTF-8''%E5%90%8C%E5%90%8D.jpg",
      },
    })
    : undefined)
  app.get('downloadImageButton').click()
  await settle()
  const request = lastRequest(app, (item) => item.path.endsWith('/image') && item.params.get('download') === 'true')
  expect(request?.method).toBe('GET')
  expect(request?.params.get('image_id')).toBe('子目录/同名.jpg')
  expect(request?.params.get('download')).toBe('true')
  expect(request?.params.get('directory_generation')).toBe('0')
  expect(app.downloads.map((item) => item.name)).toEqual(['同名.jpg'])

  app.server.handler = (request) => (request.method === 'GET' && request.path.endsWith('/image') && request.params.get('download') === 'true'
    ? new Response('bytes', { status: 200, headers: { 'content-type': 'image/jpeg' } })
    : undefined)
  app.get('downloadImageButton').click()
  await settle()
  expect(app.downloads.map((item) => item.name).at(-1)).toBe('同名.jpg')
})

test('download current image is disabled without a current image, while deleting, switching folders, or when the directory is stale', async () => {
  app = await createApp()
  expect((app.get('downloadImageButton') as HTMLButtonElement).disabled).toBe(true)

  app.restore()
  app = await createSelectedApp()
  expect((app.get('downloadImageButton') as HTMLButtonElement).disabled).toBe(false)
  const pendingDelete = deferred<Response>()
  app.server.handler = (request) => (request.method === 'DELETE' ? pendingDelete.promise : undefined)
  app.key('d')
  await settle()
  expect((app.get('downloadImageButton') as HTMLButtonElement).disabled).toBe(true)
  app.server.images.shift()
  pendingDelete.resolve(jsonResponse({ image_exists: false, annotation_exists: false, directory_generation: 0 }))
  await settle()

  const pendingSwitch = deferred<Response>()
  app.server.handler = (request) => {
    if (request.path.endsWith('/data-directories')) {
      return jsonResponse({ directory_generation: 0, current_path: '/data', directories: [{ path: '/data/other' }] })
    }
    if (request.path.endsWith('/data-directory/select')) return pendingSwitch.promise
    return undefined
  }
  app.get('chooseDataDirButton').click()
  await settle()
  app.get('dataDirectoryList').querySelector('.directory-browser-item')?.dispatchEvent(new Event('click', { bubbles: true }))
  app.get('dataDirectoryForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  expect((app.get('downloadImageButton') as HTMLButtonElement).disabled).toBe(true)
  pendingSwitch.resolve(jsonResponse({ directory_generation: 1, data_dir: '/data/other', changed: true }))
  await settle()

  app.restore()
  app = await createSelectedApp()
  app.server.handler = (request) => (request.method === 'GET' && request.path.endsWith('/image') && request.params.get('download') === 'true'
    ? jsonResponse({
      detail: { code: 'data_directory_changed', message: '目录已在其他页面切换', directory_generation: 1, data_dir: '/data/other' },
    }, 409)
    : undefined)
  app.get('downloadImageButton').click()
  await settle()
  expect((app.get('downloadImageButton') as HTMLButtonElement).disabled).toBe(true)
})

test('a 425 current image download shows the server message and does not save a file', async () => {
  app = await createSelectedApp()
  app.server.handler = (request) => (request.method === 'GET' && request.path.endsWith('/image') && request.params.get('download') === 'true'
    ? jsonResponse({ detail: { code: 'image_not_ready', message: '图像仍在写入，请稍后再试' } }, 425)
    : undefined)
  app.get('downloadImageButton').click()
  await settle()
  expect(app.get('toastRegion').textContent).toMatch(/图像仍在写入，请稍后再试/)
  expect(app.downloads).toHaveLength(0)
})

test('a current image download is discarded when the directory generation changes before the response arrives', async () => {
  app = await createSelectedApp()
  const pending = deferred<Response>()
  app.server.handler = (request) => {
    if (request.method === 'GET' && request.path.endsWith('/image') && request.params.get('download') === 'true') {
      return pending.promise
    }
    if (request.path.endsWith('/images')) {
      return jsonResponse({
        detail: { code: 'data_directory_changed', message: '目录已在其他页面切换', directory_generation: 1, data_dir: '/data/other' },
      }, 409)
    }
    return undefined
  }
  app.get('downloadImageButton').click()
  await settle()
  await app.sync()
  pending.resolve(new Response('bytes', {
    status: 200,
    headers: { 'content-type': 'image/jpeg', 'content-disposition': 'attachment; filename="第一张.jpg"' },
  }))
  await settle()
  expect(app.downloads).toHaveLength(0)
})

test('multi-select checkboxes do not change the current image or request annotations, while clicking a row still opens it', async () => {
  app = await createSelectedApp()
  const before = app.requests.filter((request) => request.path.endsWith('/annotation')).length
  await enableMultiSelect(app)
  expect(checkboxes()).toHaveLength(2)
  clickCheckbox('第二张.jpg')
  await settle()
  expect(app.selected()).toBe('第一张.jpg')
  expect(app.requests.filter((request) => request.path.endsWith('/annotation'))).toHaveLength(before)
  expect(checkboxFor('第二张.jpg').checked).toBe(true)
  await app.select('第二张.jpg')
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.requests.filter((request) => request.path.endsWith('/annotation')).length).toBeGreaterThan(before)
})

test('Shift-click selects a contiguous range, and a missing anchor only toggles the clicked row', async () => {
  app = await createApp([image('a.jpg'), image('b.jpg'), image('c.jpg'), image('d.jpg')])
  await enableMultiSelect(app)
  clickCheckbox('a.jpg')
  await settle()
  clickCheckbox('c.jpg', true)
  await settle()
  expect(checkboxes().map((box) => box.checked)).toEqual([true, true, true, false])

  await app.select('c.jpg')
  app.get('deleteImageButton').click()
  await settle()
  expect(app.visible()).toEqual(['a.jpg', 'b.jpg', 'd.jpg'])
  expect(checkboxFor('a.jpg').checked).toBe(true)
  expect(checkboxFor('b.jpg').checked).toBe(true)
  clickCheckbox('d.jpg', true)
  await settle()
  expect(checkboxFor('a.jpg').checked).toBe(true)
  expect(checkboxFor('b.jpg').checked).toBe(true)
  expect(checkboxFor('d.jpg').checked).toBe(true)
})

test('select all applies only to the filtered list, stale matches are pruned, deletion reduces the count, and switching folders exits multi-select', async () => {
  app = await createSelectedApp([image('alpha-1.jpg'), image('alpha-2.jpg'), image('beta-1.jpg')])
  await enableMultiSelect(app)
  const search = app.get('imageSearch') as HTMLInputElement
  search.value = 'alpha'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  app.get('selectAllButton').click()
  await settle()
  expect(app.get('selectionSummary').textContent).toMatch(/已选 2 张/)
  expect(checkboxes().every((box) => box.checked)).toBe(true)

  search.value = 'alpha-1'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  expect(app.get('selectionSummary').textContent).toMatch(/已选 1 张/)

  app.server.handler = (request) => {
    if (request.method === 'DELETE') {
      app.server.images = app.server.images.filter((item) => item.id !== 'alpha-1.jpg')
      return jsonResponse({ image_exists: false, annotation_exists: false, directory_generation: 0 })
    }
    return undefined
  }
  app.get('deleteImageButton').click()
  await settle()
  expect(app.get('selectionSummary').textContent).toBe('未选择图像')

  search.value = ''
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  app.get('selectAllButton').click()
  await settle()
  let switched = false
  app.server.handler = (request) => {
    if (request.path.endsWith('/data-directories')) {
      return jsonResponse({ directory_generation: 0, current_path: '/data', directories: [{ path: '/data/new' }] })
    }
    if (request.path.endsWith('/data-directory/select')) {
      switched = true
      app.server.images = [image('新目录.jpg')]
      return jsonResponse({ directory_generation: 1, data_dir: '/data/new', changed: true })
    }
    if (switched && request.path.endsWith('/config')) return jsonResponse({ directory_generation: 1, data_dir: '/data/new' })
    if (switched && request.path.endsWith('/images')) return jsonResponse({ ...listPayload(app.server.images), directory_generation: 1 })
    return undefined
  }
  app.get('chooseDataDirButton').click()
  await settle()
  app.get('dataDirectoryList').querySelector('.directory-browser-item')?.dispatchEvent(new Event('click', { bubbles: true }))
  app.get('dataDirectoryForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  expect(app.get('multiSelectToggle').textContent).toMatch(/多选/)
  expect((app.get('multiSelectToggle') as HTMLButtonElement).getAttribute('aria-pressed')).toBe('false')
  expect(app.get('selectionBar').hidden).toBe(true)
  expect(checkboxes()).toHaveLength(0)
})

test('a single selected image uses the single-image endpoint, and two or more send POST in list order with X-Requested-With', async () => {
  app = await createApp([image('c.jpg'), image('a.jpg'), image('b.jpg')])
  await enableMultiSelect(app)
  clickCheckbox('b.jpg')
  await settle()
  app.get('downloadSelectedButton').click()
  await settle()
  const single = lastRequest(app, (item) => item.path.endsWith('/image') && item.params.get('download') === 'true')
  expect(single?.method).toBe('GET')
  expect(single?.params.get('image_id')).toBe('b.jpg')
  expect(app.requests.some((item) => item.path.endsWith('/images/download'))).toBe(false)

  clickCheckbox('c.jpg')
  await settle()
  app.get('downloadSelectedButton').click()
  await settle()
  const batch = lastRequest(app, (item) => item.path.endsWith('/images/download'))
  expect(batch?.method).toBe('POST')
  expect(JSON.parse(String(batch?.options.body)).image_ids).toEqual(['c.jpg', 'b.jpg'])
  expect(requestHeader(batch!, 'X-Requested-With')).toBe('annotation-ui')
  expect(batch?.params.get('directory_generation')).toBe('0')
})

test('exceeding download limits shows 所选图像过多 and does not send a request', async () => {
  app = await createApp(
    [image('a.jpg'), image('b.jpg')],
    { download_limits: { max_images: 1, max_bytes: 2 * 1024 ** 3 } },
  )
  await enableMultiSelect(app)
  app.get('selectAllButton').click()
  await settle()
  const before = app.requests.length
  app.get('downloadSelectedButton').click()
  await settle()
  expect(app.get('toastRegion').textContent).toMatch(/所选图像过多/)
  expect(app.get('toastRegion').textContent).toMatch(/一次最多下载 1 张/)
  expect(app.requests.slice(before).some((item) => item.path.endsWith('/image') || item.path.endsWith('/images/download'))).toBe(false)
  expect(app.downloads).toHaveLength(0)
})

test('X-Download-Skipped greater than zero warns, and a clean archive succeeds with the packed count', async () => {
  app = await createApp([image('a.jpg'), image('b.jpg')])
  await enableMultiSelect(app)
  app.get('selectAllButton').click()
  await settle()
  app.server.handler = (request) => (request.path.endsWith('/images/download')
    ? new Response('zip', {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': "attachment; filename*=UTF-8''pack.zip",
        'X-Download-Count': '1',
        'X-Download-Skipped': '1',
      },
    })
    : undefined)
  app.get('downloadSelectedButton').click()
  await settle()
  expect(app.get('toastRegion').textContent).toMatch(/部分图像未包含/)
  expect(app.get('toastRegion').textContent).toMatch(/已打包 1 张；1 张已删除或仍在写入/)
  expect(app.downloads.map((item) => item.name)).toEqual(['pack.zip'])

  app.server.handler = (request) => (request.path.endsWith('/images/download')
    ? new Response('zip', {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': "attachment; filename*=UTF-8''clean.zip",
        'X-Download-Count': '2',
        'X-Download-Skipped': '0',
      },
    })
    : undefined)
  app.get('downloadSelectedButton').click()
  await settle()
  expect(app.get('toastRegion').textContent).toMatch(/下载已准备好/)
  expect(app.get('toastRegion').textContent).toMatch(/clean\.zip（共 2 张）/)
})

test('an in-flight download disables delete, folder switch, export and both download buttons, and a second click does not start another request', async () => {
  app = await createSelectedApp([image('a.jpg'), image('b.jpg')])
  await enableMultiSelect(app)
  clickCheckbox('a.jpg')
  clickCheckbox('b.jpg')
  await settle()
  const pending = deferred<Response>()
  app.server.handler = (request) => (request.path.endsWith('/images/download') ? pending.promise : undefined)
  app.get('downloadSelectedButton').click()
  app.get('downloadSelectedButton').click()
  app.get('downloadImageButton').click()
  await settle()
  expect(app.requests.filter((item) => item.path.endsWith('/images/download'))).toHaveLength(1)
  expect(app.requests.filter((item) => item.path.endsWith('/image') && item.params.get('download') === 'true')).toHaveLength(0)
  expect((app.get('deleteImageButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('chooseDataDirButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('downloadAnnotatedButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('downloadImageButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('downloadSelectedButton') as HTMLButtonElement).disabled).toBe(true)
  expect(app.get('downloadSelectedButton').textContent).toMatch(/正在打包/)
  pending.resolve(new Response('zip', {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="pack.zip"',
      'X-Download-Count': '2',
      'X-Download-Skipped': '0',
    },
  }))
  await settle()
  expect((app.get('downloadSelectedButton') as HTMLButtonElement).disabled).toBe(false)
})

test('leaving multi-select clears the selection, and the summary reports counts and formatBytes units', async () => {
  const kb = 1536
  const mb = Math.round(12.4 * 1024 * 1024)
  const gb = 2 * 1024 ** 3
  app = await createApp([
    { ...image('bytes.jpg'), size: 512 },
    { ...image('kilobytes.jpg'), size: kb },
    { ...image('megabytes.jpg'), size: mb },
    { ...image('gigabytes.jpg'), size: gb },
  ])
  await enableMultiSelect(app)
  expect(app.get('selectionSummary').textContent).toBe('未选择图像')
  clickCheckbox('bytes.jpg')
  await settle()
  expect(app.get('selectionSummary').textContent).toBe('已选 1 张 · 512 B')
  clickCheckbox('kilobytes.jpg')
  await settle()
  expect(app.get('selectionSummary').textContent).toBe('已选 2 张 · 2 KB')
  app.get('clearSelectionButton').click()
  await settle()
  clickCheckbox('megabytes.jpg')
  await settle()
  expect(app.get('selectionSummary').textContent).toBe('已选 1 张 · 12.4 MB')
  app.get('clearSelectionButton').click()
  await settle()
  clickCheckbox('gigabytes.jpg')
  await settle()
  expect(app.get('selectionSummary').textContent).toBe('已选 1 张 · 2 GB')
  app.get('multiSelectToggle').click()
  await settle()
  expect(app.get('selectionBar').hidden).toBe(true)
  expect(checkboxes()).toHaveLength(0)
  await enableMultiSelect(app)
  expect(app.get('selectionSummary').textContent).toBe('未选择图像')
  expect(checkboxes().every((box) => !box.checked)).toBe(true)
})
