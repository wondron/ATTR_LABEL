import type { Socket } from 'node:net'
import type { Plugin, ProxyOptions } from 'vite'

/**
 * 资源监控（scripts/resource_monitor.py）每分钟来取一次统计的地址。只回应本机来的请求，
 * 别处来的照常交给 Vite。
 */
export const TRAFFIC_PATH = '/__monitor/traffic'

/**
 * 一组 TCP 连接累计收发的字节数：关闭的连接在关闭时记入，打开的连接取当前值。
 * 用 forget 去掉的连接整个不算。
 */
export class SocketTally {
  readonly open = new Set<Socket>()
  private closedRead = 0
  private closedWritten = 0

  add(socket: Socket): void {
    if (this.open.has(socket) || socket.closed) return
    this.open.add(socket)
    socket.once('close', () => {
      if (!this.open.delete(socket)) return // 已经 forget
      this.closedRead += socket.bytesRead
      this.closedWritten += socket.bytesWritten
    })
  }

  /** 不再统计这个连接，连同它已经收发的字节。 */
  forget(socket: Socket): void {
    this.open.delete(socket)
  }

  totals(): { read: number; written: number } {
    let read = this.closedRead
    let written = this.closedWritten
    for (const socket of this.open) {
      read += socket.bytesRead
      written += socket.bytesWritten
    }
    return { read, written }
  }
}

function plainAddress(address: string | undefined): string {
  return (address ?? '').replace(/^::ffff:/i, '')
}

/** 是否本机地址：127.0.0.0/8、::1，以及它们映射到 IPv6 的写法。 */
export function isLoopback(address: string | undefined): boolean {
  const plain = plainAddress(address)
  return plain === '::1' || plain.startsWith('127.')
}

/** 一次开发服务器运行期间的累计值；Vite 重启服务器时换一份新的，started 随之改变。 */
class TrafficState {
  readonly started = Date.now()
  readonly browsers = new SocketTally()
  readonly backends = new SocketTally()
  frontendRequests = 0
  frontendActive = 0
  backendRequests = 0
  backendActive = 0

  report() {
    const browsers = this.browsers.totals()
    const backends = this.backends.totals()
    const open = [...this.browsers.open]
    return {
      pid: process.pid,
      started: this.started,
      frontend: {
        requests: this.frontendRequests,
        active: this.frontendActive,
        received: browsers.read,
        sent: browsers.written,
        connections: open.length,
        clients: new Set(open.map((socket) => plainAddress(socket.remoteAddress))).size,
      },
      // 站在后端一侧：前端写给后端的是后端收到的，前端读到的是后端发出的
      backend: {
        requests: this.backendRequests,
        active: this.backendActive,
        received: backends.written,
        sent: backends.read,
      },
    }
  }
}

/**
 * 统计前后端的网络流量，供资源监控读取：系统不提供按进程统计的网络流量，只能在程序里计数。
 *
 * - 前端：浏览器连到开发服务器的每个 TCP 连接（含热更新的 WebSocket）收发的字节数和请求数。
 * - 后端：经 server.proxy 转发到后端的每个请求所用连接的字节数和请求数。本程序的后端只经前端访问，
 *   这就是后端的全部流量。
 */
export function trafficMonitor(): Plugin {
  let state: TrafficState | undefined

  const watchProxy: NonNullable<ProxyOptions['configure']> = (proxy) => {
    proxy.on('proxyReq', (proxyRequest, _request, _response, _options, socket) => {
      const current = state
      if (!current) return // vite preview 没有开发服务器，不统计
      current.backendRequests += 1
      current.backendActive += 1
      proxyRequest.once('close', () => {
        current.backendActive -= 1
      })
      current.backends.add(socket)
    })
  }

  return {
    name: 'traffic-monitor',
    apply: 'serve',
    config(config) {
      const proxies = config.server?.proxy
      if (!proxies) return
      for (const [context, value] of Object.entries(proxies)) {
        // 与 Vite 对字符串写法的处理相同
        const options: ProxyOptions = typeof value === 'string' ? { target: value, changeOrigin: true } : value
        const configure = options.configure
        proxies[context] = {
          ...options,
          configure(proxy, resolved) {
            watchProxy(proxy, resolved)
            configure?.(proxy, resolved)
          },
        }
      }
    },
    configureServer(server) {
      // 先于 Vite 自己的中间件和代理执行
      const current = new TrafficState()
      state = current
      server.httpServer?.on('connection', (socket: Socket) => current.browsers.add(socket))
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] === TRAFFIC_PATH && isLoopback(request.socket.remoteAddress)) {
          // 监控自己的连接不算浏览器的流量和连接，与不计请求数一致；监控每次都新建连接，
          // 用完即关
          current.browsers.forget(request.socket)
          response.setHeader('Content-Type', 'application/json; charset=utf-8')
          response.setHeader('Cache-Control', 'no-store')
          response.end(JSON.stringify(current.report()))
          return
        }
        current.frontendRequests += 1
        current.frontendActive += 1
        response.once('close', () => {
          current.frontendActive -= 1
        })
        next()
      })
    },
  }
}
