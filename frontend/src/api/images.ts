import { ANNOTATION_UI_HEADER, requestJson, withGeneration } from './http'
import type { DeleteImageResponse, ImageListResponse } from './types'

export function listImages(): Promise<ImageListResponse> {
  return requestJson<ImageListResponse>(withGeneration('/images'))
}

export function deleteImage(imageId: string): Promise<DeleteImageResponse> {
  const path = withGeneration(`/image?image_id=${encodeURIComponent(imageId)}`)
  return requestJson<DeleteImageResponse>(path, {
    method: 'DELETE',
    headers: { 'X-Requested-With': ANNOTATION_UI_HEADER },
  })
}

export function imagePreviewPath(
  imageId: string,
  cacheKey: { modified_at: string; size: number },
  retry?: number,
): string {
  const params = new URLSearchParams({
    image_id: imageId,
    v: `${cacheKey.modified_at}:${cacheKey.size}`,
  })
  if (retry != null) params.set('retry', String(retry))
  return withGeneration(`/image?${params.toString()}`)
}

export function imageEventsPath(): string {
  return withGeneration('/image-events')
}
