import { expect } from 'vitest'
import { flush } from './flush'
import { image, jsonResponse, type ImageItem } from './server'
import { settle, type MountedApp } from './app'

export function annotatedImage(name: string, annotations: Record<string, unknown>): ImageItem {
  return { ...image(name, true), annotations }
}

export function deferred<T = Response>(): {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

export function lastRequest(app: MountedApp, predicate: (request: MountedApp['requests'][number]) => boolean) {
  return [...app.requests].reverse().find(predicate)
}

export function setAnnotationFilter(
  app: MountedApp,
  field: string,
  mode: string,
  value?: string | number | string[],
): void {
  const modeInput = app.get(`annotationFilterMode_${field}`)
  expect(modeInput, `the dialog must offer a filter for ${field}`).toBeTruthy()
  if (!(modeInput instanceof HTMLSelectElement)) throw new Error(`filter mode ${field} is not a select`)
  modeInput.value = mode
  modeInput.dispatchEvent(new Event('change', { bubbles: true }))
  if (value === undefined) return
  if (Array.isArray(value)) {
    const group = app.get(`annotationFilterChoices_${field}`)
    const choices = [...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    for (const expected of value) {
      expect(choices.some((choice) => choice.value === expected), `missing choice ${expected}`).toBe(true)
    }
    for (const choice of choices) {
      choice.checked = value.includes(choice.value)
      choice.dispatchEvent(new Event('change', { bubbles: true }))
    }
  } else {
    const input = app.get(`annotationFilterValue_${field}`)
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) {
      throw new Error(`missing value input for ${field}`)
    }
    input.value = String(value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
}

export async function applyAnnotationFilter(app: MountedApp): Promise<void> {
  app.get('annotationFilterForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  await flush()
}

export { jsonResponse }
