export function formatRootLabel(path: string): { text: string; title: string } {
  const fullPath = String(path || '')
  const parts = fullPath.split(/[\\/]+/).filter(Boolean)
  const separator = fullPath.includes('\\') ? '\\' : '/'
  const text = parts.length > 3 ? `…${separator}${parts.slice(-3).join(separator)}` : fullPath
  return { text, title: fullPath }
}

export function formatPercentage(value: unknown): string {
  const percentage = Number.isFinite(Number(value)) ? Number(value) : 0
  return `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(percentage)}%`
}

export function folderNameFromPath(path: string, fallback = '已标注数据'): string {
  return String(path || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || fallback
}

/**
 * 服务器上的绝对路径：Linux 的 /data，Windows 的 D:\data、D:/data 或 \\主机\共享。
 * 浏览器不知道服务器的系统，这里只挡住明显不是绝对路径的输入，最终由后端按所在系统校验。
 */
export function isAbsoluteServerPath(path: string): boolean {
  return /^(?:\/|\\\\|[A-Za-z]:[\\/])/.test(path)
}

function decodeFilename(value: string): string {
  const trimmed = value.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
  try {
    return decodeURIComponent(trimmed)
  } catch {
    return trimmed
  }
}

/**
 * 同时支持 filename*=UTF-8''… 与 filename="…"。两者都出现时优先 RFC 5987 的 filename*。
 */
export function parseContentDisposition(header: string, fallback: string): string {
  const text = header || ''
  const starred = text.match(/filename\*=(?:UTF-8|utf-8)''([^;]+)/i)
  if (starred?.[1]) return decodeFilename(starred[1])
  const plain = text.match(/filename\s*=\s*("(?:\\.|[^"])*"|[^;]+)/i)
  if (plain?.[1]) return decodeFilename(plain[1].replace(/\\"/g, '"'))
  return fallback
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const text =
    unit === 0
      ? String(Math.round(value))
      : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value)
  return `${text} ${units[unit]}`
}
