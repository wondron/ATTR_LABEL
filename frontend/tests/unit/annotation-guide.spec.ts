// @vitest-environment node
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { build, createServer, type InlineConfig, type Rolldown, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { annotationGuide, guideFiles } from '../../scripts/annotation-guide'

const projectDir = path.resolve(import.meta.dirname, '../../..')
const options: InlineConfig = { configFile: false, root: path.join(projectDir, 'frontend'), logLevel: 'silent', plugins: [annotationGuide(projectDir)] }

describe('标注规范的文件', () => {
  let vite: ViteDevServer
  let http: Server
  const get = (url: string, headers?: Record<string, string>) =>
    fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}${url}`, { headers })

  beforeAll(async () => {
    vite = await createServer({ ...options, server: { middlewareMode: true, ws: false, watch: null } })
    http = createHttpServer(vite.middlewares).listen(0, '127.0.0.1')
    await once(http, 'listening')
  })
  afterAll(async () => {
    http.close()
    await vite.close()
  })

  it('开发服务器返回规范和全部图例，没有变化时返回 304', async () => {
    const files = [...guideFiles(projectDir)]
    expect(files.length).toBeGreaterThan(1)
    for (const [name, file] of files) {
      const response = await get(`/docs/${name}`)
      expect(response.status, `读取 ${name}`).toBe(200)
      expect(response.headers.get('content-type')).toBe(name.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'image/png')
      expect(Buffer.from(await response.arrayBuffer()).equals(readFileSync(file)), `${name} 的内容`).toBe(true)
      expect((await get(`/docs/${name}`, { 'if-none-match': response.headers.get('etag')! })).status).toBe(304)
    }
  })

  // 前端监听所有网卡且没有登录，docs/ 的其他内容和仓库的其他文件都不能从这里取到
  it.each([
    '/docs/',
    '/docs/rewrite/DECISIONS.md',
    '/docs/assets/annotation-guide',
    '/docs/..%2fREADME.md',
    '/docs/assets/annotation-guide/..%2f..%2f..%2fconfig%2flabels.json',
    '/docs/%E0%A4%A',
  ])('%s 返回 404', async (url) => {
    const response = await get(url)
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('')
  })

  it('静态构建带上同样的文件', async () => {
    const result = await build({ ...options, build: { write: false, rollupOptions: { input: 'src/domain/blob.ts' } } })
    const { output } = result as Rolldown.RolldownOutput
    for (const [name, file] of guideFiles(projectDir)) {
      const asset = output.find((item) => item.fileName === `docs/${name}`)
      expect(asset?.type === 'asset' && Buffer.from(asset.source).equals(readFileSync(file)), `产物中的 ${name}`).toBe(true)
    }
  })
})
