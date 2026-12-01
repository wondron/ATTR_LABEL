import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { ImageListItem, ImageSummary } from '@/api/types'
import { createEmptyAnnotations } from '@/domain/annotations'
import { listFilteredImages, type AnnotationFilters } from '@/domain/filters'
import { summarizeImageCounts, type StatusFilter } from '@/domain/images'
import { useSessionStore } from './session'

function numberOr(value: unknown, fallback: number): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : fallback
}

export function normaliseImageItems(payload: { items?: unknown[] } | null | undefined): ImageListItem[] {
  const rawItems = Array.isArray(payload?.items) ? payload.items : []
  return rawItems.map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const imageId = String(item.image_id ?? item.id ?? '')
    const annotationExists =
      item.annotation_exists != null ? Boolean(item.annotation_exists) : Boolean(item.annotated)
    return {
      image_id: imageId,
      name: String(item.name || imageId),
      relative_dir: String(item.relative_dir ?? ''),
      annotation_exists: annotationExists,
      annotation_valid: (item.annotation_valid as boolean | null | undefined) ?? null,
      annotation_error: (item.annotation_error as string | null | undefined) ?? null,
      annotations: (item.annotations as ImageListItem['annotations']) ?? null,
      revision: item.revision == null ? null : String(item.revision),
      size: Number(item.size || 0),
      modified_at: String(item.modified_at || ''),
      image_url: String(item.image_url ?? ''),
    }
  })
}

export const useImagesStore = defineStore('images', () => {
  const items = shallowRef<ImageListItem[]>([])
  const counts = ref<ImageSummary>({ total: 0, labeled: 0, unlabeled: 0, invalid: 0 })
  const search = ref('')
  const statusFilter = ref<StatusFilter>('all')
  const annotationFilters = ref<AnnotationFilters>({})
  const draftImageIds = ref<Set<string>>(new Set())
  const listRevision = ref(0)
  const listLoading = ref(true)

  const filtered = computed(() => {
    const session = useSessionStore()
    return listFilteredImages(items.value, {
      search: search.value,
      statusFilter: statusFilter.value,
      annotationFilters: annotationFilters.value,
      defaults: createEmptyAnnotations(session.config),
      draftImageIds: draftImageIds.value,
    })
  })

  const visibleCountText = computed(() => `${filtered.value.length} 张`)
  const invalidStatHidden = computed(() => counts.value.invalid === 0)

  function setItems(next: ImageListItem[]): void {
    items.value = next
    listRevision.value += 1
  }

  function applySummary(summary: Partial<ImageSummary> | null | undefined): void {
    counts.value = {
      total: numberOr(summary?.total, items.value.length),
      labeled: numberOr(summary?.labeled, summarizeImageCounts(items.value, draftImageIds.value).labeled),
      unlabeled: numberOr(summary?.unlabeled, summarizeImageCounts(items.value, draftImageIds.value).unlabeled),
      invalid: numberOr(summary?.invalid, summarizeImageCounts(items.value, draftImageIds.value).invalid),
    }
  }

  function recalculateCounts(): void {
    counts.value = summarizeImageCounts(items.value, draftImageIds.value)
  }

  function clearDraft(imageId: string): void {
    if (!draftImageIds.value.has(imageId)) return
    const next = new Set(draftImageIds.value)
    next.delete(imageId)
    draftImageIds.value = next
  }

  function addDraft(imageId: string): void {
    if (draftImageIds.value.has(imageId)) return
    const next = new Set(draftImageIds.value)
    next.add(imageId)
    draftImageIds.value = next
  }

  function resetListState(): void {
    items.value = []
    counts.value = { total: 0, labeled: 0, unlabeled: 0, invalid: 0 }
    search.value = ''
    statusFilter.value = 'all'
    annotationFilters.value = {}
    draftImageIds.value = new Set()
    listRevision.value += 1
    listLoading.value = false
  }

  return {
    items,
    counts,
    search,
    statusFilter,
    annotationFilters,
    draftImageIds,
    listRevision,
    listLoading,
    filtered,
    visibleCountText,
    invalidStatHidden,
    setItems,
    applySummary,
    recalculateCounts,
    clearDraft,
    addDraft,
    resetListState,
  }
})
