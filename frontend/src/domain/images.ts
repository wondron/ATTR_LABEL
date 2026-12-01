import type { ImageListItem, ImageSummary } from '@/api/types'

export type ImageStatus = 'draft' | 'invalid' | 'labeled' | 'unlabeled'
export type StatusFilter = 'all' | ImageStatus

export function imageKey(item: Pick<ImageListItem, 'image_id'> | string | null | undefined): string {
  if (item == null) return ''
  return typeof item === 'string' ? String(item) : String(item.image_id ?? '')
}

export function imageStatus(
  item: Pick<ImageListItem, 'image_id' | 'annotation_exists' | 'annotation_valid'>,
  draftImageIds: ReadonlySet<string> = new Set(),
): ImageStatus {
  if (draftImageIds.has(imageKey(item))) return 'draft'
  if (item.annotation_exists && item.annotation_valid === false) return 'invalid'
  if (item.annotation_exists) return 'labeled'
  return 'unlabeled'
}

export function countImages(
  images: ImageListItem[],
  status: Exclude<StatusFilter, 'all'>,
  draftImageIds: ReadonlySet<string> = new Set(),
): number {
  return images.filter((item) => {
    const itemStatus = imageStatus(item, draftImageIds)
    if (status === 'labeled') return Boolean(item.annotation_exists)
    if (status === 'unlabeled') return !item.annotation_exists
    if (status === 'invalid') return Boolean(item.annotation_exists && item.annotation_valid === false)
    return itemStatus === status
  }).length
}

export function summarizeImageCounts(
  images: ImageListItem[],
  draftImageIds: ReadonlySet<string> = new Set(),
): ImageSummary {
  return {
    total: images.length,
    labeled: countImages(images, 'labeled', draftImageIds),
    unlabeled: countImages(images, 'unlabeled', draftImageIds),
    invalid: countImages(images, 'invalid', draftImageIds),
  }
}

export type MergeImageItemsInput = {
  previousItems: ImageListItem[]
  incomingItems: ImageListItem[]
  currentImage: ImageListItem | null
  hasAttributeFilters: boolean
  dirty: boolean
  draftImageIds?: Iterable<string>
}

export type MergeImageItemsResult = {
  items: ImageListItem[]
  currentImage: ImageListItem | null
  draftImageIds: Set<string>
  currentCleared: boolean
}

export function mergeImageItems(input: MergeImageItemsInput): MergeImageItemsResult {
  const previousItems = input.previousItems
  const previousById = new Map(previousItems.map((item) => [imageKey(item), item]))
  const selectedId = imageKey(input.currentImage)
  let selectedItem: ImageListItem | null = null
  const merged = input.incomingItems.map((incoming) => {
    const id = imageKey(incoming)
    const previous = previousById.get(id)
    const item = previous ? { ...previous, ...incoming } : incoming
    if (id === selectedId) selectedItem = item
    return item
  })

  let currentCleared = false
  if (input.currentImage && !selectedItem) {
    if (input.hasAttributeFilters && !input.dirty) {
      currentCleared = true
    } else {
      const previousIndex = previousItems.findIndex((item) => imageKey(item) === selectedId)
      const insertionIndex = previousIndex < 0 ? merged.length : Math.min(previousIndex, merged.length)
      merged.splice(insertionIndex, 0, input.currentImage)
      selectedItem = input.currentImage
    }
  }

  const draftImageIds = new Set(input.draftImageIds ?? [])
  const liveIds = new Set(merged.map((item) => imageKey(item)))
  for (const draftId of draftImageIds) {
    if (!liveIds.has(draftId) && draftId !== selectedId) {
      draftImageIds.delete(draftId)
    }
  }

  return {
    items: merged,
    currentImage: currentCleared ? null : selectedItem,
    draftImageIds,
    currentCleared,
  }
}
