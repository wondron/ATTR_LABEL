import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { StatisticsField, StatisticsSummary } from '@/api/types'

export type StatisticsMessage = {
  type: 'empty' | 'error'
  title: string
  text: string
  retryable: boolean
}

export const useStatisticsStore = defineStore('statistics', () => {
  const loading = ref(false)
  const pending = ref(false)
  const open = ref(false)
  const sequence = ref(0)
  const overviewHidden = ref(true)
  const contextHidden = ref(true)
  const statusText = ref('')
  const updatedAt = ref('')
  const summary = ref<StatisticsSummary>({
    total: 0,
    labeled: 0,
    valid: 0,
    unlabeled: 0,
    invalid: 0,
  })
  const coverageText = ref('0%')
  const labeledDetail = ref('共 0 份已保存 JSON')
  const totalDetail = ref('筛选范围共 0 张图像')
  const message = shallowRef<StatisticsMessage | null>(null)
  const fields = shallowRef<StatisticsField[]>([])
  const showingLoading = ref(true)

  function resetView(): void {
    loading.value = false
    pending.value = false
    overviewHidden.value = true
    contextHidden.value = true
    statusText.value = ''
    updatedAt.value = ''
    message.value = null
    fields.value = []
    showingLoading.value = true
  }

  return {
    loading,
    pending,
    open,
    sequence,
    overviewHidden,
    contextHidden,
    statusText,
    updatedAt,
    summary,
    coverageText,
    labeledDetail,
    totalDetail,
    message,
    fields,
    showingLoading,
    resetView,
  }
})
