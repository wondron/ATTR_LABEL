import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApp, createSelectedApp, settle, type MountedApp } from '../helpers/app'
import { image } from '../helpers/server'

let app: MountedApp

function annotationRequests(current: MountedApp): number {
  return current.requests.filter((request) => request.path === '/api/v1/annotation').length
}

function imageListRequests(current: MountedApp): number {
  return current.requests.filter((request) => request.path === '/api/v1/images').length
}

function emitCreated(current: MountedApp): void {
  const live = [...current.sources].reverse().find((source) => !source.closed)
  if (!live) throw new Error('missing live event source')
  live.dispatchEvent(
    new MessageEvent('image-created', {
      data: JSON.stringify({ type: 'image-created', directory_generation: 0 }),
    }),
  )
}

function openStream(current: MountedApp): void {
  const source = current.sources.at(-1)
  const open = source?.onopen as ((event: Event) => void) | null | undefined
  open?.(new Event('open'))
}

function failStream(current: MountedApp): void {
  const source = current.sources.at(-1)
  const fail = source?.onerror as ((event: Event) => void) | null | undefined
  fail?.(new Event('error'))
}

function dispatchLeave(): Event {
  const leave = new Event('beforeunload', { bubbles: false, cancelable: true })
  window.dispatchEvent(leave)
  return leave
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

test('startup and live refresh list paths without loading images until a row is clicked', async () => {
  app = await createApp()
  expect(app.visible()).toEqual(['第一张.jpg', '第二张.jpg'])
  expect(app.selected()).toBeNull()
  expect(app.get('previewImage').getAttribute('src')).toBeNull()
  expect(annotationRequests(app)).toBe(0)

  openStream(app)
  await app.tick(0)
  app.server.images.push(image('新图.jpg'))
  await app.sync()
  await app.tick(15000)
  expect(app.visible()).toEqual(['第一张.jpg', '第二张.jpg', '新图.jpg'])
  expect(app.selected()).toBeNull()
  expect(app.get('previewImage').getAttribute('src')).toBeNull()
  expect(annotationRequests(app)).toBe(0)

  await app.select('第二张.jpg')
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.get('previewImage').getAttribute('src')).toMatch(/image_id=%E7%AC%AC%E4%BA%8C%E5%BC%A0\.jpg/)
  expect(annotationRequests(app)).toBe(1)
})

test('live refresh preserves selected image, form draft, and annotation request count', async () => {
  app = await createSelectedApp()
  app.edit('保留草稿')
  await settle()
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('保留草稿')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
  const requestsBefore = annotationRequests(app)

  app.server.images.unshift(image('刚拍摄.jpg'))
  await app.sync()

  expect(app.visible()).toEqual(['刚拍摄.jpg', '第一张.jpg', '第二张.jpg'])
  expect(app.get('totalCount').textContent).toBe('3')
  expect(app.selected()).toBe('第一张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('保留草稿')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
  expect(annotationRequests(app)).toBe(requestsBefore)
  expect(dispatchLeave().defaultPrevented).toBe(true)
})

test('first newly written image waits for a click when the folder started empty', async () => {
  app = await createApp([])
  app.server.images.push(image('第一张新图.jpg'))
  await app.sync()
  expect(app.visible()).toEqual(['第一张新图.jpg'])
  expect(app.selected()).toBeNull()
  expect(app.get('totalCount').textContent).toBe('1')
})

test('continuous camera events cannot keep postponing the first list refresh', async () => {
  app = await createApp()
  const before = imageListRequests(app)
  app.server.images.push(image('连拍.jpg'))
  emitCreated(app)
  await app.tick(40)
  emitCreated(app)
  await app.tick(40)
  expect(imageListRequests(app)).toBe(before + 1)
  expect(app.visible()).toEqual(['第一张.jpg', '第二张.jpg', '连拍.jpg'])
})

test('event-stream reconnect reconciles photographs written during the subscription gap', async () => {
  app = await createSelectedApp()
  app.server.images.push(image('重连后出现.jpg'))
  openStream(app)
  await app.tick(0)
  expect(app.visible()).toContain('重连后出现.jpg')
  expect(app.selected()).toBe('第一张.jpg')
})

test('event-stream failure falls back to polling without a manual page refresh', async () => {
  app = await createApp()
  app.server.images.push(image('轮询新增.jpg'))
  failStream(app)
  await app.tick(2000)
  await app.tick(0)
  expect(app.visible()).toContain('轮询新增.jpg')
  expect(app.get('totalCount').textContent).toBe('3')
})
