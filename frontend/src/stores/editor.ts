import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { ImageListItem } from '@/api/types'
import { createEmptyAnnotations, type AnnotationDraft, type ValidationErrors } from '@/domain/annotations'

export type BannerType = 'info' | 'unlabeled' | 'error' | 'draft' | 'warning' | 'success' | ''
export type AnnotationStateMode = 'idle' | 'saved' | 'unlabeled' | 'error' | 'draft'
export type SaveStateMode = '' | 'saved' | 'error' | 'dirty' | 'saving'

export const useEditorStore = defineStore('editor', () => {
  const currentImage = ref<ImageListItem | null>(null)
  const draft = ref<AnnotationDraft>(createEmptyAnnotations(null))
  const dirty = ref(false)
  const editRevision = ref(0)
  const revision = ref<string | null>(null)
  const annotationExists = ref(false)
  const annotationInvalid = ref(false)
  const loadingAnnotation = ref(false)
  const annotationLoadFailed = ref(false)
  const saving = ref(false)
  const deleting = ref(false)
  const imageStateUncertain = ref(false)
  const hasSelectedImage = ref(false)
  const loadSequence = ref(0)
  const previewRetries = ref(0)
  const previewRetryTimer = ref<number | null>(null)
  const zoomFactor = ref(1)
  const fitScale = ref(1)
  const zoomText = ref('适应')

  const currentFileName = ref('尚未选择图像')
  const currentFileTitle = ref('')
  const previewSrc = ref('')
  const previewAlt = ref('')
  const previewImageId = ref('')
  const previewHidden = ref(true)
  const emptyViewHidden = ref(false)
  const viewerLoadingHidden = ref(true)
  const imageErrorHidden = ref(true)
  const zoomToolbarHidden = ref(true)

  const bannerType = ref<BannerType>('info')
  const bannerTitle = ref('等待选择')
  const bannerText = ref('选择图像后开始标注。')
  const annotationStateMode = ref<AnnotationStateMode>('idle')
  const annotationStateText = ref('等待选择')
  const saveStateMode = ref<SaveStateMode>('')
  const saveStateText = ref('选择图像后开始标注')
  const fieldErrors = ref<ValidationErrors>({})

  function setBanner(type: BannerType, title: string, text: string): void {
    bannerType.value = type
    bannerTitle.value = title
    bannerText.value = text
  }

  function setAnnotationState(mode: AnnotationStateMode, text: string): void {
    annotationStateMode.value = mode
    annotationStateText.value = text
  }

  function setSaveState(mode: SaveStateMode, text: string): void {
    saveStateMode.value = mode
    saveStateText.value = text
  }

  function setDraft(next: AnnotationDraft, nextDirty: boolean): void {
    draft.value = next
    dirty.value = nextDirty
  }

  function clearValidationErrors(): void {
    fieldErrors.value = {}
  }

  function setValidationErrors(errors: ValidationErrors): void {
    fieldErrors.value = { ...errors }
  }


  return {
    currentImage,
    draft,
    dirty,
    editRevision,
    revision,
    annotationExists,
    annotationInvalid,
    loadingAnnotation,
    annotationLoadFailed,
    saving,
    deleting,
    imageStateUncertain,
    hasSelectedImage,
    loadSequence,
    previewRetries,
    previewRetryTimer,
    zoomFactor,
    fitScale,
    zoomText,
    currentFileName,
    currentFileTitle,
    previewSrc,
    previewAlt,
    previewImageId,
    previewHidden,
    emptyViewHidden,
    viewerLoadingHidden,
    imageErrorHidden,
    zoomToolbarHidden,
    bannerType,
    bannerTitle,
    bannerText,
    annotationStateMode,
    annotationStateText,
    saveStateMode,
    saveStateText,
    setBanner,
    setAnnotationState,
    setSaveState,
    setDraft,
    fieldErrors,
    clearValidationErrors,
    setValidationErrors,
  }
})
