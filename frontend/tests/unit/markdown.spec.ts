import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '@/domain/markdown'

const render = (source: string) => renderMarkdown(source, (path) => `/docs/${path}`)

describe('renderMarkdown', () => {
  it('标题带有可定位的 id，同名标题的 id 不重复', () => {
    const { html, headings } = render('# 总则\n\n### 3.7 附件 **类型**\n正文\n### 3.7 附件 类型\n')
    expect(headings).toEqual([
      { id: '总则', level: 1, text: '总则' },
      { id: '3.7-附件-类型', level: 3, text: '3.7 附件 类型' },
      { id: '3.7-附件-类型-2', level: 3, text: '3.7 附件 类型' },
    ])
    expect(html).toContain('<h3 id="3.7-附件-类型">3.7 附件 <strong>类型</strong></h3>\n<p>正文</p>')
  })

  it('表格按分隔行右对齐，识别 Windows 换行', () => {
    expect(render('| 场景 | 重量 |\r\n| --- | ---: |\r\n| 面包 | 320 |\r\n\r\n后文').html).toBe(
      '<div class="guide-table"><table><thead><tr><th>场景</th><th class="guide-number">重量</th></tr></thead>' +
        '<tbody><tr><td>面包</td><td class="guide-number">320</td></tr></tbody></table></div>\n<p>后文</p>',
    )
  })

  it('支持有序列表、无序列表、勾选项和行尾两个空格的换行', () => {
    expect(render('1. 一\n2. 二').html).toBe('<ol><li>一</li><li>二</li></ol>')
    expect(render('- 一\n- [ ] 二').html).toBe('<ul><li>一</li><li class="guide-task">二</li></ul>')
    expect(render('版本  \n对象').html).toBe('<p>版本<br>\n对象</p>')
  })

  it('行内代码里的符号原样保留，仓库内的相对链接只留文字', () => {
    expect(render('**加粗 `a**b` 结束** 和 `[x](y)`').html).toBe(
      '<p><strong>加粗 <code>a**b</code> 结束</strong> 和 <code>[x](y)</code></p>',
    )
    expect(render('见 [labels.json](../config/labels.json) 和 [说明](https://example.com/a?b=1&c=2)').html).toBe(
      '<p>见 labels.json 和 <a href="https://example.com/a?b=1&#38;c=2" target="_blank" rel="noopener">说明</a></p>',
    )
  })

  it('图片使用换算后的地址，可点开原图', () => {
    expect(render('![图例](assets/a.png)').html).toBe(
      '<p><a class="guide-image" href="/docs/assets/a.png" target="_blank" rel="noopener">' +
        '<img src="/docs/assets/a.png" alt="图例" loading="lazy"></a></p>',
    )
  })

  it('原文中的 HTML 按文字显示', () => {
    expect(render('<img src=x onerror="alert(1)"> & `<b>`').html).toBe(
      '<p>&#60;img src=x onerror=&#34;alert(1)&#34;&#62; &#38; <code>&#60;b&#62;</code></p>',
    )
  })
})
