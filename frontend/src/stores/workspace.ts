import { defineStore } from 'pinia'
import { getAnnotation } from '@/api/annotation'
import { getConfig, getHealth } from '@/api/config'
import { API_ROOT, ApiError, parseDirectoryGeneration, setGenerationHooks } from '@/api/http'
import { imagePreviewPath, listImages } from '@/api/images'
import type { AnnotationDocument, AnnotationResponse, ImageListItem } from '@/api/types'
import { createEmptyAnnotations, normaliseAnnotations, type AnnotationDraft } from '@/domain/annotations'
import { imageKey } from '@/domain/images'
import { changeZoom, fitImage } from '@/composables/useZoom'
import { useEditorStore } from './editor'
import { useGuardsStore } from './guards'
import { normaliseImageItems, useImagesStore } from './images'
import { useSessionStore } from './session'
import { useToastsStore } from './toasts'

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function isDirectoryChangedError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'data_directory_changed'
}

function annotationPayload(raw: AnnotationResponse | Record<string, unknown>): {
  exists: boolean
  revision: string | null
  annotations: Record<string, unknown>
} {
  const record = raw as Record<string, unknown>
  const exists = Boolean(record.exists)
  const revision = record.revision == null ? null : String(record.revision)
  const document = (record.document ?? record.annotation ?? {}) as AnnotationDocument | Record<string, unknown>
  const annotations = ((document as { annotations?: Record<string, unknown> }).annotations
    ?? (record.annotations as Record<string, unknown> | undefined)
    ?? {}) as Record<string, unknown>
  return { exists, revision, annotations }
}

function errorDetail(error: ApiError): Record<string, unknown> | null {
  if (error.detail && typeof error.detail === 'object' && !Array.isArray(error.detail)) {
    return error.detail as Record<string, unknown>
  }
  return null
}

export const useWorkspaceStore = defineStore('workspace', () => {
  const session = useSessionStore()
  const images = useImagesStore()
  const editor = useEditorStore()
  const toasts = useToastsStore()

  function clearPreviewRetryTimer(): void {
    if (editor.previewRetryTimer != null) {
      window.clearTimeout(editor.previewRetryTimer)
      editor.previewRetryTimer = null
    }
  }

  function currentImageKey(): string {
    return imageKey(editor.currentImage)
  }

  function applyDraft(next: AnnotationDraft, dirty: boolean): void {
    editor.setDraft(next, dirty)
    if (dirty && editor.currentImage) {
      images.addDraft(currentImageKey())
    }
  }

  function loadPreview(image: ImageListItem, retry = false): void {
    clearPreviewRetryTimer()
    if (!retry) editor.previewRetries = 0
    editor.emptyViewHidden = true
    editor.imageErrorHidden = true
    editor.viewerLoadingHidden = false
    editor.previewHidden = true
    editor.previewAlt = String(image.name || '待标注图像')
    editor.zoomToolbarHidden = true
    const expectedId = imageKey(image)
    editor.previewImageId = expectedId
    const cacheKey = { modified_at: image.modified_at || '', size: image.size || 0 }
    const retryCount = retry ? editor.previewRetries : undefined
    editor.previewSrc = `${API_ROOT}${imagePreviewPath(image.image_id, cacheKey, retryCount)}`
  }

  function handlePreviewLoad(): void {
    if (!editor.currentImage || editor.previewImageId !== currentImageKey()) return
    clearPreviewRetryTimer()
    editor.viewerLoadingHidden = true
    editor.imageErrorHidden = true
    editor.previewHidden = false
    editor.zoomToolbarHidden = false
    fitImage()
  }

  function handlePreviewError(): void {
    if (!editor.currentImage || editor.previewImageId !== currentImageKey() || editor.deleting) return
    if (!session.stale && editor.previewRetries < 3) {
      editor.previewRetries += 1
      const imageId = currentImageKey()
      const retries = editor.previewRetries
      editor.previewRetryTimer = window.setTimeout(() => {
        editor.previewRetryTimer = null
        if (currentImageKey() === imageId && !session.stale && editor.currentImage) {
          loadPreview(editor.currentImage, true)
        }
      }, 300 * retries)
      return
    }
    editor.viewerLoadingHidden = true
    editor.previewHidden = true
    editor.zoomToolbarHidden = true
    editor.imageErrorHidden = false
    if (session.stale) return
    toasts.show(
      '图像加载失败',
      String((editor.currentImage && editor.currentImage.name) || '请检查文件'),
      'error',
    )
  }

  function clearCurrentImage(): void {
    editor.loadSequence += 1
    clearPreviewRetryTimer()
    if (editor.currentImage) images.clearDraft(currentImageKey())
    editor.currentImage = null
    editor.annotationExists = false
    editor.annotationInvalid = false
    editor.revision = null
    editor.loadingAnnotation = false
    editor.imageStateUncertain = false
    editor.annotationLoadFailed = false
    editor.currentFileName = '尚未选择图像'
    editor.currentFileTitle = ''
    editor.previewHidden = true
    editor.previewImageId = ''
    editor.previewSrc = ''
    editor.viewerLoadingHidden = true
    editor.imageErrorHidden = true
    editor.zoomToolbarHidden = true
    editor.emptyViewHidden = false
    applyDraft(createEmptyAnnotations(session.config), false)
    editor.setBanner('info', '等待选择', '选择图像后开始标注；新照片写入完成后会自动出现。')
    editor.setAnnotationState('idle', '等待选择')
    editor.setSaveState('', '选择图像后开始标注')
  }

  async function selectImage(id: string, options?: { skipPrompt?: boolean }): Promise<void> {
    const guards = useGuardsStore()
    if (!guards.canSelectImage) return
    const nextImage = images.items.find((item) => imageKey(item) === imageKey(id))
    if (!nextImage) return
    if (editor.currentImage && imageKey(editor.currentImage) === imageKey(id)) return
    if (!options?.skipPrompt && editor.dirty) {
      const leave = window.confirm('当前标注尚未保存。要放弃修改并切换图像吗？')
      if (!leave) return
      if (editor.currentImage) images.clearDraft(currentImageKey())
    }

    const sequence = (editor.loadSequence += 1)
    editor.currentImage = nextImage
    editor.hasSelectedImage = true
    editor.annotationExists = Boolean(nextImage.annotation_exists)
    editor.annotationInvalid = Boolean(nextImage.annotation_exists && nextImage.annotation_valid === false)
    editor.revision = null
    editor.dirty = false
    editor.editRevision = 0
    editor.imageStateUncertain = false
    editor.loadingAnnotation = true
    editor.annotationLoadFailed = false
    applyDraft(createEmptyAnnotations(session.config), false)

    editor.setBanner('info', '正在读取', '正在加载图像及同名 JSON 标注。')
    editor.setAnnotationState('idle', '读取中')
    editor.setSaveState('', '正在读取标注…')
    editor.currentFileName = String(nextImage.name || nextImage.image_id)
    editor.currentFileTitle = String(nextImage.name || nextImage.image_id)
    loadPreview(nextImage)

    try {
      const payload = await getAnnotation(nextImage.image_id)
      if (sequence !== editor.loadSequence) return
      const loaded = annotationPayload(payload)
      editor.annotationExists = loaded.exists
      editor.revision = loaded.revision
      if (loaded.exists) {
        applyDraft(normaliseAnnotations(loaded.annotations), false)
        editor.annotationInvalid = false
        editor.setAnnotationState('saved', '已标注')
        editor.setSaveState('saved', '已加载同名 JSON 标注')
        editor.setBanner('info', '未修改', '当前标注与已保存 JSON 一致。')
      } else {
        editor.annotationInvalid = false
        applyDraft(createEmptyAnnotations(session.config), false)
        editor.setAnnotationState('unlabeled', '未标注')
        editor.setSaveState('', '尚未保存标注')
        editor.setBanner('unlabeled', '未标注', '填写并核对各项属性后保存。')
      }
    } catch (error) {
      if (sequence !== editor.loadSequence) return
      if (isDirectoryChangedError(error)) return
      const isInvalid = Boolean(nextImage.annotation_exists) || (error instanceof ApiError && error.status === 422)
      editor.annotationLoadFailed = true
      editor.annotationExists = isInvalid
      editor.annotationInvalid = isInvalid
      const detail = error instanceof ApiError ? errorDetail(error) : null
      editor.revision =
        isInvalid && detail && detail.current_revision != null ? String(detail.current_revision) : null
      applyDraft(createEmptyAnnotations(session.config), false)
      editor.setAnnotationState('error', isInvalid ? 'JSON 异常' : '读取失败')
      editor.setSaveState('error', '标注读取失败，可修正后尝试保存')
      const message = errorMessage(error)
      editor.setBanner(
        'error',
        isInvalid ? '标注文件无法解析' : '标注读取失败',
        `${message}${isInvalid ? '；请核对并修复已有 JSON。' : ''}`,
      )
      toasts.show('标注读取失败', message, 'error', 7500)
    } finally {
      if (sequence === editor.loadSequence) {
        editor.loadingAnnotation = false
      }
    }
  }

  async function moveRelative(direction: number, options?: { skipPrompt?: boolean }): Promise<void> {
    const guards = useGuardsStore()
    if (!guards.canMoveRelative) return
    const index = guards.currentFilteredIndex
    const target = images.filtered[index + direction]
    if (!target) return
    await selectImage(target.image_id, options)
  }

  async function loadConfig(): Promise<void> {
    try {
      const config = await getConfig()
      session.applyConfig(config)
      const raw = (config ?? {}) as unknown as Record<string, unknown>
      const root = String(raw.image_root || raw.root || raw.image_dir || raw.data_dir || '10-temp_label')
      session.setRootPath(root)
    } catch (error) {
      session.useFallbackOptions()
      if (!session.rootPath) session.setRootPath('10-temp_label')
      toasts.show('配置读取失败', `${errorMessage(error)}；已使用内置枚举。`, 'warning', 6500)
    }
  }

  async function loadImages(): Promise<boolean> {
    images.listLoading = true
    try {
      const payload = await listImages()
      images.setItems(normaliseImageItems(payload))
      images.applySummary(payload.summary)
      session.setServiceStatus('online', '服务正常')
      images.listLoading = false
      return true
    } catch (error) {
      if (isDirectoryChangedError(error)) {
        images.listLoading = false
        return false
      }
      images.setItems([])
      images.listLoading = false
      session.setServiceStatus('offline', '无法连接')
      toasts.show('图像列表读取失败', errorMessage(error), 'error', 8000)
      return false
    }
  }

  async function checkHealth(): Promise<void> {
    try {
      const health = await getHealth()
      const currentGeneration = parseDirectoryGeneration(health)
      if (
        session.directoryGeneration != null
        && currentGeneration != null
        && currentGeneration !== session.directoryGeneration
      ) {
        return
      }
      session.setServiceStatus('online', '服务正常')
    } catch {
      session.setServiceStatus('offline', '服务异常')
    }
  }

  async function initialise(): Promise<void> {
    setGenerationHooks({
      getDirectoryGeneration: () => session.directoryGeneration,
      markStale: (detail) => session.markStale(detail),
    })
    applyDraft(createEmptyAnnotations(session.config), false)
    await loadConfig()
    await loadImages()
    void checkHealth()
  }

  function setSearch(value: string): void {
    images.search = value
  }

  function setStatusFilter(value: string): void {
    images.statusFilter = value as typeof images.statusFilter
  }

  function zoomIn(): void {
    changeZoom(1.2)
  }

  function zoomOut(): void {
    changeZoom(1 / 1.2)
  }

  function fitPreview(): void {
    fitImage()
  }

  function saveAnnotation(_moveNext?: boolean, _options?: { carryNames?: boolean }): void {
    // Saving is implemented in M3.
  }

  function deleteCurrentImage(): void {
    // Deletion is implemented in M5.
  }

  return {
    initialise,
    loadConfig,
    loadImages,
    checkHealth,
    selectImage,
    moveRelative,
    loadPreview,
    handlePreviewLoad,
    handlePreviewError,
    clearPreviewRetryTimer,
    clearCurrentImage,
    setSearch,
    setStatusFilter,
    zoomIn,
    zoomOut,
    fitPreview,
    saveAnnotation,
    deleteCurrentImage,
  }
})

