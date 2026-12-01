import { onMounted, onUnmounted } from 'vue'
import { useEditorStore } from '@/stores/editor'

function onBeforeUnload(event: BeforeUnloadEvent): void {
  const editor = useEditorStore()
  if (!editor.dirty) return
  event.preventDefault()
  event.returnValue = ''
}

export function useBeforeUnload(): void {
  onMounted(() => {
    window.addEventListener('beforeunload', onBeforeUnload)
  })
  onUnmounted(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
  })
}
