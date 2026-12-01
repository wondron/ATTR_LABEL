import { useEditorStore } from '@/stores/editor'
import { useGuardsStore } from '@/stores/guards'

function previewElement(): HTMLImageElement | null {
  return document.getElementById('previewImage') as HTMLImageElement | null
}

function stageElement(): HTMLElement | null {
  return document.getElementById('imageStage')
}

export function applyZoom(): void {
  const editor = useEditorStore()
  const image = previewElement()
  if (!image?.naturalWidth || !image.naturalHeight) return
  const scale = editor.fitScale * editor.zoomFactor
  image.style.width = `${Math.max(1, Math.round(image.naturalWidth * scale))}px`
  image.style.height = `${Math.max(1, Math.round(image.naturalHeight * scale))}px`
  const actualPercent = Math.round(scale * 100)
  editor.zoomText = editor.zoomFactor === 1 ? `适应 ${actualPercent}%` : `${actualPercent}%`
}

export function fitImage(): void {
  const editor = useEditorStore()
  const image = previewElement()
  const stage = stageElement()
  if (!image?.naturalWidth || !image.naturalHeight || !stage) return
  const availableWidth = Math.max(80, stage.clientWidth - 48)
  const availableHeight = Math.max(80, stage.clientHeight - 64)
  editor.fitScale = Math.min(availableWidth / image.naturalWidth, availableHeight / image.naturalHeight, 1)
  editor.zoomFactor = 1
  applyZoom()
}

export function changeZoom(multiplier: number): void {
  const editor = useEditorStore()
  const guards = useGuardsStore()
  if (multiplier < 1 && guards.zoomOutDisabled) return
  if (multiplier > 1 && guards.zoomInDisabled) return
  editor.zoomFactor = Math.max(0.35, Math.min(6, editor.zoomFactor * multiplier))
  applyZoom()
}

export function handleStageResize(): void {
  const editor = useEditorStore()
  const image = previewElement()
  if (!image || image.hidden || editor.zoomFactor !== 1) return
  fitImage()
}

export function useZoom(): {
  fitImage: typeof fitImage
  applyZoom: typeof applyZoom
  changeZoom: typeof changeZoom
  handleStageResize: typeof handleStageResize
} {
  return { fitImage, applyZoom, changeZoom, handleStageResize }
}
