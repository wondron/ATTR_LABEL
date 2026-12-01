import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { ConfigResponse, DownloadLimits } from '@/api/types'
import { parseDirectoryGeneration } from '@/api/http'
import { cloneOptions, DEFAULT_OPTIONS, resolveFieldOptions, type FieldOptions } from '@/domain/fields'
import { formatRootLabel } from '@/domain/format'

export const DEFAULT_DOWNLOAD_LIMITS: DownloadLimits = {
  max_images: 2000,
  max_bytes: 2 * 1024 ** 3,
}

export type ServiceStatusMode = '' | 'online' | 'offline'

export const useSessionStore = defineStore('session', () => {
  const config = ref<ConfigResponse | null>(null)
  const options = ref<FieldOptions>(cloneOptions(DEFAULT_OPTIONS))
  const directoryGeneration = ref<number | null>(null)
  const stale = ref(false)
  const serviceMode = ref<ServiceStatusMode>('')
  const serviceText = ref('连接中')
  const rootPath = ref('')
  const rootPathText = ref('正在连接数据目录…')
  const rootPathTitle = ref('')

  function setServiceStatus(mode: ServiceStatusMode, text: string): void {
    serviceMode.value = mode
    serviceText.value = text
  }

  function setRootPath(path: string): void {
    const label = formatRootLabel(path)
    rootPath.value = path
    rootPathText.value = label.text
    rootPathTitle.value = label.title
  }

  function applyConfig(next: ConfigResponse | Record<string, unknown> | null): void {
    config.value = (next ?? null) as ConfigResponse | null
    directoryGeneration.value = parseDirectoryGeneration(next)
    stale.value = false
    options.value = resolveFieldOptions(config.value)
  }

  function useFallbackOptions(): void {
    options.value = cloneOptions(DEFAULT_OPTIONS)
  }

  function markStale(_detail?: unknown): void {
    stale.value = true
  }

  const downloadLimits = computed<DownloadLimits>(() => {
    const raw = config.value?.download_limits
    const maxImages = Number(raw?.max_images)
    const maxBytes = Number(raw?.max_bytes)
    return {
      max_images: Number.isFinite(maxImages) && maxImages > 0 ? maxImages : DEFAULT_DOWNLOAD_LIMITS.max_images,
      max_bytes: Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_DOWNLOAD_LIMITS.max_bytes,
    }
  })

  return {
    config,
    options,
    directoryGeneration,
    stale,
    serviceMode,
    serviceText,
    rootPath,
    rootPathText,
    rootPathTitle,
    setServiceStatus,
    setRootPath,
    applyConfig,
    useFallbackOptions,
    markStale,
    downloadLimits,
  }
})
