import { describe, expect, it } from 'vitest'
import { countImages, imageKey, imageStatus, mergeImageItems, summarizeImageCounts } from '@/domain/images'
import type { ImageListItem } from '@/api/types'

function item(partial: Partial<ImageListItem> & Pick<ImageListItem, 'image_id'>): ImageListItem {
  return {
    name: partial.image_id,
    relative_dir: '',
    annotation_exists: false,
    annotation_valid: null,
    annotation_error: null,
    annotations: null,
    revision: null,
    size: 1,
    modified_at: '2026-01-01T00:00:00Z',
    image_url: '',
    ...partial,
  }
}

describe('imageKey', () => {
  it('uses image_id as the unique key', () => {
    expect(imageKey(item({ image_id: 'a/b.jpg' }))).toBe('a/b.jpg')
    expect(imageKey('plain.jpg')).toBe('plain.jpg')
  })
})

describe('imageStatus', () => {
  it('gives drafts priority over invalid, labeled and unlabeled', () => {
    const invalid = item({ image_id: 'a.jpg', annotation_exists: true, annotation_valid: false })
    const labeled = item({ image_id: 'b.jpg', annotation_exists: true, annotation_valid: true })
    const unlabeled = item({ image_id: 'c.jpg' })
    expect(imageStatus(invalid, new Set(['a.jpg']))).toBe('draft')
    expect(imageStatus(invalid)).toBe('invalid')
    expect(imageStatus(labeled)).toBe('labeled')
    expect(imageStatus(unlabeled)).toBe('unlabeled')
  })
})

describe('countImages and summarizeImageCounts', () => {
  it('counts labeled including invalid files, and drafts do not change those totals', () => {
    const images = [
      item({ image_id: 'a.jpg', annotation_exists: true, annotation_valid: true }),
      item({ image_id: 'b.jpg', annotation_exists: true, annotation_valid: false }),
      item({ image_id: 'c.jpg' }),
    ]
    const drafts = new Set(['c.jpg'])
    expect(countImages(images, 'labeled', drafts)).toBe(2)
    expect(countImages(images, 'unlabeled', drafts)).toBe(1)
    expect(countImages(images, 'invalid', drafts)).toBe(1)
    expect(summarizeImageCounts(images, drafts)).toEqual({
      total: 3,
      labeled: 2,
      unlabeled: 1,
      invalid: 1,
    })
  })
})

describe('mergeImageItems', () => {
  it('keeps a missing current image unless an attribute filter is active and the draft is clean', () => {
    const previous = [item({ image_id: 'a.jpg' }), item({ image_id: 'b.jpg' })]
    const kept = mergeImageItems({
      previousItems: previous,
      incomingItems: [item({ image_id: 'b.jpg', size: 9 })],
      currentImage: previous[0]!,
      hasAttributeFilters: false,
      dirty: false,
    })
    expect(kept.items.map((entry) => entry.image_id)).toEqual(['a.jpg', 'b.jpg'])
    expect(kept.currentImage?.image_id).toBe('a.jpg')
    expect(kept.currentCleared).toBe(false)

    const cleared = mergeImageItems({
      previousItems: previous,
      incomingItems: [item({ image_id: 'b.jpg' })],
      currentImage: previous[0]!,
      hasAttributeFilters: true,
      dirty: false,
      draftImageIds: ['a.jpg', 'orphan.jpg'],
    })
    expect(cleared.currentImage).toBeNull()
    expect(cleared.currentCleared).toBe(true)
    expect([...cleared.draftImageIds].sort()).toEqual(['a.jpg'])
  })
})
