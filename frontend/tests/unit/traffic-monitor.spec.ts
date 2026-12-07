// @vitest-environment node
import { once } from 'node:events'
import { createServer as createHttpServer, get, type ServerResponse, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { isLoopback, TRAFFIC_PATH, trafficMonitor } from '../../scripts/traffic-monitor'

const projectDir = path.resolve(import.meta.dirname, '../../..')
const PAYLOAD = Buffer.alloc(256 * 1024, 'x')

type Report = {
  pid: number
  started: number
  frontend: Record<'requests' | 'active' | 'received' | 'sent' | 'connections' | 'clients', number>
  backend: Record<'requests' | 'active' | 'received' | 'sent', number>
}

/** 每次新建连接、用完关闭，与资源监控的访问方式相同。 */
function fetchOnce(port: number, url: string): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path: url, agent: false }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }))
      response.on('error', reject)
    }).on('error', reject)
  })
}

describe('前后端流量统计', () => {
  let backend: Server
  let vite: ViteDevServer
  let port: number
  let held: ServerResponse | undefined

  beforeAll(async () => {
    backend = createHttpServer((request, response) => {
      if (request.url === '/api/slow') {
        // 像实时更新的 SSE 一样一直不结束，直到测试放行
        response.writeHead(200, { 'Content-Type': 'text/plain' })
        response.write('start')
        held = response
        return
      }
      response.end(PAYLOAD)
    })
    backend.listen(0, '127.0.0.1')
    await once(backend, 'listening')
    vite = await createServer({
      configFile: false,
      root: path.join(projectDir, 'frontend'),
      logLevel: 'silent',
      plugins: [trafficMonitor()],
      optimizeDeps: { noDiscovery: true },
      server: {
        host: '127.0.0.1',
        port: 0,
        hmr: false,
        watch: null,
        proxy: { '/api': { target: `http://127.0.0.1:${(backend.address() as AddressInfo).port}` } },
      },
    })
    await vite.listen()
    port = (vite.httpServer!.address() as AddressInfo).port
  })

  afterAll(async () => {
    held?.end()
    await vite.close()
    backend.close()
  })

  async function report(): Promise<Report> {
    const { status, body } = await fetchOnce(port, TRAFFIC_PATH)
    expect(status).toBe(200)
    return JSON.parse(body.toString('utf8')) as Report
  }

  /** 等前端和后端的连接都关掉：客户端收完响应时，服务器一侧的关闭事件可能还没处理。 */
  async function idle(): Promise<Report> {
    let latest: Report | undefined
    await vi.waitFor(async () => {
      latest = await report()
      expect([latest.frontend.active, latest.frontend.connections, latest.backend.active]).toEqual([0, 0, 0])
    })
    return latest!
  }

  it('统计浏览器与前端、前端与后端两侧收发的字节和请求数，不算监控自己的请求', async () => {
    const before = await idle()
    expect(before.pid).toBe(process.pid)

    const { status, body } = await fetchOnce(port, '/api/blob')
    expect(status).toBe(200)
    expect(body.length).toBe(PAYLOAD.length)
    const after = await idle()

    expect(after.started).toBe(before.started)
    expect(after.frontend.requests - before.frontend.requests).toBe(1)
    expect(after.backend.requests - before.backend.requests).toBe(1)
    // 发出的数据除了正文还有响应头
    // 发出的是正文和响应头，收到的只有请求头；监控取统计的那几次都不算在内
    const grown = (side: 'frontend' | 'backend', key: 'sent' | 'received') => after[side][key] - before[side][key]
    expect(grown('frontend', 'sent')).toBeGreaterThan(PAYLOAD.length)
    expect(grown('frontend', 'sent')).toBeLessThan(PAYLOAD.length + 1024)
    expect(grown('backend', 'sent')).toBeGreaterThan(PAYLOAD.length)
    expect(grown('backend', 'sent')).toBeLessThan(PAYLOAD.length + 1024)
    expect(grown('frontend', 'received')).toBeGreaterThan(0)
    expect(grown('frontend', 'received')).toBeLessThan(1024)
    expect(grown('backend', 'received')).toBeGreaterThan(0)
    expect(grown('backend', 'received')).toBeLessThan(1024)
  })

  it('监控取统计本身不产生流量', async () => {
    const first = await idle()
    const second = await report()
    expect(second.frontend).toEqual(first.frontend)
    expect(second.backend).toEqual(first.backend)
  })

  it('进行中的请求、连接数和客户端数取记录时的值，不含监控自己的连接', async () => {
    await idle()
    const pending = fetchOnce(port, '/api/slow')
    await vi.waitFor(() => expect(held).toBeDefined())

    const during = await report()
    expect(during.frontend.active).toBe(1)
    expect(during.backend.active).toBe(1)
    expect(during.frontend.connections).toBe(1)
    expect(during.frontend.clients).toBe(1)

    held!.end('end')
    held = undefined
    expect((await pending).body.toString('utf8')).toBe('startend')
    const after = await idle()
    expect(after.frontend.clients).toBe(0)
  })

  it('统计只回应本机，别处来的请求照常交给 Vite', () => {
    // 失败时列出判断错的地址
    const loopback = ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1']
    expect(loopback.filter((address) => !isLoopback(address))).toEqual([])
    const others = ['192.168.1.5', '::ffff:10.0.0.2', '10.127.0.1', '', undefined]
    expect(others.filter((address) => isLoopback(address))).toEqual([])
  })
})
