import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'

export type DirectoryBrowseMode = 'roots' | 'directory'

export type DirectoryItem = {
  name: string
  path: string
}

export const useDirectoryBrowserStore = defineStore('directoryBrowser', () => {
  const switchingFolder = ref(false)
  const browsingFolder = ref(false)
  const open = ref(false)
  const switchGeneration = ref<number | null>(null)
  const browseSequence = ref(0)
  const browseMode = ref<DirectoryBrowseMode>('roots')
  const browsePath = ref('')
  const browseParentPath = ref<string | null>(null)
  const selectedPath = ref('')
  const pathInput = ref('')
  const browseText = ref('—')
  const selectedText = ref('尚未选择')
  const currentText = ref('')
  const allowedRootsText = ref('')
  const errorText = ref('')
  const items = shallowRef<DirectoryItem[]>([])
  const breadcrumbs = shallowRef<DirectoryItem[]>([])

  const busy = computed(() => switchingFolder.value || browsingFolder.value)
  const upDisabled = computed(
    () => busy.value || (browseMode.value === 'roots' && !browseParentPath.value),
  )
  const confirmDisabled = computed(
    () => switchingFolder.value || browsingFolder.value || !selectedPath.value,
  )

  return {
    switchingFolder,
    browsingFolder,
    open,
    switchGeneration,
    browseSequence,
    browseMode,
    browsePath,
    browseParentPath,
    selectedPath,
    pathInput,
    browseText,
    selectedText,
    currentText,
    allowedRootsText,
    errorText,
    items,
    breadcrumbs,
    busy,
    upDisabled,
    confirmDisabled,
  }
})
