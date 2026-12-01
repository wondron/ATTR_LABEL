import { ref } from 'vue'
import { defineStore } from 'pinia'

/** M6 skeleton: multi-select is not active in M2. */
export const useSelectionStore = defineStore('selection', () => {
  const enabled = ref(false)
  const selectedIds = ref<string[]>([])

  function clear(): void {
    selectedIds.value = []
    enabled.value = false
  }

  return { enabled, selectedIds, clear }
})
