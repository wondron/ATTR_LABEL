import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createSelectedApp, settle, type MountedApp } from '../helpers/app'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

test('changing images cancels a pending retry for the previous preview', async () => {
  app = await createSelectedApp()
  const preview = app.get('previewImage') as HTMLImageElement
  preview.dispatchEvent(new Event('error', { bubbles: false }))
  app.get('nextButton').click()
  await settle()
  const currentSource = preview.src
  await app.tick(300)
  expect(app.selected()).toBe('第二张.jpg')
  expect(preview.src).toBe(currentSource)
})
