import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { createShootingPlan, getShootingPlanConfig } from '@/api/shootingPlan'
import { ApiError } from '@/api/http'
import type { ShootingPlanConfig, ShootingPlanResponse, ShootingPlanRow } from '@/api/types'
import {
  estimatePlan,
  formatPlanNumber,
  parseFoods,
  planDownloadFileName,
  portionLabels,
  rackLevelLabel,
  readPlanPayload,
} from '@/domain/shootingPlan'

export const PLAN_PAGE_SIZE = 50

export const useShootingPlanStore = defineStore('shootingPlan', () => {
  const config = ref<ShootingPlanConfig | null>(null)
  const loading = ref(false)
  const generating = ref(false)
  const result = ref<ShootingPlanResponse | null>(null)
  const stale = ref(false)
  const revision = ref(0)
  const page = ref(0)
  const foodNames = ref('')
  const selectedContainers = ref<string[]>([])
  const selectedAccessories = ref<string[]>([])
  const rackLevelMin = ref('1')
  const rackLevelMax = ref('3')
  const portionCount = ref('3')
  const photosPerCase = ref('5')
  const targetPerFood = ref('')
  const configStatus = ref('正在加载拍摄选项…')
  const configStatusState = ref('')
  const configErrorText = ref('')
  const configErrorHidden = ref(true)
  const formError = ref('')

  const foodListCountText = computed(() => `${formatPlanNumber(parseFoods(foodNames.value).length)} 种`)
  const estimateFoodsText = computed(() => formatPlanNumber(parseFoods(foodNames.value).length))
  const portionPreviewLabels = computed(() => {
    const labels = portionLabels(Number(portionCount.value))
    return {
      visible: labels.slice(0, 12),
      overflow: labels.length > 12 ? `… 共 ${labels.length} 档` : '',
    }
  })

  const settingsDisabled = computed(() => !config.value || loading.value || generating.value)
  const generateDisabled = computed(() => !config.value || loading.value || generating.value)
  const generateBusy = computed(() => generating.value)
  const generateButtonText = computed(() => {
    if (generating.value) return '正在生成计划…'
    return result.value ? '重新生成拍摄计划' : '生成拍摄计划'
  })
  const downloadDisabled = computed(() => !result.value || stale.value || generating.value)
  const retryDisabled = computed(() => loading.value)

  const estimatePerFoodText = ref('—')
  const estimatePerFoodDetail = ref('等待设置条件')
  const estimateTotalText = ref('—')
  const estimateFormula = ref('每种食物：容器 × 配件 × 层位 × 分量规格 × 每种情况张数')
  const estimateHint = ref('添加食物名称后即可生成计划。')
  const estimateHintError = ref(false)

  const resultBadge = ref('尚未生成')
  const resultBadgeState = ref('')
  const resultDescription = ref('生成后可预览完整清单并下载 TXT。')
  const staleNoticeHidden = ref(true)
  const emptyPlanHidden = ref(false)
  const tableHidden = ref(true)
  const tableRange = ref('')
  const pageInfo = ref('')
  const previousDisabled = ref(true)
  const nextDisabled = ref(true)
  const visibleRows = ref<ShootingPlanRow[]>([])

  function formValues() {
    return {
      foodsText: foodNames.value,
      containers: [...selectedContainers.value],
      accessories: [...selectedAccessories.value],
      rackLevelMin: rackLevelMin.value,
      rackLevelMax: rackLevelMax.value,
      portionCount: portionCount.value,
      photosPerCase: photosPerCase.value,
      targetPerFood: targetPerFood.value,
    }
  }

  function showError(message: string): void {
    formError.value = message || ''
  }

  function friendlyError(error: unknown, fallback: string): string {
    if (error instanceof TypeError) return '无法连接服务器，请检查网络后重试。'
    if (error instanceof SyntaxError) return '服务器返回的内容无法解析，请稍后重试。'
    if (error instanceof ApiError) {
      const generic = `请求失败（HTTP ${error.status}）`
      if (!error.message || error.message === generic) return `${fallback}（HTTP ${error.status}）`
      return error.message
    }
    if (error instanceof Error && error.message) return error.message
    return fallback
  }

  function refreshEstimate(): void {
    if (!config.value) return
    try {
      const payload = readPlanPayload(formValues(), config.value)
      const estimate = estimatePlan(payload)
      estimatePerFoodText.value = formatPlanNumber(estimate.selected_per_food)
      estimatePerFoodDetail.value = estimate.sampled
        ? `从完整 ${formatPlanNumber(estimate.available_per_food)} 张中抽样`
        : '张 · 保留全部情况'
      estimateTotalText.value = formatPlanNumber(estimate.total_photos)
      estimateFormula.value = `每种食物全量：${payload.containers.length} 种容器 × ${payload.accessories.length} 种配件 × ${payload.rack_level_max - payload.rack_level_min + 1} 个层位 × ${payload.portion_count} 档规格 × ${formatPlanNumber(payload.photos_per_case)} 张 = ${formatPlanNumber(estimate.available_per_food)} 张`
      estimateHint.value = `${formatPlanNumber(estimate.food_count)} 种食物 × 每种 ${formatPlanNumber(estimate.selected_per_food)} 张 = 合计 ${formatPlanNumber(estimate.total_photos)} 张${estimate.sampled ? '，每种食物分别随机抽样。' : '。'}`
      estimateHintError.value = false
    } catch (error) {
      estimatePerFoodText.value = '—'
      estimatePerFoodDetail.value = '请完善拍摄条件'
      estimateTotalText.value = '—'
      estimateFormula.value = '每种食物：容器 × 配件 × 层位 × 分量规格 × 每种情况张数'
      estimateHint.value = error instanceof Error ? error.message : String(error)
      estimateHintError.value = true
    }
  }

  function markChanged(): void {
    revision.value += 1
    showError('')
    if (result.value) {
      stale.value = true
      staleNoticeHidden.value = false
      resultBadge.value = '待重新生成'
      resultBadgeState.value = 'stale'
    }
    refreshEstimate()
  }

  function renderPage(): void {
    if (!result.value) return
    const rows = result.value.rows
    const pages = Math.max(1, Math.ceil(rows.length / PLAN_PAGE_SIZE))
    page.value = Math.min(Math.max(page.value, 0), pages - 1)
    const start = page.value * PLAN_PAGE_SIZE
    visibleRows.value = rows.slice(start, start + PLAN_PAGE_SIZE)
    tableRange.value = `第 ${formatPlanNumber(start + 1)}–${formatPlanNumber(Math.min(start + PLAN_PAGE_SIZE, rows.length))} 行，共 ${formatPlanNumber(rows.length)} 行`
    pageInfo.value = `${page.value + 1} / ${pages}`
    previousDisabled.value = page.value === 0
    nextDisabled.value = page.value >= pages - 1
  }

  function goToPreviousPage(): void {
    page.value -= 1
    renderPage()
  }

  function goToNextPage(): void {
    page.value += 1
    renderPage()
  }

  function applyChoiceDefaults(previous: string[], options: string[]): string[] {
    const kept = previous.filter((value) => options.includes(value))
    return kept.length ? kept : (options.includes('无') ? ['无'] : [])
  }

  async function loadConfig(): Promise<void> {
    if (loading.value) return
    loading.value = true
    configErrorHidden.value = true
    configStatus.value = '正在加载拍摄选项…'
    configStatusState.value = 'loading'
    try {
      const next = await getShootingPlanConfig()
      if (!Array.isArray(next.containers) || !next.containers.length
        || !Array.isArray(next.accessories) || !next.accessories.length
        || !Array.isArray(next.rack_levels) || !next.rack_levels.length) {
        throw new Error('服务器返回的拍摄选项不完整，请重新加载。')
      }
      config.value = next
      selectedContainers.value = applyChoiceDefaults(selectedContainers.value, next.containers)
      selectedAccessories.value = applyChoiceDefaults(selectedAccessories.value, next.accessories)
      const levels = next.rack_levels.map(String)
      rackLevelMin.value = levels.includes(rackLevelMin.value) ? rackLevelMin.value : '1'
      rackLevelMax.value = levels.includes(rackLevelMax.value) ? rackLevelMax.value : '3'
      configStatus.value = '拍摄选项已就绪'
      configStatusState.value = 'ready'
      refreshEstimate()
    } catch (error) {
      configStatus.value = '拍摄选项加载失败'
      configStatusState.value = 'error'
      configErrorText.value = friendlyError(error, '无法连接服务器，请稍后重新加载。')
      configErrorHidden.value = false
    } finally {
      loading.value = false
    }
  }

  async function generatePlan(): Promise<void> {
    if (!config.value || generating.value) return
    let payload
    try {
      payload = readPlanPayload(formValues(), config.value)
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error))
      return
    }
    const requestRevision = revision.value
    generating.value = true
    showError('')
    try {
      const next = await createShootingPlan(payload)
      if (!Array.isArray(next.rows) || !next.summary || typeof next.text !== 'string') {
        throw new Error('服务器返回的拍摄计划不完整，请重新生成。')
      }
      result.value = next
      stale.value = revision.value !== requestRevision
      page.value = 0
      emptyPlanHidden.value = true
      tableHidden.value = false
      staleNoticeHidden.value = !stale.value
      resultBadge.value = stale.value ? '待重新生成' : next.summary.sampled ? '随机抽样完成' : '全量计划'
      resultBadgeState.value = stale.value ? 'stale' : 'ready'
      resultDescription.value = `${formatPlanNumber(next.summary.food_count)} 种食物 · 每种 ${formatPlanNumber(next.summary.selected_per_food)} 张 · 合计 ${formatPlanNumber(next.summary.total_photos)} 张 · ${formatPlanNumber(next.summary.total_rows)} 种情况`
      renderPage()
    } catch (error) {
      showError(friendlyError(error, '无法连接服务器，请稍后重新生成。'))
    } finally {
      generating.value = false
    }
  }

  function downloadPlan(): void {
    if (!result.value || stale.value || generating.value) return
    const blob = new Blob(['﻿', result.value.text], { type: 'text/plain;charset=utf-8' })
    const objectURL = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectURL
    link.download = planDownloadFileName()
    document.body.append(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectURL), 1000)
  }

  function toggleChoice(kind: 'containers' | 'accessories', value: string, checked: boolean): void {
    const target = kind === 'containers' ? selectedContainers : selectedAccessories
    const next = new Set(target.value)
    if (checked) next.add(value)
    else next.delete(value)
    target.value = [...next]
  }

  return {
    config,
    loading,
    generating,
    result,
    stale,
    foodNames,
    selectedContainers,
    selectedAccessories,
    rackLevelMin,
    rackLevelMax,
    portionCount,
    photosPerCase,
    targetPerFood,
    configStatus,
    configStatusState,
    configErrorText,
    configErrorHidden,
    formError,
    foodListCountText,
    estimateFoodsText,
    portionPreviewLabels,
    settingsDisabled,
    generateDisabled,
    generateBusy,
    generateButtonText,
    downloadDisabled,
    retryDisabled,
    estimatePerFoodText,
    estimatePerFoodDetail,
    estimateTotalText,
    estimateFormula,
    estimateHint,
    estimateHintError,
    resultBadge,
    resultBadgeState,
    resultDescription,
    staleNoticeHidden,
    emptyPlanHidden,
    tableHidden,
    tableRange,
    pageInfo,
    previousDisabled,
    nextDisabled,
    visibleRows,
    rackLevelLabel,
    formatPlanNumber,
    markChanged,
    loadConfig,
    generatePlan,
    downloadPlan,
    goToPreviousPage,
    goToNextPage,
    toggleChoice,
  }
})
