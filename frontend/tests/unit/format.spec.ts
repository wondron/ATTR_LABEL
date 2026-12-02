import { describe, expect, it } from 'vitest'
import {
  folderNameFromPath,
  formatBytes,
  formatPercentage,
  formatRootLabel,
  isAbsoluteServerPath,
  parseContentDisposition,
} from '@/domain/format'

describe('formatRootLabel', () => {
  it('keeps the final three path components for POSIX and Windows paths', () => {
    expect(formatRootLabel('/mnt/archive/project/session/photos')).toEqual({
      text: '…/project/session/photos',
      title: '/mnt/archive/project/session/photos',
    })
    expect(formatRootLabel('F:\\archive\\project\\session\\photos')).toEqual({
      text: '…\\project\\session\\photos',
      title: 'F:\\archive\\project\\session\\photos',
    })
    expect(formatRootLabel('/data/photos')).toEqual({
      text: '/data/photos',
      title: '/data/photos',
    })
    expect(formatRootLabel('/')).toEqual({ text: '/', title: '/' })
  })
})

describe('isAbsoluteServerPath', () => {
  it.each(['/', '/data/label', 'D:\\', 'D:\\鸡全翅', 'd:/label', '\\\\nas\\label', '//nas/label'])('接受 %s', (path) => {
    expect(isAbsoluteServerPath(path)).toBe(true)
  })

  it.each(['', 'label', './label', '..\\label', 'D:', 'D:label', '\\label', 'http://x/y'])('拒绝 %s', (path) => {
    expect(isAbsoluteServerPath(path)).toBe(false)
  })
})

describe('formatPercentage', () => {
  it('formats with zh-CN and at most one decimal, and treats invalid values as 0%', () => {
    expect(formatPercentage(12.34)).toBe('12.3%')
    expect(formatPercentage('not-a-number')).toBe('0%')
  })
})

describe('folderNameFromPath', () => {
  it('uses the last segment and falls back to 已标注数据', () => {
    expect(folderNameFromPath('F:\\data\\photos')).toBe('photos')
    expect(folderNameFromPath('')).toBe('已标注数据')
  })
})

describe('parseContentDisposition', () => {
  it('parses filename* and quoted filename, preferring filename* when both exist', () => {
    expect(parseContentDisposition("attachment; filename*=UTF-8''%E5%B7%B2%E6%A0%87%E6%B3%A8%E6%95%B0%E6%8D%AE.zip", 'fallback.zip')).toBe(
      '已标注数据.zip',
    )
    expect(parseContentDisposition('attachment; filename="photos.zip"', 'fallback.zip')).toBe('photos.zip')
    expect(
      parseContentDisposition(
        "attachment; filename=\"legacy.zip\"; filename*=UTF-8''prefer.zip",
        'fallback.zip',
      ),
    ).toBe('prefer.zip')
    expect(parseContentDisposition('', 'folder.zip')).toBe('folder.zip')
  })
})

describe('formatBytes', () => {
  it('formats binary units with at most one decimal', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(-1)).toBe('0 B')
  })
})
