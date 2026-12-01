import { defineStore } from 'pinia'
import { getAnnotation, saveAnnotation as putAnnotation } from '@/api/annotation'
import { getConfig, getHealth } from '@/api/config'
import { API_ROOT, ApiError, parseDirectoryGeneration, setGenerationHooks } from '@/api/http'
import { imagePreviewPath, listImages } from '@/api/images'
import type { AnnotationDocument, AnnotationResponse, AnnotationValues, ImageListItem } from '@/api/types'
import type { FieldName } from '@/api/types'
import {
  carriedNames,
  createEmptyAnnotations,
  normaliseAnnotations,
  serialiseAnnotations,
  validateDraft,
  type AnnotationDraft,
} from '@/domain/annotations'
import { imageKey } from '@/domain/images'
import {
  scheduleSilentImageSync,
  setImageEventActions,
  startImageRealtimeSync,
  stopImageRealtimeSync,
} from '@/composables/useImageEvents'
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
      scheduleSilentImageSync({ delay: 0 })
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
    editor.clearValidationErrors()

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
        markDirectoryStale(health)
        return
      }
      session.setServiceStatus('online', '服务正常')
    } catch {
      session.setServiceStatus('offline', '服务异常')
    }
  }

  function dataDirFrom(detail: unknown): string {
    if (!detail || typeof detail !== 'object') return ''
    const record = detail as Record<string, unknown>
    if (typeof record.data_dir === 'string' && record.data_dir) return record.data_dir
    const nested = record.detail
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const dir = (nested as Record<string, unknown>).data_dir
      if (typeof dir === 'string') return dir
    }
    return ''
  }

  function markDirectoryStale(detail?: unknown): void {
    const wasStale = session.stale
    session.markStale(detail)
    stopImageRealtimeSync()
    const dialog = document.getElementById('dataDirectoryDialog')
    if (dialog instanceof HTMLDialogElement && dialog.open) {
      try {
        dialog.close()
      } catch {
        /* already closing */
      }
    }
    editor.setAnnotationState('error', '目录已切换')
    editor.setSaveState('error', '当前页面已过期，不会读取或保存到其他目录')
    editor.setBanner(
      'warning',
      '数据目录已在其他页面切换',
      '当前表单内容仍保留，但不能继续保存。请点击“切换文件夹”重新选择，或刷新页面。',
    )
    if (!wasStale) {
      const dataDir = dataDirFrom(detail)
      toasts.show(
        '当前页面已停止读写',
        dataDir ? `服务当前使用：${dataDir}` : '请重新选择文件夹或刷新页面。',
        'warning',
        9000,
      )
    }
  }

  async function initialise(): Promise<void> {
    setGenerationHooks({
      getDirectoryGeneration: () => session.directoryGeneration,
      markStale: (detail) => markDirectoryStale(detail),
    })
    setImageEventActions({
      clearCurrentImage,
      selectImage,
      loadPreview,
      markDirectoryStale,
    })
    applyDraft(createEmptyAnnotations(session.config), false)
    await loadConfig()
    await loadImages()
    startImageRealtimeSync()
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

  const FIELD_ORDER: FieldName[] = [
    'food_name',
    'food_count',
    'quality',
    'main_food_quality',
    'water_quality',
    'device_model',
    'container_type',
    'accessory_type',
    'rack_level',
    'food_size',
    'recipe_name',
  ]

  const FIELD_FOCUS_IDS: Record<FieldName, string> = {
    food_name: 'foodNameInput',
    recipe_name: 'recipeNameInput',
    food_count: 'foodCountInput',
    quality: 'qualityInput',
    main_food_quality: 'mainFoodQualityInput',
    water_quality: 'waterQualityInput',
    device_model: 'deviceModelSelect',
    container_type: 'containerChoices',
    accessory_type: 'accessoryChoices',
    rack_level: 'rackChoices',
    food_size: 'foodSizeInput',
  }

  function updateDirtyPresentation(): void {
    if (!editor.currentImage) return
    if (editor.dirty) {
      const statusTitle = editor.saving
        ? '保存中有新修改'
        : (editor.annotationInvalid
          ? '修复待保存'
          : (editor.annotationExists ? '修改待保存' : '新标注待保存'))
      const statusText = editor.saving
        ? '正在保存点击按钮时的版本；保存期间的新修改会保留在页面中，稍后需要再次保存。'
        : (editor.annotationInvalid
          ? '当前修复尚未写入 JSON，保存成功后才会替换异常标注。'
          : (editor.annotationExists
            ? '当前修改尚未写入 JSON，保存成功后才会更新已有标注。'
            : '当前内容尚未写入 JSON，保存成功后才算已标注。'))
      editor.setAnnotationState('draft', statusTitle)
      editor.setSaveState(
        editor.saving ? 'saving' : 'dirty',
        editor.saving
          ? '保存进行中；最新修改尚未包含在本次保存中'
          : (editor.annotationExists ? '已有未保存的修改' : '新标注尚未保存'),
      )
      editor.setBanner('draft', statusTitle, statusText)
    } else if (editor.annotationExists && !editor.annotationInvalid) {
      editor.setAnnotationState('saved', '已标注')
    }
  }

  function markDirty(): void {
    if (!editor.currentImage || editor.loadingAnnotation) return
    editor.editRevision += 1
    editor.dirty = true
    images.addDraft(currentImageKey())
    editor.clearValidationErrors()
    updateDirtyPresentation()
  }

  function updateField(name: keyof AnnotationDraft, value: string): void {
    const next = { ...editor.draft }
    if (name === 'device_model') {
      next.device_model = value || null
    } else if (name === 'container_type' || name === 'accessory_type' || name === 'rack_level') {
      return
    } else if (name === 'food_name' || name === 'recipe_name') {
      next[name] = value.trim()
    } else {
      next[name] = value.trim()
    }
    editor.draft = next
    markDirty()
  }

  function handleChoiceChange(field: 'container_type' | 'accessory_type' | 'rack_level', value: string, checked: boolean): void {
    const exclusive = field === 'accessory_type' ? ['无', '遮挡'] : ['无']
    let selected = [...editor.draft[field]]
    if (checked && exclusive.includes(value)) {
      selected = [value]
    } else if (checked) {
      selected = selected.filter((item) => !exclusive.includes(item))
      if (!selected.includes(value)) selected.push(value)
    } else {
      selected = selected.filter((item) => item !== value)
      if (!selected.length) selected = ['无']
    }
    editor.draft = { ...editor.draft, [field]: selected }
    markDirty()
  }

  function focusFirstInvalid(name: FieldName): void {
    const root = document.getElementById(FIELD_FOCUS_IDS[name])
    if (!root) return
    const target = root.matches('input, select, textarea, button')
      ? root
      : root.querySelector('input, select, button')
    const focusTarget = (target ?? root) as HTMLElement
    focusTarget.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (typeof focusTarget.focus === 'function') focusTarget.focus({ preventScroll: true })
  }

  function validateCurrentDraft(): boolean {
    editor.clearValidationErrors()
    const errors = validateDraft(editor.draft, session.options)
    const names = Object.keys(errors) as FieldName[]
    if (!names.length) return true
    editor.setValidationErrors(errors)
    const first = FIELD_ORDER.find((name) => errors[name]) ?? names[0]
    if (first) focusFirstInvalid(first)
    return false
  }

  function patchCurrentItem(patch: Partial<ImageListItem>): void {
    const key = currentImageKey()
    images.items = images.items.map((item) => (imageKey(item) === key ? { ...item, ...patch } : item))
    if (editor.currentImage && imageKey(editor.currentImage) === key) {
      editor.currentImage = { ...editor.currentImage, ...patch }
    }
  }

  function applyCarriedNames(
    names: { food_name: string; recipe_name: string },
    targetId: string,
  ): void {
    if (
      !editor.currentImage
      || imageKey(editor.currentImage) !== imageKey(targetId)
      || editor.loadingAnnotation
      || editor.annotationLoadFailed
      || editor.saving
    ) return
    const defaults = createEmptyAnnotations(session.config)
    const filled: string[] = []
    const kept: string[] = []
    const next = { ...editor.draft }
    for (const [field, label] of [
      ['food_name', '食物名称'],
      ['recipe_name', '菜谱名称'],
    ] as const) {
      const value = names[field]
      if (!value || value === defaults[field]) continue
      if (next[field] === defaults[field]) {
        next[field] = value
        filled.push(label)
      } else if (next[field] !== value) {
        kept.push(label)
      }
    }
    if (filled.length) {
      editor.draft = next
      markDirty()
      editor.setBanner(
        'draft',
        '已带入名称',
        `已从上一张带入${filled.join('和')}，核对其余属性后保存。`,
      )
    }
    if (kept.length) {
      toasts.show('保留已有名称', `这张已有${kept.join('和')}，未用上一张的值覆盖。`, 'info')
    }
  }

  async function saveAnnotation(moveNext = false, options?: { carryNames?: boolean }): Promise<boolean> {
    const guards = useGuardsStore()
    if (
      !editor.currentImage
      || editor.saving
      || editor.deleting
      || editor.imageStateUncertain
      || editor.loadingAnnotation
      || session.stale
    ) return false

    const carry = Boolean(moveNext && options?.carryNames)
    if (!editor.dirty && editor.annotationExists && !editor.annotationInvalid) {
      if (moveNext) {
        const names = carry ? carriedNames(editor.draft) : null
        const index = guards.currentFilteredIndex
        const target = index >= 0 ? images.filtered[index + 1] : undefined
        await moveRelative(1)
        if (names && target) applyCarriedNames(names, target.image_id)
      }
      return true
    }

    if (!validateCurrentDraft()) {
      toasts.show('标注尚未保存', '请先修正表单中标出的字段。', 'warning')
      return false
    }

    const imageId = editor.currentImage.image_id
    const sequence = editor.loadSequence
    const editRevisionAtStart = editor.editRevision
    const beforeSaveIndex = useGuardsStore().currentFilteredIndex
    const nextImageId =
      moveNext && beforeSaveIndex >= 0 && images.filtered[beforeSaveIndex + 1]
        ? images.filtered[beforeSaveIndex + 1]?.image_id
        : null
    const annotations = serialiseAnnotations(editor.draft)
    editor.saving = true
    images.listRevision += 1
    editor.setSaveState('saving', '正在保存 JSON…')
    editor.setBanner('info', '保存中', '正在写入 JSON，请稍候。')

    try {
      const result = await putAnnotation(imageId, {
        annotations,
        revision: editor.revision ?? '__missing__',
      })
      if (sequence !== editor.loadSequence) return false

      editor.revision = result.revision != null ? String(result.revision) : editor.revision
      editor.annotationExists = true
      editor.annotationInvalid = false
      const savedDocument = (result.annotation ?? (result as AnnotationResponse & { document?: AnnotationDocument }).document) ?? null
      const savedAnnotations: AnnotationValues | Record<string, unknown> =
        savedDocument && savedDocument.annotations ? savedDocument.annotations : annotations
      patchCurrentItem({
        annotation_exists: true,
        annotation_valid: true,
        annotations: savedAnnotations as AnnotationValues,
      })
      const editedWhileSaving = editor.editRevision !== editRevisionAtStart
      if (editedWhileSaving) {
        editor.dirty = true
        images.addDraft(currentImageKey())
        editor.setBanner(
          'warning',
          '本次保存成功，仍有新修改',
          '保存期间输入的新内容已保留在页面中，但尚未写入 JSON，请再次保存。',
        )
        editor.setAnnotationState('draft', '新修改待保存')
        editor.setSaveState('dirty', '本次保存成功；保存期间的新修改尚未保存')
      } else {
        images.clearDraft(currentImageKey())
        applyDraft(normaliseAnnotations(savedAnnotations as unknown as Partial<Record<string, unknown>>), false)
        editor.setBanner('success', '未修改', 'JSON 已保存，当前没有未保存修改。')
        editor.setAnnotationState('saved', '已标注')
        editor.setSaveState('saved', 'JSON 已保存到图像同目录')
      }
      images.recalculateCounts()
      toasts.show(
        editedWhileSaving ? '已保存较早版本' : '保存成功',
        editedWhileSaving
          ? '保存期间的新修改仍在页面中，请再次保存。'
          : String(editor.currentImage.name || imageId),
        editedWhileSaving ? 'warning' : 'success',
        editedWhileSaving ? 6500 : undefined,
      )

      if (moveNext && nextImageId != null && !editedWhileSaving) {
        editor.saving = false
        if (images.filtered.some((item) => imageKey(item) === imageKey(nextImageId))) {
          await selectImage(nextImageId, { skipPrompt: true })
          if (carry) applyCarriedNames(carriedNames(savedAnnotations as unknown as Partial<Record<string, unknown>>), nextImageId)
        }
      }
      return true
    } catch (error) {
      if (sequence !== editor.loadSequence) return false
      if (isDirectoryChangedError(error)) return false
      const conflict = error instanceof ApiError && error.status === 409
      editor.setSaveState('error', conflict ? '文件已发生变化，请重新加载后再保存' : '保存失败，修改仍保留在页面中')
      editor.setBanner(
        'error',
        conflict ? '保存冲突' : '保存失败',
        conflict ? '同名 JSON 已被其他操作更新。请切换图片后重新进入，核对最新标注。' : errorMessage(error),
      )
      toasts.show(conflict ? '保存冲突' : '保存失败', errorMessage(error), 'error', 8500)
      return false
    } finally {
      editor.saving = false
      images.listRevision += 1
    }
  }

  function deleteCurrentImage(): void {
    // Deletion is implemented in M5.
  }

  setImageEventActions({
    clearCurrentImage,
    selectImage,
    loadPreview,
    markDirectoryStale,
  })

  return {
    initialise,
    markDirectoryStale,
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
    updateField,
    handleChoiceChange,
    markDirty,
    saveAnnotation,
    applyCarriedNames,
    deleteCurrentImage,
  }
})

