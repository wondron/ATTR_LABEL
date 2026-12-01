import { ref } from 'vue'
import { defineStore } from 'pinia'

/** M5 skeleton. */
export const useStatisticsStore = defineStore('statistics', () => {
  const loading = ref(false)
  const pending = ref(false)
  const open = ref(false)

  return { loading, pending, open }
})
