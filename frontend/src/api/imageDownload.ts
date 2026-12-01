import { ANNOTATION_UI_HEADER, requestBlob, withGeneration } from './http'
import type { ImageDownloadRequest } from './types'

export function downloadImageFile(imageId: string): Promise<{ blob: Blob; response: Response }> {
  const path = withGeneration(
    `/image?image_id=${encodeURIComponent(imageId)}&download=true`,
  )
  return requestBlob(path)
}

export function downloadImageArchive(imageIds: string[]): Promise<{ blob: Blob; response: Response }> {
  const body: ImageDownloadRequest = { image_ids: imageIds }
  return requestBlob(withGeneration('/images/download'), {
    method: 'POST',
    json: body,
    headers: { 'X-Requested-With': ANNOTATION_UI_HEADER },
  })
}
