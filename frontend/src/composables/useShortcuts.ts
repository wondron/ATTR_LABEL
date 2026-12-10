import { onMounted, onUnmounted } from 'vue'
import { fitImage, handleStageResize } from '@/composables/useZoom'
import { useDirectoryBrowserStore } from '@/stores/directoryBrowser'
import { useWorkspaceStore } from '@/stores/workspace'

function isFormControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(
    target.closest("input, select, textarea, button, [contenteditable='true']"),
  )
}

function isTextEntryControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const editable = target instanceof HTMLElement && target.isContentEditable
  return editable || Boolean(
    target.closest("input, select, textarea, [contenteditable]:not([contenteditable='false']), [role='textbox']"),
  )
}

function dialogOpen(id: string): boolean {
  const node = document.getElementById(id)
  return Boolean(node instanceof HTMLDialogElement && node.open)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  const directoryBrowser = useDirectoryBrowserStore()
  if (directoryBrowser.open || dialogOpen('dataDirectoryDialog')) return

  const workspace = useWorkspaceStore()
  const modifier = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  const filterOrStatsOpen = dialogOpen('statisticsDialog') || dialogOpen('annotationFilterDialog')
    || dialogOpen('carrySettingsDialog')

  if (filterOrStatsOpen) {
    const reservedShortcut =
      (modifier && (key === 's' || event.key === 'Enter'))
      || (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight'))
    if (reservedShortcut) event.preventDefault()
    return
  }

  if (modifier && key === 's') {
    event.preventDefault()
    void workspace.saveAnnotation(false)
    return
  }
  if (modifier && event.key === 'Enter') {
    event.preventDefault()
    void workspace.saveAnnotation(true)
    return
  }
  if (event.altKey && event.key === 'ArrowLeft') {
    event.preventDefault()
    void workspace.moveRelative(-1)
    return
  }
  if (event.altKey && event.key === 'ArrowRight') {
    event.preventDefault()
    void workspace.moveRelative(1)
    return
  }
  if (!modifier && !event.altKey && !event.repeat && !isTextEntryControl(event.target)) {
    if (key === 'd') {
      event.preventDefault()
      void workspace.deleteCurrentImage()
      return
    }
    if (key === 'q') {
      event.preventDefault()
      void workspace.moveRelative(-1)
      return
    }
    if (key === 'w') {
      event.preventDefault()
      void workspace.moveRelative(1)
      return
    }
    if (key === 'e') {
      event.preventDefault()
      void workspace.saveAnnotation(true)
      return
    }
    if (key === 'r') {
      event.preventDefault()
      void workspace.saveAnnotation(true, { carry: true })
      return
    }
  }
  if (event.key === 'Escape' && !isFormControl(event.target)) {
    event.preventDefault()
    fitImage()
  }
}

export function useShortcuts(): void {
  onMounted(() => {
    document.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', handleStageResize)
  })
  onUnmounted(() => {
    document.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', handleStageResize)
  })
}
