import { ref } from 'vue'
import { defineStore } from 'pinia'

/** M5 skeleton: folder switching is not implemented in M2. */
export const useDirectoryBrowserStore = defineStore('directoryBrowser', () => {
  const switchingFolder = ref(false)
  const browsingFolder = ref(false)
  const open = ref(false)

  return { switchingFolder, browsingFolder, open }
})
