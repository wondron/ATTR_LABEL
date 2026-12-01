import { onMounted, onUnmounted } from "vue"
import { API_ROOT, parseDirectoryGeneration } from "@/api/http"
import { imageEventsPath, listImages } from "@/api/images"
import type { ImageListItem } from "@/api/types"
import { imageKey, mergeImageItems } from "@/domain/images"
import { useDirectoryBrowserStore } from "@/stores/directoryBrowser"
import { useEditorStore } from "@/stores/editor"
import { normaliseImageItems, useImagesStore } from "@/stores/images"
import { useSessionStore } from "@/stores/session"

const IMAGE_SYNC_DEBOUNCE_MS = 80
const IMAGE_EVENT_RECONNECT_BASE_MS = 1200
const IMAGE_EVENT_RECONNECT_MAX_MS = 15000
const IMAGE_CALIBRATION_CONNECTED_MS = 15000
const IMAGE_CALIBRATION_FALLBACK_MS = 2000

const EVENT_NAMES = [
  "ready",
  "image",
  "images",
  "change",
  "created",
  "modified",
  "deleted",
  "image-created",
  "image-modified",
  "image-moved",
  "image-deleted",
  "directory-changed",
  "resync",
] as const

export type ImageEventActions = {
  clearCurrentImage: () => void
  selectImage: (id: string, options?: { skipPrompt?: boolean }) => Promise<void>
  loadPreview: (image: ImageListItem) => void
  markDirectoryStale: (detail?: unknown) => void
  applyDeletedImageState: (imageId: string, outcome: unknown) => void
  reconcileFilteredSelection: (preferredIndex?: number) => Promise<void>
  onImagesSynced: () => void
}

const defaultActions: ImageEventActions = {
  clearCurrentImage: () => {},
  selectImage: async () => {},
  loadPreview: () => {},
  markDirectoryStale: () => {},
  applyDeletedImageState: () => {},
  reconcileFilteredSelection: async () => {},
  onImagesSynced: () => {},
}

let actions: ImageEventActions = { ...defaultActions }

type SyncState = {
  imageEventSource: EventSource | null
  imageEventGeneration: number | null
  imageEventConnected: boolean
  imageEventFailures: number
  imageEventReconnectTimer: number | null
  imageSyncDebounceTimer: number | null
  imageCalibrationTimer: number | null
  imageSyncInFlight: boolean
  imageSyncPending: boolean
  imageSyncAutoSelect: boolean
}

const sync: SyncState = {
  imageEventSource: null,
  imageEventGeneration: null,
  imageEventConnected: false,
  imageEventFailures: 0,
  imageEventReconnectTimer: null,
  imageSyncDebounceTimer: null,
  imageCalibrationTimer: null,
  imageSyncInFlight: false,
  imageSyncPending: false,
  imageSyncAutoSelect: false,
}

export function setImageEventActions(next: Partial<ImageEventActions>): void {
  actions = { ...actions, ...next }
}

export function resetImageEventActions(): void {
  actions = { ...defaultActions }
}

function currentImageKey(): string {
  return imageKey(useEditorStore().currentImage)
}

function imageSyncCanRun(): boolean {
  const session = useSessionStore()
  const directoryBrowser = useDirectoryBrowserStore()
  return !document.hidden
    && session.directoryGeneration != null
    && !directoryBrowser.switchingFolder
    && !session.stale
}

function clearImageSyncTimer(name: "imageEventReconnectTimer" | "imageSyncDebounceTimer" | "imageCalibrationTimer"): void {
  const timer = sync[name]
  if (timer == null) return
  window.clearTimeout(timer)
  sync[name] = null
}

function closeImageEventSource(): void {
  const source = sync.imageEventSource
  sync.imageEventSource = null
  sync.imageEventGeneration = null
  sync.imageEventConnected = false
  if (source) source.close()
}

export function stopImageRealtimeSync(): void {
  clearImageSyncTimer("imageEventReconnectTimer")
  clearImageSyncTimer("imageSyncDebounceTimer")
  clearImageSyncTimer("imageCalibrationTimer")
  sync.imageSyncPending = false
  sync.imageSyncAutoSelect = false
  closeImageEventSource()
}

export function scheduleImageCalibration(delay?: number): void {
  clearImageSyncTimer("imageCalibrationTimer")
  if (!imageSyncCanRun()) return
  const fallbackDelay = sync.imageEventConnected
    ? IMAGE_CALIBRATION_CONNECTED_MS
    : IMAGE_CALIBRATION_FALLBACK_MS
  sync.imageCalibrationTimer = window.setTimeout(() => {
    sync.imageCalibrationTimer = null
    scheduleSilentImageSync({ delay: 0, autoSelectFirst: true })
  }, delay == null ? fallbackDelay : delay)
}

export function scheduleSilentImageSync(options?: { delay?: number; autoSelectFirst?: boolean }): void {
  const settings = options ?? {}
  if (!imageSyncCanRun()) return
  sync.imageSyncAutoSelect = sync.imageSyncAutoSelect || Boolean(settings.autoSelectFirst)
  clearImageSyncTimer("imageCalibrationTimer")
  if (sync.imageSyncDebounceTimer != null && settings.delay !== 0) return
  clearImageSyncTimer("imageSyncDebounceTimer")
  const delay = Number.isFinite(Number(settings.delay))
    ? Math.max(0, Number(settings.delay))
    : IMAGE_SYNC_DEBOUNCE_MS
  sync.imageSyncDebounceTimer = window.setTimeout(() => {
    sync.imageSyncDebounceTimer = null
    const autoSelectFirst = sync.imageSyncAutoSelect
    sync.imageSyncAutoSelect = false
    void syncImagesSilently({ autoSelectFirst })
  }, delay)
}

async function syncImagesSilently(options?: { autoSelectFirst?: boolean }): Promise<boolean> {
  const settings = options ?? {}
  const session = useSessionStore()
  const images = useImagesStore()
  const editor = useEditorStore()
  if (!imageSyncCanRun()) return false
  if (editor.saving || editor.deleting) {
    scheduleSilentImageSync({
      delay: 500,
      autoSelectFirst: settings.autoSelectFirst,
    })
    return false
  }
  if (sync.imageSyncInFlight) {
    sync.imageSyncPending = true
    sync.imageSyncAutoSelect = sync.imageSyncAutoSelect || Boolean(settings.autoSelectFirst)
    return false
  }

  const requestedGeneration = session.directoryGeneration
  const listRevision = images.listRevision
  sync.imageSyncInFlight = true
  try {
    const payload = await listImages()
    if (
      document.hidden
      || requestedGeneration !== session.directoryGeneration
      || useDirectoryBrowserStore().switchingFolder
      || session.stale
      || editor.deleting
      || editor.saving
      || listRevision !== images.listRevision
    ) return false

    const payloadGeneration = parseDirectoryGeneration(payload)
    if (payloadGeneration != null && payloadGeneration !== requestedGeneration) {
      actions.markDirectoryStale(payload)
      return false
    }

    const incoming = normaliseImageItems(payload)
    if (editor.imageStateUncertain) {
      const remaining = incoming.find((item) => imageKey(item) === currentImageKey())
      if (!remaining) actions.clearCurrentImage()
      else {
        actions.applyDeletedImageState(currentImageKey(), {
          image_exists: true,
          annotation_exists: remaining.annotation_exists,
        })
      }
      editor.imageStateUncertain = false
    }

    const previousImage = editor.currentImage
    const merged = mergeImageItems({
      previousItems: images.items,
      incomingItems: incoming,
      currentImage: editor.currentImage,
      hasAttributeFilters: Object.keys(images.annotationFilters).length > 0,
      dirty: editor.dirty,
      draftImageIds: images.draftImageIds,
    })
    images.items = merged.items
    images.draftImageIds = merged.draftImageIds
    if (merged.currentCleared) actions.clearCurrentImage()
    else if (merged.currentImage) editor.currentImage = merged.currentImage
    images.applySummary(payload.summary)
    session.setServiceStatus("online", "服务正常")

    if (
      previousImage
      && editor.currentImage
      && (
        previousImage.modified_at !== editor.currentImage.modified_at
        || previousImage.size !== editor.currentImage.size
      )
    ) {
      actions.loadPreview(editor.currentImage)
    }

    const canAutoSelect = Boolean(settings.autoSelectFirst)
      && editor.hasSelectedImage
      && !editor.currentImage
      && !editor.loadingAnnotation
      && !editor.saving
    if (canAutoSelect && images.filtered.length) {
      await actions.selectImage(images.filtered[0]?.image_id ?? "", { skipPrompt: true })
    }
    if (Object.keys(images.annotationFilters).length) await actions.reconcileFilteredSelection()
    actions.onImagesSynced()
    return true
  } catch (error) {
    if (requestedGeneration !== session.directoryGeneration) return false
    if (error && typeof error === "object" && "code" in error && error.code === "data_directory_changed") {
      actions.markDirectoryStale("detail" in error ? (error as { detail?: unknown }).detail : error)
    }
    return false
  } finally {
    sync.imageSyncInFlight = false
    if (sync.imageSyncPending && imageSyncCanRun()) {
      const autoSelectFirst = sync.imageSyncAutoSelect
      sync.imageSyncPending = false
      sync.imageSyncAutoSelect = false
      scheduleSilentImageSync({ autoSelectFirst })
    } else {
      sync.imageSyncPending = false
      scheduleImageCalibration()
    }
  }
}

function scheduleImageEventReconnect(): void {
  clearImageSyncTimer("imageEventReconnectTimer")
  if (!imageSyncCanRun()) return
  const exponent = Math.max(0, Math.min(sync.imageEventFailures - 1, 5))
  const delay = Math.min(
    IMAGE_EVENT_RECONNECT_BASE_MS * (2 ** exponent),
    IMAGE_EVENT_RECONNECT_MAX_MS,
  )
  sync.imageEventReconnectTimer = window.setTimeout(() => {
    sync.imageEventReconnectTimer = null
    connectImageEvents()
  }, delay)
}

function eventSourceSupportsAddEventListener(source: EventSource): source is EventSource & {
  addEventListener: (type: string, listener: (event: MessageEvent<string>) => void) => void
} {
  return typeof source.addEventListener === "function"
}

function parseEventPayload(event: MessageEvent<string> | Event): Record<string, unknown> | null {
  const raw = "data" in event ? event.data : ""
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(String(raw))
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

function handleImageEvent(event: MessageEvent<string> | Event): void {
  const session = useSessionStore()
  if (sync.imageEventSource !== event.currentTarget && event.currentTarget != null) return
  if (session.stale) return
  const payload = parseEventPayload(event)
  const eventType = String((payload && payload.type) || ("type" in event ? event.type : "") || "")
  const eventGeneration = parseDirectoryGeneration(payload)
  if (eventGeneration != null && eventGeneration !== session.directoryGeneration) {
    actions.markDirectoryStale(payload)
    return
  }
  if (eventType === "directory-changed") {
    actions.markDirectoryStale(payload)
    return
  }
  if (eventType === "ready" || eventType === "heartbeat" || eventType === "keepalive" || eventType === "ping") {
    return
  }
  scheduleSilentImageSync({ autoSelectFirst: true })
}

function connectImageEvents(): void {
  const session = useSessionStore()
  if (typeof EventSource !== "function") {
    sync.imageEventFailures = Math.max(1, sync.imageEventFailures)
    scheduleImageCalibration(IMAGE_CALIBRATION_FALLBACK_MS)
    return
  }
  if (!imageSyncCanRun()) return
  const generation = session.directoryGeneration
  if (generation == null) return
  if (sync.imageEventSource && sync.imageEventGeneration === generation) return

  closeImageEventSource()
  const source = new EventSource(`${API_ROOT}${imageEventsPath()}`)
  sync.imageEventSource = source
  sync.imageEventGeneration = generation
  source.onopen = () => {
    if (sync.imageEventSource !== source) return
    sync.imageEventConnected = true
    sync.imageEventFailures = 0
    scheduleSilentImageSync({ delay: 0, autoSelectFirst: true })
  }
  source.onmessage = (event) => handleImageEvent(event)
  if (eventSourceSupportsAddEventListener(source)) {
    for (const name of EVENT_NAMES) {
      source.addEventListener(name, (event) => handleImageEvent(event))
    }
  }
  source.onerror = () => {
    if (sync.imageEventSource !== source) return
    closeImageEventSource()
    sync.imageEventFailures += 1
    scheduleImageEventReconnect()
    scheduleImageCalibration(IMAGE_CALIBRATION_FALLBACK_MS)
  }
}

export function startImageRealtimeSync(): void {
  connectImageEvents()
  scheduleImageCalibration()
}

function onVisibilityChange(): void {
  if (document.hidden) {
    stopImageRealtimeSync()
    return
  }
  startImageRealtimeSync()
  scheduleSilentImageSync({ delay: 0, autoSelectFirst: true })
}

function onPageHide(): void {
  stopImageRealtimeSync()
}

export function useImageEvents(): void {
  onMounted(() => {
    document.addEventListener("visibilitychange", onVisibilityChange)
    window.addEventListener("pagehide", onPageHide)
  })
  onUnmounted(() => {
    document.removeEventListener("visibilitychange", onVisibilityChange)
    window.removeEventListener("pagehide", onPageHide)
    stopImageRealtimeSync()
  })
}
