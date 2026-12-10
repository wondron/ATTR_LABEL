import { defineStore } from 'pinia'
import { deleteImage, getAnnotation, saveAnnotation as putAnnotation } from '@/api/annotation'
import { getConfig, getHealth } from '@/api/config'
import { listDataDirectories, selectDataDirectory } from '@/api/directories'
import { exportAnnotatedData } from '@/api/exportArchive'
import { downloadImageArchive, downloadImageFile } from '@/api/imageDownload'
import { API_ROOT, ApiError, parseDirectoryGeneration, setGenerationHooks } from '@/api/http'
import { imagePreviewPath, listImages } from '@/api/images'
import { postStatistics } from '@/api/statistics'
import type { AnnotationDocument, AnnotationResponse, AnnotationValues, DirectoryListing, ImageListItem, StatisticsResponse } from '@/api/types'
import type { FieldName } from '@/api/types'
import {
  createEmptyAnnotations,
  normaliseAnnotations,
  serialiseAnnotations,
  validateDraft,
  type AnnotationDraft,
} from '@/domain/annotations'
import { carriedText, carriedTitle, keptText, keptTitle, planCarry } from '@/domain/carry'
import { recipeIngredientsAlertText, recipeIngredientsError } from '@/domain/ingredients'
import {
  annotationFilterDefinitions,
  listFilteredImages,
  VALUELESS_FILTER_MODES,
  type AnnotationFilters,
  type FilterMode,
} from '@/domain/filters'
import { fileNameFromImageId, saveBlob } from '@/domain/blob'
import { folderNameFromPath, formatBytes, formatPercentage, isAbsoluteServerPath, parseContentDisposition } from '@/domain/format'
import { imageKey, mergeImageItems } from '@/domain/images'
import {
  scheduleSilentImageSync,
  setImageEventActions,
  startImageRealtimeSync,
  stopImageRealtimeSync,
} from '@/composables/useImageEvents'
import { changeZoom, fitImage } from '@/composables/useZoom'
import { useCarrySettingsStore } from './carrySettings'
import { useDirectoryBrowserStore } from './directoryBrowser'
import { useDownloadsStore } from './downloads'
import { useEditorStore } from './editor'
import { useGuardsStore } from './guards'
import { normaliseImageItems, useImagesStore } from './images'
import { useSelectionStore } from './selection'
import { useSessionStore } from './session'
import { useStatisticsStore } from './statistics'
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

const ABSOLUTE_PATH_HINT = '请输入服务器上的绝对路径，例如 /data/label 或 D:\\label。'

/** 同一个错误的食材列表在这段时间内只弹一次窗（离开输入框后紧接着点保存时）。 */
const INGREDIENTS_ALERT_DEDUPE_MS = 1500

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
    useSelectionStore().clear()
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
    applyDraft(createEmptyAnnotations(session.config), false)
    await loadConfig()
    await loadImages()
    startImageRealtimeSync()
    void checkHealth()
  }

  function setSearch(value: string): void {
    images.search = value
    onListScopeChanged()
  }

  function setStatusFilter(value: string): void {
    images.statusFilter = value as typeof images.statusFilter
    onListScopeChanged()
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
    'recipe_ingredients',
    'data_type',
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
    recipe_ingredients: 'recipeIngredientsInput',
    data_type: 'dataTypeChoices',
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
    } else if (name === 'recipe_ingredients') {
      // 保留输入框中的原文，输入时光标不会跳动；保存时再统一空格
      next.recipe_ingredients = value
    } else if (name === 'data_type') {
      next.data_type = value
    } else {
      next[name] = value.trim()
    }
    editor.draft = next
    markDirty()
  }

  function handleChoiceChange(field: 'container_type' | 'accessory_type' | 'rack_level', value: string, checked: boolean): void {
    // 只有“无”与其他选项互斥；附件的“遮挡”可以和看得清的附件同时选（见 DECISIONS.md）
    let selected = [...editor.draft[field]]
    if (checked && value === '无') {
      selected = ['无']
    } else if (checked) {
      selected = selected.filter((item) => item !== '无')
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

  let lastIngredientsAlert: { value: string; at: number } | null = null

  /** 菜谱食材列表不符合要求时弹窗提醒；同一内容刚提醒过就不再弹。 */
  function alertRecipeIngredients(value: string): void {
    const now = Date.now()
    if (
      lastIngredientsAlert
      && lastIngredientsAlert.value === value
      && now - lastIngredientsAlert.at < INGREDIENTS_ALERT_DEDUPE_MS
    ) return
    window.alert(recipeIngredientsAlertText(value))
    // 弹窗会一直等到点确定，从关闭时算起
    lastIngredientsAlert = { value, at: Date.now() }
  }

  /** 离开菜谱食材列表输入框时检查，不符合要求时标出并弹窗。 */
  function checkRecipeIngredients(): boolean {
    if (!editor.currentImage || editor.loadingAnnotation) return true
    const value = editor.draft.recipe_ingredients
    const message = recipeIngredientsError(value)
    if (!message) return true
    editor.setValidationErrors({ ...editor.fieldErrors, recipe_ingredients: message })
    alertRecipeIngredients(value)
    return false
  }

  function validateCurrentDraft(): boolean {
    editor.clearValidationErrors()
    const errors = validateDraft(editor.draft, session.options)
    const names = Object.keys(errors) as FieldName[]
    if (!names.length) return true
    editor.setValidationErrors(errors)
    const first = FIELD_ORDER.find((name) => errors[name]) ?? names[0]
    if (first) focusFirstInvalid(first)
    if (errors.recipe_ingredients) alertRecipeIngredients(editor.draft.recipe_ingredients)
    return false
  }

  function patchCurrentItem(patch: Partial<ImageListItem>): void {
    const key = currentImageKey()
    images.items = images.items.map((item) => (imageKey(item) === key ? { ...item, ...patch } : item))
    if (editor.currentImage && imageKey(editor.currentImage) === key) {
      editor.currentImage = { ...editor.currentImage, ...patch }
    }
  }

  /**
   * 把上一张的属性带入刚进入的这一张。带入哪些属性由本机设置决定（见 stores/carrySettings.ts），
   * 只填入这一张还是默认值的属性，已有不同的值时保留并提示。
   */
  function applyCarriedValues(source: AnnotationDraft, fields: readonly FieldName[], targetId: string): void {
    if (
      !fields.length
      || !editor.currentImage
      || imageKey(editor.currentImage) !== imageKey(targetId)
      || editor.loadingAnnotation
      || editor.annotationLoadFailed
      || editor.saving
    ) return
    const defaults = createEmptyAnnotations(session.config)
    const plan = planCarry(source, editor.draft, defaults, fields)
    if (plan.filled.length) {
      editor.draft = plan.next
      markDirty()
      editor.setBanner('draft', carriedTitle(plan.filled), carriedText(plan.filled))
    }
    if (plan.kept.length) {
      toasts.show(keptTitle(plan.kept), keptText(plan.kept), 'info')
    }
  }

  async function saveAnnotation(moveNext = false, options?: { carry?: boolean }): Promise<boolean> {
    const guards = useGuardsStore()
    if (
      !editor.currentImage
      || editor.saving
      || editor.deleting
      || editor.imageStateUncertain
      || editor.loadingAnnotation
      || useDirectoryBrowserStore().switchingFolder
      || session.stale
    ) return false

    const carry = Boolean(moveNext && options?.carry)
    // 点击时的设置为准，保存期间改了设置不影响这一次
    const carryFields = carry ? [...useCarrySettingsStore().fields] : []
    if (!editor.dirty && editor.annotationExists && !editor.annotationInvalid) {
      if (moveNext) {
        const source = carry ? normaliseAnnotations(editor.draft) : null
        const index = guards.currentFilteredIndex
        const target = index >= 0 ? images.filtered[index + 1] : undefined
        await moveRelative(1)
        if (source && target) applyCarriedValues(source, carryFields, target.image_id)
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
          if (carry) {
            const source = normaliseAnnotations(savedAnnotations as unknown as Partial<Record<string, unknown>>)
            applyCarriedValues(source, carryFields, nextImageId)
          }
        }
      }
      if (Object.keys(images.annotationFilters).length && !editedWhileSaving) {
        editor.saving = false
        await reconcileFilteredSelection(beforeSaveIndex)
      }
      if (useStatisticsStore().open) void loadStatistics()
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


  function canDiscardCurrentChanges(): boolean {
    if (!editor.dirty) return true
    const leave = window.confirm('当前标注尚未保存。要放弃修改并切换图像吗？')
    if (leave && editor.currentImage) images.clearDraft(currentImageKey())
    return leave
  }

  function onListScopeChanged(): void {
    if (Object.keys(images.annotationFilters).length) void reconcileFilteredSelection()
    if (useStatisticsStore().open) void loadStatistics()
  }

  function dialogElement(id: string): HTMLDialogElement | null {
    const node = document.getElementById(id)
    return node instanceof HTMLDialogElement ? node : null
  }

  function setDialogOpenClass(): void {
    const open = ['annotationFilterDialog', 'statisticsDialog', 'dataDirectoryDialog', 'carrySettingsDialog'].some((id) => {
      const dialog = dialogElement(id)
      return Boolean(dialog?.open)
    })
    document.body.classList.toggle('dialog-open', open)
  }

  function deletionOutcome(value: unknown): Record<string, unknown> | null {
    if (value instanceof ApiError) return deletionOutcome(value.detail)
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    if (typeof record.image_exists === 'boolean') return record
    if (record.detail && typeof record.detail === 'object' && !Array.isArray(record.detail)) {
      return deletionOutcome(record.detail)
    }
    return record
  }

  function applyDeletedImageState(imageId: string, outcome: unknown): void {
    const result = deletionOutcome(outcome)
    if (!result || typeof result.image_exists !== 'boolean') return
    editor.imageStateUncertain = false
    const targetKey = imageKey(imageId)
    if (!result.image_exists) {
      if (currentImageKey() === targetKey) clearCurrentImage()
      images.items = images.items.filter((item) => imageKey(item) !== targetKey)
      images.clearDraft(targetKey)
    } else if (typeof result.annotation_exists === 'boolean') {
      images.items = images.items.map((item) => {
        if (imageKey(item) !== targetKey) return item
        const next = { ...item, annotation_exists: result.annotation_exists as boolean }
        if (!result.annotation_exists) {
          next.annotation_valid = null
          next.annotations = null
          next.revision = '__missing__'
        }
        return next
      })
      if (currentImageKey() === targetKey) {
        const hadAnnotation = editor.annotationExists
        editor.annotationExists = Boolean(result.annotation_exists)
        if (!result.annotation_exists) {
          editor.annotationInvalid = false
          editor.revision = '__missing__'
          if (hadAnnotation || editor.dirty) markDirty()
          else {
            editor.setAnnotationState('unlabeled', '未标注')
            editor.setSaveState('', '尚未保存标注')
          }
        }
        const current = images.items.find((item) => imageKey(item) === targetKey)
        if (current) editor.currentImage = current
      }
    }
    images.recalculateCounts()
  }

  async function deleteCurrentImage(): Promise<void> {
    const downloads = useDownloadsStore()
    if (
      !editor.currentImage
      || editor.deleting
      || downloads.downloading
      || editor.saving
      || editor.loadingAnnotation
      || useDirectoryBrowserStore().switchingFolder
      || session.stale
      || editor.imageStateUncertain
    ) return
    const imageId = currentImageKey()
    const imageName = String(editor.currentImage.name || imageId)
    const confirmText = `删除照片：${imageName}\n\n将从磁盘永久删除原图及对应标注文件，无法恢复${editor.dirty ? '\n当前未保存的标注也会丢失。' : ''}\n\n确认删除吗？`
    if (!window.confirm(confirmText)) return

    const generation = session.directoryGeneration
    const guards = useGuardsStore()
    const index = guards.currentFilteredIndex
    const nextIds = images.filtered.slice(index + 1).map((item) => imageKey(item))
    editor.deleting = true
    images.listRevision += 1
    let deletionError: unknown = null
    let outcome: unknown = null
    try {
      try {
        outcome = await deleteImage(imageId)
      } catch (error) {
        deletionError = error
        outcome = deletionOutcome(error)
        if (isDirectoryChangedError(error)) {
          markDirectoryStale(error instanceof ApiError ? error.detail : error)
          return
        }
      }
      if (generation !== session.directoryGeneration || session.stale) return
      applyDeletedImageState(imageId, outcome)
      try {
        const payload = await listImages()
        if (generation !== session.directoryGeneration || session.stale) return
        const incoming = normaliseImageItems(payload)
        const remaining = incoming.find((item) => imageKey(item) === imageId)
        if (!remaining && deletionOutcome(outcome)?.image_exists !== true && currentImageKey() === imageId) {
          clearCurrentImage()
        }
        const mergedCurrent = editor.currentImage
        const merged = mergeImageItems({
          previousItems: images.items,
          incomingItems: incoming,
          currentImage: mergedCurrent,
          hasAttributeFilters: Object.keys(images.annotationFilters).length > 0,
          dirty: editor.dirty,
          draftImageIds: images.draftImageIds,
        })
        images.items = merged.items
        images.draftImageIds = merged.draftImageIds
        if (merged.currentCleared) clearCurrentImage()
        else if (merged.currentImage) editor.currentImage = merged.currentImage
        if (remaining) {
          applyDeletedImageState(imageId, {
            image_exists: true,
            annotation_exists: remaining.annotation_exists,
          })
        }
        editor.imageStateUncertain = false
        images.applySummary(payload.summary)
      } catch (error) {
        if (isDirectoryChangedError(error)) {
          markDirectoryStale(error instanceof ApiError ? error.detail : error)
          return
        }
        if (typeof deletionOutcome(outcome)?.image_exists !== 'boolean') editor.imageStateUncertain = true
        toasts.show('列表同步失败', `${errorMessage(error)}；恢复连接后将自动核对磁盘状态。`, 'warning', 8500)
      }
      if (deletionError) {
        toasts.show('删除失败', errorMessage(deletionError), 'error', 10000)
        if (editor.currentImage) editor.setBanner('error', '删除失败', errorMessage(deletionError))
      } else {
        toasts.show('已永久删除', imageName, 'success')
      }
    } finally {
      editor.deleting = false
      images.listRevision += 1
      images.recalculateCounts()
      if (generation === session.directoryGeneration && !session.stale) {
        if (!editor.currentImage && images.filtered.length) {
          const nextId = nextIds.find((id) => images.filtered.some((item) => imageKey(item) === id))
          const fallback = images.filtered[Math.max(0, Math.min(index, images.filtered.length - 1))]
          await selectImage(nextId || fallback?.image_id || '', { skipPrompt: true })
        }
        scheduleSilentImageSync({ delay: 0, autoSelectFirst: true })
        if (useStatisticsStore().open) void loadStatistics()
      }
    }
  }

  function setFolderSwitchBusy(busy: boolean): void {
    useDirectoryBrowserStore().switchingFolder = busy
  }

  function normaliseDirectoryItem(item: unknown): { name: string; path: string } | null {
    if (typeof item === 'string') {
      const path = item.trim()
      if (!path) return null
      return { name: folderNameFromPath(path, path), path }
    }
    if (!item || typeof item !== 'object') return null
    const record = item as Record<string, unknown>
    const path = String(record.path || record.full_path || record.data_dir || '').trim()
    if (!path) return null
    const name = String(record.name || record.label || '').trim()
      || folderNameFromPath(path, path)
    return { name, path }
  }

  function selectBrowsedDirectory(path: string): void {
    const directoryBrowser = useDirectoryBrowserStore()
    const selectedPath = String(path || '').trim()
    if (!selectedPath) return
    directoryBrowser.selectedPath = selectedPath
    directoryBrowser.selectedText = selectedPath
    directoryBrowser.pathInput = selectedPath
    directoryBrowser.errorText = ''
  }

  function onDirectoryPathInput(value: string): void {
    const directoryBrowser = useDirectoryBrowserStore()
    directoryBrowser.pathInput = value
    if (value.trim() === directoryBrowser.selectedPath) return
    directoryBrowser.selectedPath = ''
    directoryBrowser.selectedText = '请转到该地址后选择'
    directoryBrowser.errorText = ''
  }

  async function browseDataDirectories(path: string | null): Promise<void> {
    const directoryBrowser = useDirectoryBrowserStore()
    if (directoryBrowser.switchingFolder || directoryBrowser.browsingFolder) return
    const requestedPath = path == null ? '' : String(path).trim()
    if (requestedPath && !isAbsoluteServerPath(requestedPath)) {
      directoryBrowser.errorText = ABSOLUTE_PATH_HINT
      return
    }
    const sequence = (directoryBrowser.browseSequence += 1)
    directoryBrowser.errorText = ''
    directoryBrowser.browsingFolder = true
    try {
      const result = await listDataDirectories(requestedPath || undefined, directoryBrowser.switchGeneration)
      if (sequence !== directoryBrowser.browseSequence || !dialogElement('dataDirectoryDialog')?.open) return
      const generation = parseDirectoryGeneration(result)
      if (generation != null) directoryBrowser.switchGeneration = generation
      const mode = result && result.mode === 'roots' ? 'roots' : 'directory'
      const raw = result as DirectoryListing & Record<string, unknown>
      const currentPath = String(raw.current_path || raw.browse_path || raw.path || '').trim()
      const parentPathValue = raw.parent_path ?? raw.parent
      const parentPath = parentPathValue == null ? null : String(parentPathValue)
      const rawDirectories = Array.isArray(raw.directories)
        ? raw.directories
        : (Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.roots) ? raw.roots : []))
      directoryBrowser.browseMode = mode
      directoryBrowser.browsePath = currentPath
      directoryBrowser.browseParentPath = parentPath
      directoryBrowser.selectedPath = mode === 'directory' ? currentPath : ''
      directoryBrowser.pathInput = currentPath
      directoryBrowser.browseText = currentPath || '可用位置'
      directoryBrowser.selectedText = directoryBrowser.selectedPath || '尚未选择'
      const allowedRoots = Array.isArray(result.allowed_data_roots)
        ? result.allowed_data_roots.map((item) => String(item)).filter(Boolean)
        : []
      if (allowedRoots.length) directoryBrowser.allowedRootsText = allowedRoots.join('；')
      directoryBrowser.breadcrumbs = (result.breadcrumbs || []).map(normaliseDirectoryItem).filter((item): item is { name: string; path: string } => Boolean(item))
      directoryBrowser.items = rawDirectories.map(normaliseDirectoryItem).filter((item): item is { name: string; path: string } => Boolean(item))
    } catch (error) {
      if (sequence !== directoryBrowser.browseSequence) return
      if (isDirectoryChangedError(error)) {
        closeDataDirectoryDialog(true)
        markDirectoryStale(error instanceof ApiError ? error.detail : error)
      } else {
        directoryBrowser.errorText = errorMessage(error)
        directoryBrowser.items = []
      }
    } finally {
      if (sequence === directoryBrowser.browseSequence) directoryBrowser.browsingFolder = false
    }
  }

  function browseEnteredDataDirectory(): void {
    const directoryBrowser = useDirectoryBrowserStore()
    const requestedPath = directoryBrowser.pathInput.trim()
    if (!isAbsoluteServerPath(requestedPath)) {
      directoryBrowser.errorText = ABSOLUTE_PATH_HINT
      document.getElementById('dataDirectoryPathInput')?.focus()
      return
    }
    void browseDataDirectories(requestedPath)
  }

  function resetWorkspaceForDirectorySwitch(dataDir: string, directoryGeneration: number | null): void {
    stopImageRealtimeSync()
    editor.loadSequence += 1
    images.listRevision += 1
    editor.imageStateUncertain = false
    clearPreviewRetryTimer()
    images.resetListState()
    editor.hasSelectedImage = false
    editor.zoomFactor = 1
    editor.fitScale = 1
    useStatisticsStore().resetView()
    useStatisticsStore().open = false
    useStatisticsStore().sequence += 1
    useSelectionStore().clear()
    session.directoryGeneration = directoryGeneration
    session.stale = false
    session.config = null
    closeAnnotationFilter(true)
    session.setRootPath(dataDir)
    const statsDialog = dialogElement('statisticsDialog')
    if (statsDialog?.open) statsDialog.close()
    clearCurrentImage()
    editor.setBanner('info', '等待选择', '选择图像后开始标注。')
    applyDraft(createEmptyAnnotations(session.config), false)
  }

  async function openDataDirectoryDialog(): Promise<void> {
    const directoryBrowser = useDirectoryBrowserStore()
    const downloads = useDownloadsStore()
    if (
      directoryBrowser.switchingFolder
      || directoryBrowser.browsingFolder
      || editor.loadingAnnotation
      || editor.saving
      || editor.deleting
      || downloads.downloading
    ) return

    let dialogConfig = (session.config ?? {}) as Record<string, unknown>
    if (session.stale || session.directoryGeneration == null || !session.config) {
      try {
        dialogConfig = await getConfig() as unknown as Record<string, unknown>
      } catch (error) {
        toasts.show('无法读取当前目录', errorMessage(error), 'error', 7000)
        return
      }
    }
    const dialogGeneration = parseDirectoryGeneration(dialogConfig)
    if (dialogGeneration == null) {
      toasts.show('暂时无法切换', '服务未返回有效的目录状态，请刷新页面后重试。', 'warning', 6500)
      return
    }
    directoryBrowser.switchGeneration = dialogGeneration
    directoryBrowser.browseSequence += 1
    directoryBrowser.browseMode = 'roots'
    directoryBrowser.browsePath = ''
    directoryBrowser.browseParentPath = null
    directoryBrowser.selectedPath = ''
    directoryBrowser.items = []
    directoryBrowser.breadcrumbs = []
    const currentPath = String(dialogConfig.data_dir || session.rootPath || '').trim()
    const allowedRoots = Array.isArray(dialogConfig.allowed_data_roots)
      ? dialogConfig.allowed_data_roots.map((item) => String(item)).filter(Boolean)
      : []
    directoryBrowser.pathInput = currentPath
    directoryBrowser.browseText = '正在读取…'
    directoryBrowser.selectedText = '尚未选择'
    directoryBrowser.currentText = currentPath
    directoryBrowser.allowedRootsText = allowedRoots.length
      ? allowedRoots.join('；')
      : '未限制（建议在服务配置中设置）'
    directoryBrowser.errorText = ''
    const dialog = dialogElement('dataDirectoryDialog')
    dialog?.showModal()
    directoryBrowser.open = true
    document.body.classList.add('dialog-open')
    void browseDataDirectories(currentPath)
  }

  function closeDataDirectoryDialog(force = false): void {
    const directoryBrowser = useDirectoryBrowserStore()
    const dialog = dialogElement('dataDirectoryDialog')
    if (!force && (directoryBrowser.switchingFolder || directoryBrowser.browsingFolder || !dialog?.open)) return
    directoryBrowser.browseSequence += 1
    directoryBrowser.browsingFolder = false
    dialog?.close()
    directoryBrowser.open = false
    setDialogOpenClass()
    directoryBrowser.switchGeneration = null
    directoryBrowser.selectedPath = ''
    document.getElementById('chooseDataDirButton')?.focus({ preventScroll: true })
  }

  async function chooseDataDirectory(event?: Event): Promise<void> {
    event?.preventDefault()
    const directoryBrowser = useDirectoryBrowserStore()
    const downloads = useDownloadsStore()
    if (
      directoryBrowser.switchingFolder
      || directoryBrowser.browsingFolder
      || editor.loadingAnnotation
      || editor.saving
      || editor.deleting
      || downloads.downloading
    ) return
    if (directoryBrowser.switchGeneration == null) {
      directoryBrowser.errorText = '服务目录状态尚未就绪，请刷新页面后重试。'
      return
    }
    const requestedPath = directoryBrowser.selectedPath.trim()
    directoryBrowser.errorText = ''
    if (!requestedPath) {
      directoryBrowser.errorText = '请先在列表中选择一个文件夹；也可以输入地址并点击“转到”。'
      document.getElementById('dataDirectoryPathInput')?.focus()
      return
    }
    if (!isAbsoluteServerPath(requestedPath)) {
      directoryBrowser.errorText = ABSOLUTE_PATH_HINT
      document.getElementById('dataDirectoryPathInput')?.focus()
      return
    }
    if (editor.dirty) {
      const leave = window.confirm('当前标注尚未保存。切换文件夹会放弃这些修改，是否继续？')
      if (!leave) return
    }

    let busyReleased = false
    const wasDirectoryStale = session.stale
    setFolderSwitchBusy(true)
    try {
      const result = await selectDataDirectory({
        path: requestedPath,
        directory_generation: directoryBrowser.switchGeneration,
      })
      const selectedGeneration = parseDirectoryGeneration(result)
      const dataDir = String(result.data_dir || '').trim()
      const generationChanged = selectedGeneration !== session.directoryGeneration
      if (!result.changed && !generationChanged && !wasDirectoryStale) {
        if (dataDir) session.setRootPath(dataDir)
        closeDataDirectoryDialog(true)
        toasts.show('文件夹未变化', '选择的是当前文件夹。', 'info')
        return
      }
      closeDataDirectoryDialog(true)
      resetWorkspaceForDirectorySwitch(dataDir, selectedGeneration)
      await loadConfig()
      const loaded = await loadImages()
      setFolderSwitchBusy(false)
      busyReleased = true
      if (loaded) {
        toasts.show(
          '文件夹已切换',
          session.rootPathText.trim() || dataDir || '图像列表已刷新',
          'success',
          5000,
        )
      }
      startImageRealtimeSync()
    } catch (error) {
      if (isDirectoryChangedError(error)) {
        closeDataDirectoryDialog(true)
        markDirectoryStale(error instanceof ApiError ? error.detail : error)
      } else {
        directoryBrowser.errorText = errorMessage(error)
        document.getElementById('dataDirectoryPathInput')?.focus()
      }
    } finally {
      if (!busyReleased) {
        setFolderSwitchBusy(false)
        startImageRealtimeSync()
        scheduleSilentImageSync({ delay: 0, autoSelectFirst: true })
      }
      const dialog = dialogElement('dataDirectoryDialog')
      if (dialog?.open) document.getElementById('dataDirectoryPathInput')?.focus({ preventScroll: true })
      else document.getElementById('chooseDataDirButton')?.focus({ preventScroll: true })
    }
  }

  function numberOr(value: unknown, fallback: number): number {
    return Number.isFinite(Number(value)) ? Number(value) : fallback
  }

  function setStatisticsBusy(busy: boolean): void {
    useStatisticsStore().loading = busy
  }

  function renderStatisticsLoading(): void {
    const statistics = useStatisticsStore()
    statistics.overviewHidden = true
    statistics.contextHidden = true
    statistics.message = null
    statistics.fields = []
    statistics.showingLoading = true
  }

  function renderStatisticsMessage(type: 'empty' | 'error', title: string, message: string, retryable: boolean): void {
    const statistics = useStatisticsStore()
    statistics.showingLoading = false
    statistics.fields = []
    statistics.message = { type, title, text: message, retryable }
    statistics.statusText = `${title}。${message}`
  }

  function renderStatisticsSummary(summary: StatisticsResponse['summary'] | undefined): StatisticsResponse['summary'] {
    const statistics = useStatisticsStore()
    const total = numberOr(summary?.total, 0)
    const labeled = numberOr(summary?.labeled, 0)
    const valid = numberOr(summary?.valid, 0)
    const unlabeled = numberOr(summary?.unlabeled, 0)
    const invalid = numberOr(summary?.invalid, 0)
    const coverage = total > 0 ? valid * 100 / total : 0
    statistics.summary = { total, labeled, valid, unlabeled, invalid }
    statistics.coverageText = formatPercentage(coverage)
    statistics.labeledDetail = `共 ${labeled} 份已保存 JSON`
    statistics.totalDetail = `筛选范围共 ${total} 张图像`
    statistics.overviewHidden = false
    return statistics.summary
  }

  function renderStatistics(payload: StatisticsResponse | Record<string, unknown>): void {
    const statistics = useStatisticsStore()
    const summary = renderStatisticsSummary((payload as StatisticsResponse).summary)
    const fields = Array.isArray((payload as StatisticsResponse).fields) ? (payload as StatisticsResponse).fields : []
    if (!summary.valid) {
      statistics.contextHidden = true
      renderStatisticsMessage(
        'empty',
        summary.total ? '当前筛选结果中没有有效标注' : '当前筛选结果为空',
        !summary.total
          ? '请调整文件名、标注状态或数据筛查条件后重试。'
          : summary.invalid
            ? '请先修复异常 JSON，或继续完成并保存标注。'
            : '请完成并保存标注，或调整筛选条件。',
        false,
      )
      return
    }
    if (!fields.length) {
      statistics.contextHidden = true
      renderStatisticsMessage('empty', '暂无属性数据', '当前有效标注中没有可展示的属性。', false)
      return
    }
    statistics.showingLoading = false
    statistics.message = null
    statistics.fields = fields
    statistics.contextHidden = false
    statistics.statusText = `统计加载完成，共 ${summary.valid} 份有效标注，${fields.length} 项属性。`
    statistics.updatedAt = `更新于 ${new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date())}`
  }

  /**
   * 重新汇总时保留已有内容，算好后直接替换，免得弹窗闪动、跳回顶部；没有内容时才显示加载提示。
   * background 用于列表同步触发的更新（至少每 15 秒一次），连按钮也不显示“汇总中…”。
   */
  async function loadStatistics(background = false): Promise<void> {
    const statistics = useStatisticsStore()
    const directoryBrowser = useDirectoryBrowserStore()
    if (session.stale || directoryBrowser.switchingFolder || session.directoryGeneration == null) return
    if (!background) {
      setStatisticsBusy(true)
      statistics.statusText = '正在汇总属性分布。'
      if (!statistics.fields.length) renderStatisticsLoading()
    }
    const imageIds = images.filtered.map((item) => imageKey(item))
    const requestedIds = statistics.requestedIds
    if (requestedIds) {
      // 后台更新且范围没变时，在途的结果仍然有效。每次同步都作废它的话，汇总比同步间隔慢就永远显示不出结果
      const sameScope = requestedIds.length === imageIds.length && requestedIds.every((id, index) => id === imageIds[index])
      if (!background || !sameScope) statistics.pending = true
      return
    }
    statistics.pending = false
    const sequence = (statistics.sequence += 1)
    const requestedGeneration = session.directoryGeneration
    statistics.requestedIds = imageIds
    try {
      const payload = await postStatistics(imageIds)
      const responseGeneration = parseDirectoryGeneration(payload)
      if (sequence !== statistics.sequence || requestedGeneration !== session.directoryGeneration) return
      if (responseGeneration != null && requestedGeneration != null && responseGeneration !== requestedGeneration) {
        markDirectoryStale(payload)
        return
      }
      if (statistics.pending) return
      renderStatistics(payload || {})
      session.setServiceStatus('online', '服务正常')
    } catch (error) {
      if (sequence !== statistics.sequence || requestedGeneration !== session.directoryGeneration) return
      if (isDirectoryChangedError(error)) markDirectoryStale(error instanceof ApiError ? error.detail : error)
      if (statistics.pending && !session.stale) return
      statistics.overviewHidden = true
      statistics.contextHidden = true
      renderStatisticsMessage('error', '统计加载失败', errorMessage(error), !session.stale)
    } finally {
      if (sequence === statistics.sequence) {
        const refreshPending = statistics.pending
        const busy = statistics.loading
        statistics.pending = false
        statistics.requestedIds = null
        setStatisticsBusy(false)
        if (refreshPending && dialogElement('statisticsDialog')?.open) void loadStatistics(!busy)
      }
    }
  }

  function openStatistics(): void {
    const directoryBrowser = useDirectoryBrowserStore()
    if (directoryBrowser.switchingFolder || session.stale || session.directoryGeneration == null) return
    const dialog = dialogElement('statisticsDialog')
    if (dialog && !dialog.open) dialog.showModal()
    const statistics = useStatisticsStore()
    statistics.open = true
    // 筛选范围可能变了，重新打开时不显示上次的数字
    statistics.fields = []
    document.body.classList.add('dialog-open')
    void loadStatistics()
  }

  function closeStatistics(): void {
    const dialog = dialogElement('statisticsDialog')
    if (dialog?.open) dialog.close()
    useStatisticsStore().pending = false
    useStatisticsStore().open = false
    setDialogOpenClass()
  }

  function openCarrySettings(): void {
    const dialog = dialogElement('carrySettingsDialog')
    if (!dialog || dialog.open) return
    dialog.showModal()
    document.body.classList.add('dialog-open')
    const first = dialog.querySelector('input')
    if (first instanceof HTMLElement) first.focus()
  }

  function closeCarrySettings(): void {
    const dialog = dialogElement('carrySettingsDialog')
    if (dialog?.open) dialog.close()
    setDialogOpenClass()
    const openButton = document.getElementById('openCarrySettingsButton')
    if (openButton instanceof HTMLButtonElement) openButton.focus()
  }

  function annotationFilterBusy(): boolean {
    return editor.saving || editor.deleting || editor.loadingAnnotation
      || useDirectoryBrowserStore().switchingFolder
      || session.stale || editor.imageStateUncertain || session.directoryGeneration == null
  }

  function openAnnotationFilter(): void {
    if (annotationFilterBusy()) return
    const dialog = dialogElement('annotationFilterDialog')
    dialog?.showModal()
    document.body.classList.add('dialog-open')
    dialog?.dispatchEvent(new Event('opened'))
    const first = dialog?.querySelector('select')
    if (first instanceof HTMLElement) first.focus()
  }

  function closeAnnotationFilter(_silent = false): void {
    const dialog = dialogElement('annotationFilterDialog')
    if (dialog?.open) dialog.close()
    setDialogOpenClass()
    const openButton = document.getElementById('openFilterButton')
    if (!_silent && openButton instanceof HTMLButtonElement && !openButton.disabled) {
      openButton.focus()
    }
  }

  function readAnnotationFilters(): AnnotationFilters {
    const filters: AnnotationFilters = {}
    const definitions = annotationFilterDefinitions(session.config, session.options)
    for (const field of definitions) {
      const modeInput = document.getElementById(`annotationFilterMode_${field.name}`)
      if (!(modeInput instanceof HTMLSelectElement)) continue
      const mode = modeInput.value as FilterMode
      if (mode === 'all') continue
      if (VALUELESS_FILTER_MODES.has(mode)) {
        filters[field.name] = { mode }
      } else if (field.multiple) {
        const group = document.getElementById(`annotationFilterChoices_${field.name}`)
        const values = group
          ? [...group.querySelectorAll<HTMLInputElement>('input:checked')].map((input) => input.value)
          : []
        if (!values.length) throw new Error(`请至少选择一个${field.label}筛选值。`)
        filters[field.name] = { mode: 'value', values }
      } else {
        const input = document.getElementById(`annotationFilterValue_${field.name}`)
        if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) continue
        const value = input.value.trim()
        if (!value) {
          input.focus()
          throw new Error(`请填写${field.label}筛选值；筛选未指定值请选“默认值”。`)
        }
        if (field.numeric) {
          const number = Number(value)
          const invalid = !Number.isFinite(number)
            || (!field.decimal && !Number.isInteger(number))
            || (field.name === 'food_count' && number < 0)
            || (field.name === 'food_size' && number <= 0)
          if (invalid) {
            input.focus()
            throw new Error(`请填写有效的${field.label}${field.decimal ? '数值' : '整数'}。`)
          }
          filters[field.name] = { mode: mode === 'contains' ? 'contains' : 'value', value: number }
        } else {
          filters[field.name] = { mode: mode === 'contains' ? 'contains' : 'value', value }
        }
      }
    }
    return filters
  }

  async function reconcileFilteredSelection(preferredIndex = 0): Promise<void> {
    if (
      !editor.hasSelectedImage
      || editor.dirty
      || editor.saving
      || editor.deleting
      || editor.loadingAnnotation
      || useDirectoryBrowserStore().switchingFolder
      || session.stale
    ) return
    const currentIndex = images.filtered.findIndex((item) => imageKey(item) === currentImageKey())
    if (editor.currentImage && currentIndex >= 0) return
    const target = images.filtered[Math.max(0, Math.min(preferredIndex, images.filtered.length - 1))]
    if (target) await selectImage(target.image_id, { skipPrompt: true })
    else clearCurrentImage()
  }

  async function commitAnnotationFilters(filters: AnnotationFilters): Promise<void> {
    if (annotationFilterBusy()) return
    const defaults = createEmptyAnnotations(session.config)
    const matching = listFilteredImages(images.items, {
      search: images.search,
      statusFilter: images.statusFilter,
      annotationFilters: filters,
      defaults,
      draftImageIds: images.draftImageIds,
    })
    const leaving = Boolean(editor.currentImage && !matching.some((item) => imageKey(item) === currentImageKey()))
    if (leaving && !canDiscardCurrentChanges()) return
    if (leaving) clearCurrentImage()
    images.annotationFilters = filters
    closeAnnotationFilter()
    await reconcileFilteredSelection()
    if (useStatisticsStore().open) void loadStatistics()
  }

  async function applyAnnotationFilters(event?: Event): Promise<void> {
    event?.preventDefault()
    try {
      await commitAnnotationFilters(readAnnotationFilters())
    } catch (error) {
      const node = document.getElementById('annotationFilterError')
      if (node) node.textContent = errorMessage(error)
    }
  }

  function resetAnnotationFilterDraft(): void {
    const error = document.getElementById('annotationFilterError')
    if (error) error.textContent = ''
  }

  async function downloadAnnotatedData(): Promise<void> {
    const downloads = useDownloadsStore()
    const directoryBrowser = useDirectoryBrowserStore()
    if (
      downloads.downloading
      || directoryBrowser.switchingFolder
      || editor.deleting
      || editor.saving
      || session.stale
      || session.directoryGeneration == null
    ) return
    downloads.currentTask = 'export'
    const generation = session.directoryGeneration
    const folderName = folderNameFromPath(String(session.config?.data_dir || session.rootPath), '已标注数据')
    try {
      const { blob, response } = await exportAnnotatedData()
      if (generation !== session.directoryGeneration || session.stale) return
      const filename = parseContentDisposition(
        response.headers.get('content-disposition') || '',
        `${folderName}.zip`,
      )
      saveBlob(blob, filename)
      toasts.show('下载已准备好', filename, 'success')
    } catch (error) {
      if (generation !== session.directoryGeneration) return
      if (isDirectoryChangedError(error)) markDirectoryStale(error instanceof ApiError ? error.detail : error)
      const code = error instanceof ApiError ? error.code : undefined
      toasts.show('下载未完成', errorMessage(error), code === 'no_annotated_data' ? 'info' : 'error', 8000)
    } finally {
      downloads.currentTask = null
    }
  }



  function downloadErrorMessage(error: unknown): string {
    if (error instanceof ApiError) {
      const fallback = `下载失败（HTTP ${error.status}）`
      if (!error.message || error.message === `请求失败（HTTP ${error.status}）`) return fallback
      return error.message
    }
    return errorMessage(error)
  }

  function reportDownloadError(error: unknown): void {
    if (isDirectoryChangedError(error)) {
      markDirectoryStale(error instanceof ApiError ? error.detail : error)
      return
    }
    const code = error instanceof ApiError ? error.code : undefined
    if (code === 'download_too_large') {
      const limits = useSessionStore().downloadLimits
      toasts.show(
        '所选图像过多',
        `一次最多下载 ${limits.max_images} 张、合计 ${formatBytes(limits.max_bytes)}，请减少选择后重试。`,
        'warning',
        6500,
      )
      return
    }
    toasts.show(
      '下载未完成',
      downloadErrorMessage(error),
      code === 'no_downloadable_images' ? 'warning' : 'error',
      code === 'no_downloadable_images' ? 8000 : 8000,
    )
  }

  async function finishImageDownload(
    task: 'current' | 'selection',
    request: Promise<{ blob: Blob; response: Response }>,
    fallbackName: string,
    packedHint?: number,
  ): Promise<void> {
    const downloads = useDownloadsStore()
    if (downloads.downloading || session.stale || session.directoryGeneration == null) return
    downloads.currentTask = task
    const generation = session.directoryGeneration
    try {
      const { blob, response } = await request
      if (generation !== session.directoryGeneration || session.stale) return
      const filename = parseContentDisposition(response.headers.get('content-disposition') || '', fallbackName)
      const skipped = Number(response.headers.get('X-Download-Skipped') || 0)
      const count = Number(response.headers.get('X-Download-Count') || packedHint || 0)
      saveBlob(blob, filename)
      if (task === 'selection' && skipped > 0) {
        toasts.show(
          '部分图像未包含',
          `已打包 ${count} 张；${skipped} 张已删除或仍在写入，详见压缩包内“未包含的文件.txt”。`,
          'warning',
          9000,
        )
      } else if (task === 'selection' && count > 0) {
        toasts.show('下载已准备好', `${filename}（共 ${count} 张）`, 'success')
      } else {
        toasts.show('下载已准备好', filename, 'success')
      }
    } catch (error) {
      if (generation !== session.directoryGeneration) return
      reportDownloadError(error)
    } finally {
      downloads.currentTask = null
    }
  }

  async function downloadCurrentImage(): Promise<void> {
    const imageId = currentImageKey()
    if (!imageId || useGuardsStore().downloadImageDisabled) return
    await finishImageDownload(
      'current',
      downloadImageFile(imageId),
      fileNameFromImageId(imageId),
    )
  }

  function selectedIdsInListOrder(): string[] {
    const selected = useSelectionStore().ids
    return useImagesStore().filtered.map((item) => imageKey(item)).filter((id) => selected.has(id))
  }

  async function downloadSelectedImages(): Promise<void> {
    const selection = useSelectionStore()
    const downloads = useDownloadsStore()
    if (useGuardsStore().downloadSelectedDisabled) return
    const imageIds = selectedIdsInListOrder()
    if (!imageIds.length) return
    const limits = session.downloadLimits
    if (imageIds.length > limits.max_images || selection.totalBytes > limits.max_bytes) {
      toasts.show(
        '所选图像过多',
        `一次最多下载 ${limits.max_images} 张、合计 ${formatBytes(limits.max_bytes)}，请减少选择后重试。`,
        'warning',
        6500,
      )
      return
    }
    if (imageIds.length === 1) {
      const imageId = imageIds[0] ?? ''
      await finishImageDownload('selection', downloadImageFile(imageId), fileNameFromImageId(imageId))
      return
    }
    if (downloads.downloading) return
    const folderName = folderNameFromPath(String(session.config?.data_dir || session.rootPath), '图像')
    await finishImageDownload(
      'selection',
      downloadImageArchive(imageIds),
      `${folderName}_${imageIds.length}张.zip`,
      imageIds.length,
    )
  }

  function toggleMultiSelect(): void {
    if (useGuardsStore().multiSelectToggleDisabled) return
    const selection = useSelectionStore()
    selection.setActive(!selection.active)
  }

  function toggleSelectedImage(imageId: string, shift = false): void {
    if (useGuardsStore().selectionCheckboxDisabled) return
    useSelectionStore().toggle(imageId, shift)
  }

  function selectAllFiltered(): void {
    if (useGuardsStore().selectAllDisabled) return
    useSelectionStore().selectAll()
  }

  function clearImageSelection(): void {
    if (useGuardsStore().clearSelectionDisabled) return
    useSelectionStore().clearIds()
  }

  setImageEventActions({
    clearCurrentImage,
    selectImage,
    loadPreview,
    markDirectoryStale,
    applyDeletedImageState,
    reconcileFilteredSelection,
    onImagesSynced: () => {
      if (useStatisticsStore().open) void loadStatistics(true)
    },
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
    checkRecipeIngredients,
    saveAnnotation,
    applyCarriedValues,
    openCarrySettings,
    closeCarrySettings,
    deleteCurrentImage,
    applyDeletedImageState,
    reconcileFilteredSelection,
    openAnnotationFilter,
    closeAnnotationFilter,
    applyAnnotationFilters,
    commitAnnotationFilters,
    resetAnnotationFilterDraft,
    openStatistics,
    closeStatistics,
    loadStatistics,
    openDataDirectoryDialog,
    closeDataDirectoryDialog,
    browseDataDirectories,
    browseEnteredDataDirectory,
    selectBrowsedDirectory,
    onDirectoryPathInput,
    chooseDataDirectory,
    downloadAnnotatedData,
    downloadCurrentImage,
    downloadSelectedImages,
    toggleMultiSelect,
    toggleSelectedImage,
    selectAllFiltered,
    clearImageSelection,
  }
})

