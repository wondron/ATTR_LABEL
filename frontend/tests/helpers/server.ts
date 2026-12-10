import { vi } from 'vitest'
import { flush } from './flush'
import { FakeEventSource, installBrowserStubs, type DownloadRecord } from './stubs'

export type ImageItem = {
  id: string
  image_id: string
  name: string
  annotated: boolean
  annotation_exists: boolean
  annotation_valid: boolean | null
  size: number
  modified_at: string
  annotations?: Record<string, unknown>
}

export type RecordedRequest = {
  path: string
  params: URLSearchParams
  method: string
  options: RequestInit
}

export type FakeServer = {
  images: ImageItem[]
  confirm: boolean
  handler: ((request: RecordedRequest) => Response | Promise<Response> | undefined) | null
}

export type ConfigOverrides = Record<string, unknown>

export function image(name: string, annotated = false): ImageItem {
  return {
    id: name,
    image_id: name,
    name,
    annotated,
    annotation_exists: annotated,
    annotation_valid: annotated ? true : null,
    size: 128,
    modified_at: '2026-09-05T08:00:00',
  }
}

export function listPayload(items: ImageItem[]) {
  const labeled = items.filter((item) => item.annotated).length
  return {
    items: items.map((item) => ({ ...item })),
    directory_generation: 0,
    summary: {
      total: items.length,
      labeled,
      unlabeled: items.length - labeled,
      invalid: 0,
    },
  }
}

export function jsonResponse(
  payload: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

export function createFakeServer(
  initial: ImageItem[] = [image('第一张.jpg'), image('第二张.jpg')],
): FakeServer {
  return {
    images: initial.map((item) => ({ ...item })),
    confirm: true,
    handler: null,
  }
}

async function defaultHandle(
  server: FakeServer,
  request: RecordedRequest,
  config: ConfigOverrides,
): Promise<Response> {
  if (request.path.endsWith('/config')) {
    return jsonResponse({ directory_generation: 0, data_dir: '/data/当前文件夹', ...config })
  }
  if (request.path.endsWith('/health')) {
    return jsonResponse({ directory_generation: 0 })
  }
  if (request.path.endsWith('/images')) {
    return jsonResponse(listPayload(server.images))
  }
  if (request.path.endsWith('/annotation')) {
    const item = server.images.find((entry) => entry.id === request.params.get('image_id'))
    if (request.method === 'PUT') {
      const body = JSON.parse(String(request.options.body)) as {
        annotations?: Record<string, unknown>
      }
      const annotations = body.annotations ?? {}
      if (item) {
        Object.assign(item, {
          annotated: true,
          annotation_exists: true,
          annotation_valid: true,
          annotations,
        })
      }
      return jsonResponse({ exists: true, revision: 'revision-2', document: { annotations } })
    }
    return jsonResponse({
      exists: Boolean(item?.annotated),
      revision: item?.annotated ? 'revision-1' : '__missing__',
      document: { annotations: item?.annotations ?? { food_name: '已保存的包子' } },
    })
  }
  if (request.path.endsWith('/image') && request.method === 'GET' && request.params.get('download') === 'true') {
    const imageId = request.params.get('image_id') || 'image.jpg'
    const name = imageId.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) || imageId
    return new Response('image-bytes', {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${name}"`,
      },
    })
  }
  if (request.path.endsWith('/images/download') && request.method === 'POST') {
    const body = JSON.parse(String(request.options.body || '{}')) as { image_ids?: string[] }
    const count = Array.isArray(body.image_ids) ? body.image_ids.length : 0
    return new Response('zip', {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': "attachment; filename*=UTF-8''photos.zip",
        'X-Download-Count': String(count),
        'X-Download-Skipped': '0',
      },
    })
  }
  if (request.path.endsWith('/image') && request.method === 'DELETE') {
    server.images = server.images.filter((entry) => entry.id !== request.params.get('image_id'))
    return jsonResponse({
      image_exists: false,
      annotation_exists: false,
      directory_generation: 0,
    })
  }
  if (request.path.endsWith('/data-directories')) {
    const current = String(config.data_dir || config.image_root || '/data/当前文件夹')
    const normalised = current.replaceAll('\\', '/')
    const parent = normalised === '/' ? null : normalised.split('/').slice(0, -1).join('/') || '/'
    const name = normalised.split('/').filter(Boolean).at(-1) || current
    return jsonResponse({
      directory_generation: 0,
      mode: 'directory',
      current_path: current,
      parent_path: parent,
      breadcrumbs: [{ name, path: current }],
      directories: [{ name: 'sub', path: `${normalised.replace(/\/$/, '')}/sub` }],
      allowed_data_roots: config.allowed_data_roots ?? [],
    })
  }
    if (request.path.endsWith('/data-directory/select')) {
    const body = JSON.parse(String(request.options.body || '{}')) as { path?: string; directory_generation?: number }
    return jsonResponse({
      status: 'selected',
      changed: false,
      data_dir: body.path || config.data_dir || '/data/当前文件夹',
      directory_generation: body.directory_generation ?? 0,
    })
  }
  if (request.path.endsWith('/export')) {
    return new Response('zip', {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': "attachment; filename*=UTF-8''data.zip",
      },
    })
  }
  if (request.path.endsWith('/statistics')) {
    const ids =
      request.method === 'POST'
        ? new Set(
            (JSON.parse(String(request.options.body)) as { image_ids?: string[] }).image_ids ?? [],
          )
        : null
    const items = ids ? server.images.filter((entry) => ids.has(entry.id)) : server.images
    const summary = listPayload(items).summary
    summary.invalid = items.filter((entry) => entry.annotation_valid === false).length
    return jsonResponse({
      directory_generation: 0,
      summary: { ...summary, valid: summary.labeled - summary.invalid },
      fields: [],
    })
  }
  throw new Error(`Unexpected request: ${request.method} ${request.path}`)
}

export type TestDoubles = {
  server: FakeServer
  requests: RecordedRequest[]
  confirms: string[]
  alerts: string[]
  sources: FakeEventSource[]
  downloads: DownloadRecord[]
  restore: () => void
  tick: (milliseconds: number) => Promise<void>
}

export function installTestDoubles(
  initial?: ImageItem[],
  config: ConfigOverrides = {},
): TestDoubles {
  const server = createFakeServer(initial)
  const requests: RecordedRequest[] = []
  const confirms: string[] = []
  const alerts: string[] = []
  const sources: FakeEventSource[] = []
  const downloads: DownloadRecord[] = []

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(url, 'http://annotation.test')
    const method = (
      init?.method ??
      (typeof input === 'object' && !(input instanceof URL) ? input.method : 'GET') ??
      'GET'
    ).toUpperCase()
    const request: RecordedRequest = {
      path: parsed.pathname,
      params: parsed.searchParams,
      method,
      options: init ?? {},
    }
    requests.push(request)
    if (server.handler) {
      const handled = await server.handler(request)
      if (handled !== undefined) {
        return handled
      }
    }
    return defaultHandle(server, request, config)
  }) as typeof fetch

  const restoreStubs = installBrowserStubs({
    fetchImpl,
    confirmValue: () => server.confirm,
    confirms,
    alerts,
    sources,
    downloads,
  })

  return {
    server,
    requests,
    confirms,
    alerts,
    sources,
    downloads,
    restore: restoreStubs,
    tick: async (milliseconds: number) => {
      // Vitest fake timers skip deadlines at exactly now+ms. Advance one extra
      // millisecond so they fire the same way as the legacy helper (due <= now).
      await vi.advanceTimersByTimeAsync(milliseconds + 1)
      await flush()
    },
  }
}
