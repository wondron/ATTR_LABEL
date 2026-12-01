import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

export type DownloadTask = 'export' | 'current' | 'selection'

/** M6 adds current/selection tasks; M2 only reserves the slot. */
export const useDownloadsStore = defineStore('downloads', () => {
  const currentTask = ref<DownloadTask | null>(null)
  const downloading = computed(() => currentTask.value != null)

  return { currentTask, downloading }
})
