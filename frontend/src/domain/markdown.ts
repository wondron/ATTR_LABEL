export interface MarkdownHeading {
  id: string
  level: number
  text: string
}

const HEADING = /^(#{1,6})\s+(.+)$/
const TABLE_ROW = /^\|/
const LIST_ITEM = /^\s*(?:-|\d+\.)\s+/
const PARAGRAPH = /^(?!#{1,6}\s|\||\s*(?:-|\d+\.)\s|\s*$)/

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)
}

function splitRow(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())
}

/**
 * 把标注规范用到的 Markdown 转成 HTML：标题、段落（行尾两个空格换行）、表格、单层列表、勾选项、
 * 加粗、行内代码、图片和链接。其他语法不支持，原文中的 HTML 按文字显示。
 * imageUrl 把文中的图片路径换成页面能访问的地址。
 */
export function renderMarkdown(
  source: string,
  imageUrl: (path: string) => string,
): { html: string; headings: MarkdownHeading[] } {
  function inline(text: string): string {
    const codes: string[] = []
    return (
      escapeHtml(text)
        // 先取出行内代码，里面的 * 和 [] 不当作格式
        .replace(/`([^`]+)`/g, (_match, code: string) => `\uE000${codes.push(code) - 1}\uE000`)
        .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt: string, path: string) => {
          const url = imageUrl(path)
          return `<a class="guide-image" href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${alt}" loading="lazy"></a>`
        })
        // 相对路径指向仓库里的文件，网页上打不开，只保留文字
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, url: string) =>
          /^https?:/.test(url)
            ? `<a href="${url}" target="_blank" rel="noopener">${label}</a>`
            : label,
        )
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\uE000(\d+)\uE000/g, (_match, index: string) => `<code>${codes[Number(index)]}</code>`)
    )
  }

  function table(rows: string[]): string {
    const [head = '', divider = '', ...body] = rows
    const alignRight = splitRow(divider).map((cell) => cell.endsWith(':'))
    const row = (line: string, tag: 'th' | 'td') => {
      const cells = splitRow(line).map(
        (cell, column) =>
          `<${tag}${alignRight[column] ? ' class="guide-number"' : ''}>${inline(cell)}</${tag}>`,
      )
      return `<tr>${cells.join('')}</tr>`
    }
    return `<div class="guide-table"><table><thead>${row(head, 'th')}</thead><tbody>${body.map((line) => row(line, 'td')).join('')}</tbody></table></div>`
  }

  function list(lines: string[]): string {
    const tag = /^\s*-/.test(lines[0] ?? '') ? 'ul' : 'ol'
    const items = lines.map((line) => {
      const text = line.replace(LIST_ITEM, '')
      const task = /^\[[ x]\]\s+/.exec(text)
      return task
        ? `<li class="guide-task">${inline(text.slice(task[0].length))}</li>`
        : `<li>${inline(text)}</li>`
    })
    return `<${tag}>${items.join('')}</${tag}>`
  }

  function paragraph(lines: string[]): string {
    return `<p>${lines.map((line) => inline(line.trim()) + (line.endsWith('  ') ? '<br>' : '')).join('\n')}</p>`
  }

  const headings: MarkdownHeading[] = []
  const blocks: string[] = []
  const lines = source.split(/\r?\n/)
  let index = 0
  const takeWhile = (pattern: RegExp): string[] => {
    const start = index
    while (index < lines.length && pattern.test(lines[index]!)) index += 1
    return lines.slice(start, index)
  }

  while (index < lines.length) {
    const line = lines[index]!
    const heading = HEADING.exec(line)
    if (heading) {
      const level = heading[1]!.length
      const text = heading[2]!.replace(/[*`]/g, '').trim()
      const slug = text.replace(/\s+/g, '-')
      const id = headings.some((item) => item.id === slug) ? `${slug}-${headings.length}` : slug
      headings.push({ id, level, text })
      blocks.push(`<h${level} id="${escapeHtml(id)}">${inline(heading[2]!)}</h${level}>`)
      index += 1
    } else if (TABLE_ROW.test(line)) blocks.push(table(takeWhile(TABLE_ROW)))
    else if (LIST_ITEM.test(line)) blocks.push(list(takeWhile(LIST_ITEM)))
    else if (PARAGRAPH.test(line)) blocks.push(paragraph(takeWhile(PARAGRAPH)))
    else index += 1
  }
  return { html: blocks.join('\n'), headings }
}
