export type DownloadRecord = {
  name: string
  href: string
}

export class FakeEventSource extends EventTarget {
  url: string
  closed = false
  readonly withCredentials: boolean
  readyState = 0
  onopen: ((this: EventSource, ev: Event) => unknown) | null = null
  onmessage: ((this: EventSource, ev: MessageEvent) => unknown) | null = null
  onerror: ((this: EventSource, ev: Event) => unknown) | null = null

  constructor(
    url: string | URL,
    private readonly sources: FakeEventSource[],
    eventSourceInitDict?: EventSourceInit,
  ) {
    super()
    this.url = String(url)
    this.withCredentials = Boolean(eventSourceInitDict?.withCredentials)
    this.sources.push(this)
  }

  close(): void {
    this.closed = true
    this.readyState = 2
  }
}

type StubOptions = {
  fetchImpl: typeof fetch
  confirmValue: () => boolean
  confirms: string[]
  /** window.alert 的内容；不传时只是不弹出。 */
  alerts?: string[]
  sources: FakeEventSource[]
  downloads: DownloadRecord[]
}

export function installBrowserStubs(options: StubOptions): () => void {
  const previousFetch = globalThis.fetch
  const previousEventSource = globalThis.EventSource
  const previousConfirm = window.confirm
  const previousAlert = window.alert
  const previousCreateObjectURL = URL.createObjectURL
  const previousRevokeObjectURL = URL.revokeObjectURL
  const previousAnchorClick = HTMLAnchorElement.prototype.click

  globalThis.fetch = options.fetchImpl

  const EventSourceStub = class extends FakeEventSource {
    constructor(url: string | URL, eventSourceInitDict?: EventSourceInit) {
      super(url, options.sources, eventSourceInitDict)
    }
  }
  globalThis.EventSource = EventSourceStub as unknown as typeof EventSource

  window.confirm = (message?: string) => {
    options.confirms.push(String(message ?? ''))
    return options.confirmValue()
  }

  window.alert = (message?: string) => {
    options.alerts?.push(String(message ?? ''))
  }

  URL.createObjectURL = () => 'blob:test-download'
  URL.revokeObjectURL = () => {}

  HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
    if (this.hasAttribute('download')) {
      options.downloads.push({
        name: this.getAttribute('download') ?? '',
        href: this.getAttribute('href') ?? this.href,
      })
    }
    return previousAnchorClick.call(this)
  }

  return () => {
    globalThis.fetch = previousFetch
    globalThis.EventSource = previousEventSource
    window.confirm = previousConfirm
    window.alert = previousAlert
    window.localStorage.clear()
    URL.createObjectURL = previousCreateObjectURL
    URL.revokeObjectURL = previousRevokeObjectURL
    HTMLAnchorElement.prototype.click = previousAnchorClick
  }
}
