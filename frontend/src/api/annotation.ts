import { requestJson, withGeneration } from './http'
import type { AnnotationResponse, SaveAnnotationRequest } from './types'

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
