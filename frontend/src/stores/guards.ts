import { computed } from 'vue'
import { defineStore } from 'pinia'
import { imageKey } from '@/domain/images'
import { useDirectoryBrowserStore } from './directoryBrowser'
import { useDownloadsStore } from './downloads'
import { useEditorStore } from './editor'
import { useImagesStore } from './images'
import { useSelectionStore } from './selection'
import { useSessionStore } from './session'
import { useStatisticsStore } from './statistics'

export const useGuardsStore = defineStore('guards', () => {
  const session = useSessionStore()
  const images = useImagesStore()
  const editor = useEditorStore()
  const downloads = useDownloadsStore()
  const statistics = useStatisticsStore()
  const directoryBrowser = useDirectoryBrowserStore()
  const selection = useSelectionStore()

  const currentFilteredIndex = computed(() => {
    const current = editor.currentImage
    if (!current) return -1
    const key = imageKey(current)
    return images.filtered.findIndex((item) => imageKey(item) === key)
  })

  const hasImage = computed(() => Boolean(editor.currentImage))
  const fieldBusy = computed(
    () =>
      !hasImage.value
      || editor.loadingAnnotation
      || editor.deleting
      || directoryBrowser.switchingFolder,
  )
  const actionBusy = computed(
    () => fieldBusy.value || editor.saving || session.stale || editor.imageStateUncertain,
  )
  const canSave = computed(() => editor.dirty || (hasImage.value && !editor.annotationExists))
  const hasNextImage = computed(() => {
    const index = currentFilteredIndex.value
    return hasImage.value && index >= 0 && index < images.filtered.length - 1
  })
  const navBusy = computed(
    () =>
      editor.loadingAnnotation
      || editor.saving
      || editor.deleting
      || directoryBrowser.switchingFolder
      || session.stale,
  )
  const noGen = computed(() => session.directoryGeneration == null)
  const filterBusy = computed(
    () =>
      editor.saving
      || editor.deleting
      || editor.loadingAnnotation
      || directoryBrowser.switchingFolder
      || session.stale
      || editor.imageStateUncertain
      || noGen.value,
  )

  const fieldsetDisabled = computed(() => fieldBusy.value)
  const saveDisabled = computed(() => actionBusy.value || !canSave.value)
  const saveNextDisabled = computed(() => actionBusy.value || !canSave.value)
  const saveCarryDisabled = computed(() => actionBusy.value || !(canSave.value || hasNextImage.value))
  const deleteDisabled = computed(() => actionBusy.value || downloads.downloading)
  const previousDisabled = computed(() => navBusy.value || currentFilteredIndex.value <= 0)
  const nextDisabled = computed(
    () =>
      navBusy.value
      || currentFilteredIndex.value < 0
      || currentFilteredIndex.value >= images.filtered.length - 1,
  )
  const listItemDisabled = computed(
    () => editor.saving || editor.deleting || directoryBrowser.switchingFolder || session.stale,
  )
  const searchDisabled = computed(
    () => editor.deleting || directoryBrowser.switchingFolder || session.stale,
  )
  const statusFilterDisabled = computed(
    () => editor.deleting || directoryBrowser.switchingFolder || session.stale,
  )
  const openFilterDisabled = computed(() => filterBusy.value)
  const applyFilterDisabled = computed(() => filterBusy.value)
  const clearFilterDisabled = computed(() => filterBusy.value)
  const statisticsDisabled = computed(
    () =>
      directoryBrowser.switchingFolder
      || directoryBrowser.browsingFolder
      || session.stale
      || noGen.value,
  )
  const statisticsBusy = computed(
    () => directoryBrowser.switchingFolder || noGen.value,
  )
  const statisticsTitle = computed(() => {
    if (noGen.value) return '正在连接数据目录…'
    if (directoryBrowser.switchingFolder) return '正在切换数据目录…'
    if (session.stale) return '数据目录已切换，请重新选择文件夹或刷新页面'
    return '查看当前筛选结果的属性值分布'
  })
  const refreshStatisticsDisabled = computed(
    () => statistics.loading || directoryBrowser.switchingFolder || session.stale,
  )
  const downloadDisabled = computed(
    () =>
      downloads.downloading
      || editor.deleting
      || editor.saving
      || directoryBrowser.switchingFolder
      || session.stale
      || noGen.value,
  )
  const chooseDataDirDisabled = computed(
    () =>
      directoryBrowser.switchingFolder
      || directoryBrowser.browsingFolder
      || editor.loadingAnnotation
      || editor.saving
      || editor.deleting
      || downloads.downloading,
  )
  const downloadImageDisabled = computed(
    () =>
      !hasImage.value
      || downloads.downloading
      || editor.deleting
      || directoryBrowser.switchingFolder
      || session.stale
      || editor.imageStateUncertain
      || noGen.value,
  )
  const multiSelectToggleDisabled = computed(
    () => directoryBrowser.switchingFolder || session.stale || noGen.value,
  )
  const selectAllDisabled = computed(
    () => !selection.active || images.filtered.length === 0,
  )
  const clearSelectionDisabled = computed(
    () => !selection.active || selection.ids.size === 0,
  )
  const downloadSelectedDisabled = computed(
    () =>
      !selection.active
      || selection.ids.size === 0
      || downloads.downloading
      || editor.deleting
      || directoryBrowser.switchingFolder
      || session.stale
      || noGen.value,
  )
  const selectionCheckboxDisabled = computed(
    () => !selection.active || directoryBrowser.switchingFolder || session.stale,
  )
  const zoomOutDisabled = computed(() => editor.zoomFactor <= 0.35)
  const zoomInDisabled = computed(() => editor.zoomFactor >= 6)

  const canSelectImage = computed(
    () => !editor.saving && !editor.deleting && !directoryBrowser.switchingFolder && !session.stale,
  )
  const canMoveRelative = computed(() => {
    if (navBusy.value || !editor.currentImage || !images.filtered.length) return false
    return currentFilteredIndex.value >= 0
  })

  const positionText = computed(() => {
    const index = currentFilteredIndex.value
    const total = images.filtered.length
    if (index >= 0) return `${index + 1} / ${total}`
    if (editor.currentImage && Object.keys(images.annotationFilters).length) {
      return `筛选外 / ${total}`
    }
    return `0 / ${total}`
  })

  return {
    currentFilteredIndex,
    hasImage,
    fieldBusy,
    actionBusy,
    canSave,
    hasNextImage,
    navBusy,
    noGen,
    filterBusy,
    fieldsetDisabled,
    saveDisabled,
    saveNextDisabled,
    saveCarryDisabled,
    deleteDisabled,
    previousDisabled,
    nextDisabled,
    listItemDisabled,
    searchDisabled,
    statusFilterDisabled,
    openFilterDisabled,
    applyFilterDisabled,
    clearFilterDisabled,
    statisticsDisabled,
    statisticsBusy,
    statisticsTitle,
    refreshStatisticsDisabled,
    downloadDisabled,
    downloadImageDisabled,
    multiSelectToggleDisabled,
    selectAllDisabled,
    clearSelectionDisabled,
    downloadSelectedDisabled,
    selectionCheckboxDisabled,
    chooseDataDirDisabled,
    zoomOutDisabled,
    zoomInDisabled,
    canSelectImage,
    canMoveRelative,
    positionText,
  }
})
