import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import App from '@/annotation/App.vue'
import { resetGenerationHooks } from '@/api/http'
import { flush } from './flush'
import { image, installTestDoubles, type ImageItem, type RecordedRequest, type TestDoubles } from './server'

function silenceImageLoading(): () => void {
  const proto = HTMLImageElement.prototype
  const previous = Object.getOwnPropertyDescriptor(proto, 'src')
  Object.defineProperty(proto, 'src', {
    configurable: true,
    enumerable: true,
    get(this: HTMLImageElement) {
      return this.getAttribute('src') ?? ''
    },
    set(this: HTMLImageElement, value: string) {
      this.setAttribute('src', value)
    },
  })
  return () => {
    if (previous) Object.defineProperty(proto, 'src', previous)
  }
}

export type MountedApp = TestDoubles & {
  wrapper: VueWrapper
  get: (id: string) => HTMLElement
  visible: () => string[]
  selected: () => string | null
  select: (id: string) => Promise<void>
  edit: (value: string) => void
  key: (key: string, target?: EventTarget, extra?: Record<string, boolean>) => KeyboardEvent
  sync: () => Promise<void>
  deletes: () => RecordedRequest[]
  document: Document
  window: Window
}

export async function settle(): Promise<void> {
  await flush()
  await nextTick()
  await flush()
}

export async function createApp(
  initial: ImageItem[] = [image('第一张.jpg'), image('第二张.jpg')],
  config: Record<string, unknown> = {},
): Promise<MountedApp> {
  const doubles = installTestDoubles(initial, config)
  const restoreImage = silenceImageLoading()
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await settle()

  const app: MountedApp = {
    ...doubles,
    wrapper,
    get(id: string) {
      const node = document.getElementById(id)
      if (!node) throw new Error(`missing #${id}`)
      return node
    },
    visible() {
      return [...document.querySelectorAll<HTMLElement>('#imageList .image-item')].map(
        (item) => item.dataset.imageId ?? '',
      )
    },
    selected() {
      return document.getElementById('previewImage')?.dataset.imageId || null
    },
    async select(id: string) {
      const item = [...document.querySelectorAll<HTMLElement>('#imageList .image-item')].find(
        (node) => node.dataset.imageId === id,
      )
      if (!item) throw new Error(`image ${id} must be listed before selection`)
      item.click()
      await settle()
    },
    edit(value: string) {
      const input = document.getElementById('foodNameInput')
      if (!(input instanceof HTMLInputElement)) throw new Error('missing #foodNameInput')
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    },
    key(key: string, target: EventTarget = document.body, extra: Record<string, boolean> = {}) {
      const init: KeyboardEventInit = {
        key,
        bubbles: true,
        cancelable: true,
        ctrlKey: Boolean(extra.ctrlKey),
        metaKey: Boolean(extra.metaKey),
        altKey: Boolean(extra.altKey),
        repeat: Boolean(extra.repeat),
      }
      const event = new KeyboardEvent('keydown', init)
      if (extra.isComposing) {
        Object.defineProperty(event, 'isComposing', { get: () => true })
      }
      target.dispatchEvent(event)
      return event
    },
    deletes() {
      return this.requests.filter((request) => request.method === 'DELETE' && request.path.endsWith('/image'))
    },
    document,
    window,
    async sync() {
      const live = [...this.sources].reverse().find((source) => !source.closed)
      if (!live) throw new Error('missing live event source')
      live.dispatchEvent(
        new MessageEvent('image-created', {
          data: JSON.stringify({ type: 'image-created', directory_generation: 0 }),
        }),
      )
      await this.tick(100)
    },
    restore() {
      wrapper.unmount()
      doubles.restore()
      restoreImage()
      resetGenerationHooks()
    },
  }

  for (let index = 0; index < 10 && !app.visible().length; index += 1) {
    await settle()
  }
  return app
}

export async function createSelectedApp(
  initial?: ImageItem[],
  config: Record<string, unknown> = {},
): Promise<MountedApp> {
  const app = await createApp(initial, config)
  if (app.visible().length) await app.select(app.visible()[0] ?? '')
  return app
}
