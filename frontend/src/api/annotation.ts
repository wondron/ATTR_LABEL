import { ANNOTATION_UI_HEADER, requestJson, withGeneration } from './http'
import type { AnnotationResponse, DeleteImageResponse, SaveAnnotationRequest } from './types'

export function getAnnotation(imageId: string): Promise<AnnotationResponse> {
  return requestJson<AnnotationResponse>(
    withGeneration(`/annotation?image_id=${encodeURIComponent(imageId)}`),
  )
}

export function saveAnnotation(
  imageId: string,
  body: SaveAnnotationRequest,
): Promise<AnnotationResponse> {
  return requestJson<AnnotationResponse>(
    withGeneration(`/annotation?image_id=${encodeURIComponent(imageId)}`),
    { method: 'PUT', json: body },
  )
}

export function deleteImage(imageId: string): Promise<DeleteImageResponse> {
  return requestJson<DeleteImageResponse>(
    withGeneration(`/image?image_id=${encodeURIComponent(imageId)}`),
    {
      method: 'DELETE',
      headers: { 'X-Requested-With': ANNOTATION_UI_HEADER },
    },
  )
}
