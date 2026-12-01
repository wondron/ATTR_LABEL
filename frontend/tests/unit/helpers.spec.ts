import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flush, installTestDoubles } from '../helpers'

describe('test helpers', () => {
  let doubles: ReturnType<typeof installTestDoubles>

  beforeEach(() => {
    doubles = installTestDoubles()
  })

  afterEach(() => {
    doubles.restore()
  })

  it('serves the default config and image list', async () => {
    const config = await fetch('/api/v1/config').then((response) => response.json())
    const images = await fetch('/api/v1/images').then((response) => response.json())
    expect(config.data_dir).toBe('/data/当前文件夹')
    expect(images.items).toHaveLength(2)
    expect(doubles.requests.map((request) => request.path)).toEqual([
      '/api/v1/config',
      '/api/v1/images',
    ])
  })

  it('records confirm answers from the fake server', () => {
    doubles.server.confirm = false
    expect(window.confirm('丢弃未保存的标注？')).toBe(false)
    expect(doubles.confirms).toEqual(['丢弃未保存的标注？'])
  })

  it('stubs EventSource, object URLs, and download clicks', () => {
    const source = new EventSource('/api/v1/events')
    expect(doubles.sources).toHaveLength(1)
    expect(doubles.sources[0]?.url).toBe('/api/v1/events')
    source.close()
    expect(doubles.sources[0]?.closed).toBe(true)

    const href = URL.createObjectURL(new Blob(['zip']))
    expect(href).toBe('blob:test-download')
    URL.revokeObjectURL(href)

    const link = document.createElement('a')
    link.href = href
    link.setAttribute('download', 'bundle.zip')
    document.body.append(link)
    link.click()
    expect(doubles.downloads).toEqual([{ name: 'bundle.zip', href }])
  })

  it('lets tests advance fake timers and flush microtasks', async () => {
    vi.useFakeTimers()
    let done = false
    void Promise.resolve().then(() => {
      done = true
    })
    expect(done).toBe(false)
    await flush()
    expect(done).toBe(true)

    let fired = false
    window.setTimeout(() => {
      fired = true
    }, 80)
    await doubles.tick(80)
    expect(fired).toBe(true)
    vi.useRealTimers()
  })
})
