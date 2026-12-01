import { describe, expect, it } from 'vitest'
import { DEFAULT_OPTIONS } from '@/domain/fields'

describe('DEFAULT_OPTIONS', () => {
  it('keeps the legacy small frying basket spelling', () => {
    expect(DEFAULT_OPTIONS.accessory_type).toContain('小炸篮')
  })
})
