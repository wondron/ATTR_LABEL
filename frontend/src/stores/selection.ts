import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { formatBytes } from '@/domain/format'
import { imageKey } from '@/domain/images'
import { useImagesStore } from './images'
import { useSessionStore } from './session'

export const useSelectionStore = defineStore('selection', () => {
  const active = ref(false)
  const ids = ref<Set<string>>(new Set())
  const anchorId = ref<string | null>(null)

  const visibleIds = computed(() => useImagesStore().filtered.map((item) => imageKey(item)))

  const selectedItems = computed(() => {
    const selected = ids.value
    return useImagesStore().filtered.filter((item) => selected.has(imageKey(item)))
  })

  const totalBytes = computed(() => selectedItems.value.reduce((sum, item) => sum + (Number(item.size) || 0), 0))

  const overLimit = computed(() => {
    const limits = useSessionStore().downloadLimits
    return ids.value.size > limits.max_images || totalBytes.value > limits.max_bytes
  })

  const summaryText = computed(() => {
    if (!ids.value.size) return '未选择图像'
    const text = `已选 ${ids.value.size} 张 · ${formatBytes(totalBytes.value)}`
    return overLimit.value ? `${text}（超过单次上限）` : text
  })

  const selectAllTitle = computed(() => `选择当前筛选结果中的全部 ${visibleIds.value.length} 张`)

  function replaceIds(next: Iterable<string>): void {
    ids.value = new Set(next)
  }

  function prune(): void {
    const visible = new Set(visibleIds.value)
    const next = [...ids.value].filter((id) => visible.has(id))
    if (next.length !== ids.value.size) replaceIds(next)
  }

  function clearIds(): void {
    replaceIds([])
  }

  function clear(): void {
    active.value = false
    anchorId.value = null
    clearIds()
  }

  function setActive(value: boolean): void {
    if (value) {
      active.value = true
      return
    }
    clear()
  }

  function isSelected(id: string): boolean {
    return ids.value.has(id)
  }

  function toggle(id: string, shift = false): void {
    if (!active.value || !id) return
    const visible = visibleIds.value
    const anchor = anchorId.value
    const anchorIndex = anchor ? visible.indexOf(anchor) : -1
    const targetIndex = visible.indexOf(id)
    const nextChecked = !ids.value.has(id)
    if (shift && anchorIndex >= 0 && targetIndex >= 0) {
      const start = Math.min(anchorIndex, targetIndex)
      const end = Math.max(anchorIndex, targetIndex)
      const next = new Set(ids.value)
      for (const itemId of visible.slice(start, end + 1)) {
        if (nextChecked) next.add(itemId)
        else next.delete(itemId)
      }
      ids.value = next
    } else {
      const next = new Set(ids.value)
      if (nextChecked) next.add(id)
      else next.delete(id)
      ids.value = next
    }
    anchorId.value = id
  }

  function selectAll(): void {
    if (!active.value) return
    replaceIds(visibleIds.value)
    anchorId.value = visibleIds.value.at(-1) ?? null
  }

  watch(visibleIds, () => {
    prune()
  })

  return {
    active,
    ids,
    anchorId,
    totalBytes,
    overLimit,
    summaryText,
    selectAllTitle,
    isSelected,
    setActive,
    toggle,
    selectAll,
    clearIds,
    clear,
    prune,
  }
})
