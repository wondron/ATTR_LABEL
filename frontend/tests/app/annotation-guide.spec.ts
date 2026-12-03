import { readFileSync } from 'node:fs'
import path from 'node:path'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GuideApp from '@/annotation-guide/App.vue'
import { guideFiles } from '../../scripts/annotation-guide'
import { createApp, type MountedApp } from '../helpers/app'

const files = guideFiles(path.resolve(import.meta.dirname, '../../..'))
const source = readFileSync(files.get('annotation-guide.md')!, 'utf8')

describe('标注规范页', () => {
  let wrapper: VueWrapper
  const request = vi.fn<typeof fetch>()

  beforeEach(() => {
    request.mockResolvedValue(new Response(source))
    vi.stubGlobal('fetch', request)
  })
  afterEach(() => {
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  async function open(): Promise<void> {
    wrapper = mount(GuideApp, { attachTo: document.body })
    await flushPromises()
  }

  // 针对真实的 docs/标注规范.md：规范用到 renderMarkdown 不支持的写法时，在这里报错
  it('完整显示 docs/标注规范.md，没有残留的 Markdown 标记', async () => {
    await open()
    expect(request).toHaveBeenCalledWith('/docs/annotation-guide.md')
    const content = wrapper.get('#guideContent')
    expect(content.get('h1').text()).toBe('食物图像多属性标注规范')
    expect(content.element.textContent).not.toMatch(/\*\*|`|!\[|\]\(|~~|^\s*(?:#{1,6}\s|>|\||-{3,})/m)
    expect(source).not.toMatch(/^[ \t]+\S/m) // 嵌套列表、缩进代码块
    for (const table of content.findAll('table')) {
      const columns = table.findAll('th').length
      const uneven = table.findAll('tbody tr').filter((row) => row.findAll('td').length !== columns)
      expect(uneven.map((row) => row.text())).toEqual([])
    }
  })

  it('图例全部找得到，并能点开原图', async () => {
    await open()
    const images = wrapper.findAll('#guideContent img')
    expect(images).toHaveLength(source.match(/!\[/g)!.length)
    for (const image of images) {
      const url = image.attributes('src')!
      expect(files.has(url.replace('/docs/', '')), `规范引用的 ${url}`).toBe(true)
      expect(url).toMatch(/\.png$/) // 开发服务器按 PNG 返回图例
      expect(image.attributes('alt')).toBeTruthy()
      expect(image.element.parentElement?.getAttribute('href')).toBe(url)
    }
  })

  it('目录列出二、三级标题，每一项都能定位到正文', async () => {
    await open()
    const links = wrapper.findAll('.guide-toc a')
    expect(links).toHaveLength(source.match(/^#{2,3} /gm)!.length)
    const ids = wrapper.findAll('#guideContent h2, #guideContent h3').map((heading) => heading.attributes('id'))
    expect(links.map((link) => link.attributes('href'))).toEqual(ids.map((id) => `#${id}`))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('加载前有提示，加载失败时说明原因，不显示空白页', async () => {
    request.mockResolvedValue(new Response('', { status: 404 }))
    wrapper = mount(GuideApp, { attachTo: document.body })
    expect(wrapper.get('[role="status"]').text()).toBe('正在加载标注规范…')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('标注规范加载失败，请刷新页面重试。')
    expect(wrapper.find('#guideContent').exists()).toBe(false)
  })
})

describe('顶栏入口', () => {
  let app: MountedApp

  afterEach(() => app.restore())

  it('“标注规范”在新标签页打开', async () => {
    app = await createApp()
    const link = app.wrapper.get('.topbar-actions .annotation-guide-link')
    expect(link.text()).toContain('标注规范')
    expect(link.attributes()).toMatchObject({
      href: '/annotation-guide.html',
      target: '_blank',
      rel: 'noopener',
    })
  })
})
