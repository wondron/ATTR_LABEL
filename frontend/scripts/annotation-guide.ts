import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

const IMAGE_DIR = 'assets/annotation-guide'

/** 规范页能读取的全部文件：页面上 docs/ 下的路径 → 仓库中的文件。只有规范和图例，docs/ 的其他内容不提供。 */
export function guideFiles(projectDir: string): Map<string, string> {
  const docsDir = path.join(projectDir, 'docs')
  const files = new Map([['annotation-guide.md', path.join(docsDir, '标注规范.md')]])
  for (const name of readdirSync(path.join(docsDir, IMAGE_DIR))) {
    files.set(`${IMAGE_DIR}/${name}`, path.join(docsDir, IMAGE_DIR, name))
  }
  return files
}

/**
 * 给规范页提供标注规范和图例：开发服务器每次从磁盘读取，构建时复制到产物的 docs/ 下。
 *
 * 页面不用 import 引入规范：日常部署直接运行开发服务器，规范一旦成为前端模块，更新规范就可能让所有
 * 打开的页面整页刷新，包括正在标注的页面；文件短暂消失（如 git 更新）还会让规范页一直报错，直到重启前端。
 */
export function annotationGuide(projectDir: string): Plugin {
  return {
    name: 'annotation-guide',
    configureServer(server) {
      server.middlewares.use('/docs', (request, response) => {
        try {
          const name = decodeURI(request.url ?? '').replace(/^\/|\?.*$/g, '')
          const file = guideFiles(projectDir).get(name)
          if (file) {
            const { size, mtimeMs } = statSync(file)
            const etag = `"${size}-${mtimeMs}"`
            // 浏览器每次都来确认，更新后刷新页面就能看到；没有变化时不重复下载
            response.setHeader('Cache-Control', 'no-cache')
            response.setHeader('ETag', etag)
            if (request.headers['if-none-match'] === etag) {
              response.statusCode = 304
              response.end()
              return
            }
            const content = readFileSync(file)
            response.setHeader('Content-Type', name.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'image/png')
            response.end(content)
            return
          }
        } catch {
          // 地址无法解码，或更新代码时文件暂时不在
        }
        response.statusCode = 404
        response.end()
      })
    },
    generateBundle() {
      for (const [name, file] of guideFiles(projectDir)) {
        this.emitFile({ type: 'asset', fileName: `docs/${name}`, source: readFileSync(file) })
      }
    },
  }
}
