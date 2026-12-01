import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createSelectedApp, settle, type MountedApp } from '../helpers/app'
import { deferred } from '../helpers/m5'
import { image, jsonResponse, listPayload } from '../helpers/server'

let app: MountedApp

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

test('D does not delete while typing, composing, repeating, or using modifiers', async () => {
  app = await createSelectedApp()
  for (const tag of ['input', 'select', 'textarea']) {
    const field = document.createElement(tag)
    document.body.append(field)
    app.key('d', field)
  }
  for (const value of ['true', '', 'plaintext-only']) {
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', value)
    const child = document.createElement('span')
    editable.append(child)
    document.body.append(editable)
    app.key('D', child)
  }
  for (const flag of ['repeat', 'ctrlKey', 'metaKey', 'altKey', 'isComposing']) {
    app.key('d', document.body, { [flag]: true })
  }
  await settle()
  expect(app.confirms).toHaveLength(0)
  expect(app.deletes()).toHaveLength(0)
  expect(app.selected()).toBe('第一张.jpg')
})

test('button and D both confirm the filename and permanent deletion; cancel preserves draft', async () => {
  app = await createSelectedApp()
  app.edit('未保存的饺子')
  await settle()
  app.server.confirm = false
  app.get('deleteImageButton').click()
  app.key('d')
  await settle()
  expect(app.confirms).toHaveLength(2)
  for (const message of app.confirms) {
    expect(message).toMatch(/第一张\.jpg/)
    expect(message).toMatch(/将从磁盘永久删除原图及对应标注文件，无法恢复/)
  }
  expect(app.deletes()).toHaveLength(0)
  expect(app.selected()).toBe('第一张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('未保存的饺子')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
})

test('successful deletion selects next image and removing the last image shows empty state', async () => {
  app = await createSelectedApp([image('第一张.jpg', true), image('第二张.jpg')])
  app.key('D')
  await settle()
  expect(app.deletes()).toHaveLength(1)
  expect(app.deletes()[0]?.params.get('directory_generation')).toBe('0')
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.visible()).toEqual(['第二张.jpg'])
  expect(app.get('totalCount').textContent).toBe('1')
  expect(app.get('labeledCount').textContent).toBe('0')
  expect(app.get('unlabeledCount').textContent).toBe('1')
  app.get('deleteImageButton').click()
  await settle()
  expect(app.selected()).toBeNull()
  expect(app.visible()).toEqual([])
  expect(app.get('totalCount').textContent).toBe('0')
  expect(app.get('emptyView').classList.contains('hidden')).toBe(false)
  expect((app.get('previewImage') as HTMLImageElement).hidden).toBe(true)
  expect((app.get('deleteImageButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('annotationFields') as HTMLFieldSetElement).disabled).toBe(true)
})

test('deletion in flight cannot be submitted twice or switch the selected image', async () => {
  app = await createSelectedApp()
  const pending = deferred()
  app.server.handler = (request) => (request.method === 'DELETE' ? pending.promise : undefined)
  app.key('d')
  app.key('d')
  app.get('nextButton').click()
  await settle()
  expect(app.confirms).toHaveLength(1)
  expect(app.deletes()).toHaveLength(1)
  expect(app.selected()).toBe('第一张.jpg')
  app.server.images.shift()
  pending.resolve(jsonResponse({ image_exists: false, annotation_exists: false, directory_generation: 0 }))
  await settle()
  expect(app.selected()).toBe('第二张.jpg')
})

test('partial failure keeps the remaining original and updates removed annotation status', async () => {
  app = await createSelectedApp([image('第一张.jpg', true), image('第二张.jpg')])
  app.edit('保留未保存内容')
  await settle()
  app.server.handler = (request) => {
    if (request.method !== 'DELETE') return undefined
    Object.assign(app.server.images[0] ?? {}, { annotated: false, annotation_exists: false, annotation_valid: null })
    return jsonResponse({
      detail: { code: 'image_delete_failed', message: '原图被占用', image_exists: true, annotation_exists: false },
    }, 500)
  }
  app.key('d')
  await settle()
  expect(app.selected()).toBe('第一张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('保留未保存内容')
  expect(app.get('totalCount').textContent).toBe('2')
  expect(app.get('labeledCount').textContent).toBe('0')
  expect(app.get('toastRegion').textContent).toMatch(/原图被占用/)
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
})

test('partial deletion of a saved annotation marks the preserved form as an unsaved draft', async () => {
  app = await createSelectedApp([image('第一张.jpg', true)])
  app.server.handler = (request) => {
    if (request.method !== 'DELETE') return undefined
    Object.assign(app.server.images[0] ?? {}, { annotated: false, annotation_exists: false, annotation_valid: null })
    return jsonResponse({
      detail: { code: 'image_delete_failed', message: '原图被占用', image_exists: true, annotation_exists: false },
    }, 500)
  }
  app.key('d')
  await settle()
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('已保存的包子')
  expect(app.get('labeledCount').textContent).toBe('0')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
  expect(app.get('annotationState').textContent).not.toBe('已标注')
  expect(app.get('saveState').textContent).not.toMatch(/已加载同名 JSON 标注/)
  expect(dispatchLeave().defaultPrevented).toBe(true)
})

test('a failed delete response reconciles with the actual image list', async () => {
  app = await createSelectedApp()
  app.server.handler = (request) => {
    if (request.method !== 'DELETE') return undefined
    app.server.images.shift()
    return Promise.reject(new Error('connection lost after deletion'))
  }
  app.key('d')
  await settle()
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.visible()).toEqual(['第二张.jpg'])
  expect(app.get('totalCount').textContent).toBe('1')
  expect(app.get('toastRegion').textContent).toMatch(/connection lost after deletion/)
})

test('known deletion result remains reflected when list reconciliation fails', async () => {
  app = await createSelectedApp()
  app.server.handler = (request) => {
    if (request.method === 'DELETE') {
      app.server.images.shift()
      return jsonResponse({ image_exists: false, annotation_exists: false })
    }
    if (request.path.endsWith('/images')) return Promise.reject(new Error('offline'))
    return undefined
  }
  app.key('d')
  await settle()
  expect(app.visible()).toEqual(['第二张.jpg'])
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.get('totalCount').textContent).toBe('1')
  expect(app.get('toastRegion').textContent).toMatch(/offline/)
})

test('unknown disk state disables saving until reconnect confirms deletion', async () => {
  app = await createSelectedApp()
  app.edit('断线前未保存的包子')
  await settle()
  app.server.handler = (request) => {
    if (request.method === 'DELETE') {
      app.server.images.shift()
      return Promise.reject(new Error('delete response lost'))
    }
    if (request.path.endsWith('/images')) return Promise.reject(new Error('list connection lost'))
    return undefined
  }
  app.key('d')
  await settle()
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('deleteImageButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('断线前未保存的包子')
  app.server.handler = null
  await app.sync()
  expect(app.visible()).toEqual(['第二张.jpg'])
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.get('totalCount').textContent).toBe('1')
  expect((app.get('deleteImageButton') as HTMLButtonElement).disabled).toBe(false)
})

test('reconnect after uncertain partial deletion preserves draft and permits a fresh annotation save', async () => {
  app = await createSelectedApp([image('第一张.jpg', true)])
  app.edit('保留断线期间的修改')
  await settle()
  app.server.handler = (request) => {
    if (request.method === 'DELETE') {
      Object.assign(app.server.images[0] ?? {}, { annotated: false, annotation_exists: false, annotation_valid: null })
      return Promise.reject(new Error('delete response lost'))
    }
    if (request.path.endsWith('/images')) return Promise.reject(new Error('list connection lost'))
    return undefined
  }
  app.key('d')
  await settle()
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(true)
  app.server.handler = null
  await app.sync()
  expect(app.selected()).toBe('第一张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('保留断线期间的修改')
  expect(app.get('labeledCount').textContent).toBe('0')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
  app.get('saveButton').click()
  await settle()
  const saved = app.requests.find((request) => request.method === 'PUT')
  expect(saved, 'saving should be allowed after disk reconciliation').toBeTruthy()
  const body = JSON.parse(String(saved?.options.body)) as { revision: string; annotations: { food_name: string } }
  expect(body.revision).toBe('__missing__')
  expect(body.annotations.food_name).toBe('保留断线期间的修改')
})

test('late list responses cannot resurrect an image after a completed deletion', async () => {
  app = await createSelectedApp()
  const oldList = listPayload(app.server.images)
  const pending = deferred()
  let interceptNextList = true
  app.server.handler = (request) => {
    if (request.path.endsWith('/images') && interceptNextList) {
      interceptNextList = false
      return pending.promise
    }
    return undefined
  }
  await app.sync()
  app.key('d')
  await settle()
  expect(app.visible()).toEqual(['第二张.jpg'])
  pending.resolve(jsonResponse(oldList))
  await settle()
  expect(app.visible()).toEqual(['第二张.jpg'])
  expect(app.selected()).toBe('第二张.jpg')
  expect(app.get('totalCount').textContent).toBe('1')
})

test('D cannot delete through either modal dialog', async () => {
  app = await createSelectedApp()
  for (const id of ['statisticsDialog', 'dataDirectoryDialog']) {
    const dialog = app.get(id) as HTMLDialogElement
    dialog.showModal()
    app.key('d')
    dialog.close()
  }
  expect(app.confirms).toHaveLength(0)
  expect(app.deletes()).toHaveLength(0)
})

test('a directory-generation conflict preserves draft and prevents subsequent deletion', async () => {
  app = await createSelectedApp()
  app.edit('原目录未保存内容')
  await settle()
  app.server.handler = (request) => (request.method === 'DELETE'
    ? jsonResponse({
      detail: {
        code: 'data_directory_changed',
        message: '目录已在其他页面切换',
        directory_generation: 1,
        data_dir: '/data/other',
      },
    }, 409)
    : undefined)
  app.key('d')
  await settle()
  app.key('d')
  expect(app.confirms).toHaveLength(1)
  expect(app.deletes()).toHaveLength(1)
  expect(app.selected()).toBe('第一张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('原目录未保存内容')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(true)
  expect((app.get('deleteImageButton') as HTMLButtonElement).disabled).toBe(true)
})
