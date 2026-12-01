export const API_ROOT = '/api/v1'
export const ANNOTATION_UI_HEADER = 'annotation-ui'

export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly detail: unknown

  constructor(message: string, status: number, code: string | undefined, detail: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.detail = detail
  }
}

export type GenerationHooks = {
  getDirectoryGeneration: () => number | null
  markStale: (detail: unknown) => void
}

const defaultHooks: GenerationHooks = {
  getDirectoryGeneration: () => null,
  markStale: () => {},
}

let hooks: GenerationHooks = { ...defaultHooks }

export function setGenerationHooks(next: Partial<GenerationHooks>): void {
  hooks = { ...hooks, ...next }
}

export function resetGenerationHooks(): void {
  hooks = { ...defaultHooks }
}

export function getDirectoryGeneration(): number | null {
  return hooks.getDirectoryGeneration()
}

export function parseDirectoryGeneration(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object' || !('directory_generation' in payload)) {
    return null
  }
  const raw = (payload as { directory_generation: unknown }).directory_generation
  if (raw == null) return null
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : null
}

export function withGeneration(path: string, generation = hooks.getDirectoryGeneration()): string {
  if (generation == null) return path
  const encoded = encodeURIComponent(String(generation))
  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}directory_generation=${encoded}`
}

export function generationFromPath(path: string): number | null {
  try {
    const url = new URL(path, 'http://annotation.test')
    const raw = url.searchParams.get('directory_generation')
    if (raw == null) return null
    const value = Number(raw)
    return Number.isInteger(value) && value >= 0 ? value : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

export function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload) return fallback
  if (typeof payload === 'string') return payload
  if (!isRecord(payload)) return fallback
  if (typeof payload.message === 'string') return payload.message
  if (typeof payload.error === 'string') return payload.error
  if (typeof payload.detail === 'string') return payload.detail
  if (Array.isArray(payload.detail)) {
    return payload.detail
      .map((item) => (isRecord(item) && typeof item.msg === 'string' ? item.msg : String(item)))
      .join('；')
  }
  if (isRecord(payload.detail) && typeof payload.detail.message === 'string') {
    return payload.detail.message
  }
  return fallback
}

export function extractErrorCode(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined
  if (isRecord(payload.detail) && typeof payload.detail.code === 'string') {
    return payload.detail.code
  }
  return typeof payload.code === 'string' ? payload.code : undefined
}

export function extractErrorDetail(payload: unknown): unknown {
  return isRecord(payload) && 'detail' in payload ? payload.detail : payload
}

function toApiError(status: number, payload: unknown): ApiError {
  return new ApiError(
    extractErrorMessage(payload, `请求失败（HTTP ${status}）`),
    status,
    extractErrorCode(payload),
    extractErrorDetail(payload),
  )
}

function handleDirectoryChanged(path: string, error: ApiError): void {
  if (error.code !== 'data_directory_changed') return
  const used = generationFromPath(path)
  const current = hooks.getDirectoryGeneration()
  if (used != null && used === current) {
    hooks.markStale(error.detail)
  }
}

export type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: BodyInit | null
  json?: unknown
  allowedStatuses?: number[]
}

function buildHeaders(options: ApiRequestOptions): Headers {
  const headers = new Headers()
  headers.set('Accept', 'application/json')
  const hasJson = options.json !== undefined
  const hasBody = hasJson || (options.body != null && options.body !== '')
  if (hasBody) {
    headers.set('Content-Type', 'application/json')
  }
  if (options.headers) {
    new Headers(options.headers).forEach((value, key) => {
      headers.set(key, value)
    })
  }
  return headers
}

async function readPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    try {
      return await response.json()
    } catch {
      return null
    }
  }
  const text = await response.text()
  return text || null
}

async function send(
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ response: Response; payload: unknown }> {
  const { json, allowedStatuses, body, ...rest } = options
  const response = await fetch(`${API_ROOT}${path}`, {
    cache: 'no-store',
    ...rest,
    body: json !== undefined ? JSON.stringify(json) : body,
    headers: buildHeaders(options),
  })
  const payload = await readPayload(response)
  if (!response.ok && !(allowedStatuses ?? []).includes(response.status)) {
    const error = toApiError(response.status, payload)
    handleDirectoryChanged(path, error)
    throw error
  }
  return { response, payload }
}

export async function requestJson<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { payload } = await send(path, options)
  return payload as T
}

export async function requestBlob(
  path: string,
  options: ApiRequestOptions = {},
): Promise<{ blob: Blob; response: Response }> {
  const { json, allowedStatuses, body, ...rest } = options
  const response = await fetch(`${API_ROOT}${path}`, {
    cache: 'no-store',
    ...rest,
    body: json !== undefined ? JSON.stringify(json) : body,
    headers: buildHeaders(options),
  })
  if (!response.ok && !(allowedStatuses ?? []).includes(response.status)) {
    const payload = await readPayload(response)
    const error = toApiError(response.status, payload)
    handleDirectoryChanged(path, error)
    throw error
  }
  return { blob: await response.blob(), response }
}
