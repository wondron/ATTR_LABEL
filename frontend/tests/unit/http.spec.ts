import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  extractErrorCode,
  extractErrorMessage,
  generationFromPath,
  parseDirectoryGeneration,
  requestJson,
  resetGenerationHooks,
  setGenerationHooks,
  withGeneration,
} from '@/api/http'

afterEach(() => {
  resetGenerationHooks()
  vi.unstubAllGlobals()
})

describe('extractErrorMessage', () => {
  it('follows the legacy extraction order', () => {
    expect(extractErrorMessage('直接字符串', 'fallback')).toBe('直接字符串')
    expect(extractErrorMessage({ message: '顶层 message', error: 'error' }, 'fallback')).toBe('顶层 message')
    expect(extractErrorMessage({ error: '顶层 error' }, 'fallback')).toBe('顶层 error')
    expect(extractErrorMessage({ detail: '字符串 detail' }, 'fallback')).toBe('字符串 detail')
    expect(
      extractErrorMessage({ detail: [{ msg: '缺字段' }, { msg: '类型错误' }] }, 'fallback'),
    ).toBe('缺字段；类型错误')
    expect(extractErrorMessage({ detail: { message: '业务说明', code: 'x' } }, 'fallback')).toBe('业务说明')
    expect(extractErrorMessage({ detail: { code: 'x' } }, '请求失败（HTTP 409）')).toBe('请求失败（HTTP 409）')
  })
})

describe('extractErrorCode', () => {
  it('prefers detail.code over a top-level code', () => {
    expect(extractErrorCode({ detail: { code: 'revision_conflict' }, code: 'other' })).toBe('revision_conflict')
    expect(extractErrorCode({ code: 'top' })).toBe('top')
  })
})

describe('withGeneration and parseDirectoryGeneration', () => {
  it('appends the current generation and parses integer values', () => {
    expect(withGeneration('/images', 3)).toBe('/images?directory_generation=3')
    expect(withGeneration('/image?image_id=a.jpg', 3)).toBe(
      '/image?image_id=a.jpg&directory_generation=3',
    )
    expect(withGeneration('/images', null)).toBe('/images')
    expect(parseDirectoryGeneration({ directory_generation: 4 })).toBe(4)
    expect(parseDirectoryGeneration({})).toBeNull()
    expect(generationFromPath('/images?directory_generation=4')).toBe(4)
  })
})

describe('requestJson directory-generation 409 handling', () => {
  it('calls markStale only when the request generation still matches the current one', async () => {
    const stale = { code: 'data_directory_changed', message: '目录已切换', data_dir: '/other' }
    const markStale = vi.fn<(detail: unknown) => void>()
    let current = 7
    setGenerationHooks({
      getDirectoryGeneration: () => current,
      markStale,
    })

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        new Response(JSON.stringify({ detail: stale }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    )

    await expect(requestJson(withGeneration('/images', 7))).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'data_directory_changed',
    } satisfies Partial<ApiError>)
    expect(markStale).toHaveBeenCalledTimes(1)
    expect(markStale).toHaveBeenCalledWith(stale)

    markStale.mockClear()
    current = 8
    await expect(requestJson(withGeneration('/images', 7))).rejects.toBeInstanceOf(ApiError)
    expect(markStale).not.toHaveBeenCalled()
  })

  it('sends cache, Accept and JSON content-type headers', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      expect(init?.cache).toBe('no-store')
      const headers = new Headers(init?.headers)
      expect(headers.get('Accept')).toBe('application/json')
      expect(headers.get('Content-Type')).toBe('application/json')
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    await requestJson('/annotation', { method: 'PUT', json: { revision: '__missing__' } })
    expect(fetchMock).toHaveBeenCalled()
  })
})
