import { ANNOTATION_UI_HEADER, requestJson, withGeneration } from './http'
import type { DirectoryListing, SelectDirectoryRequest, SelectDirectoryResponse } from './types'

const browseHeaders = { 'X-Requested-With': ANNOTATION_UI_HEADER }

export function listDataDirectories(path?: string): Promise<DirectoryListing> {
  const suffix =
    path != null && path !== '' ? `?path=${encodeURIComponent(path)}` : ''
  return requestJson<DirectoryListing>(withGeneration(`/data-directories${suffix}`), {
    headers: browseHeaders,
  })
}

export function selectDataDirectory(
  body: SelectDirectoryRequest,
): Promise<SelectDirectoryResponse> {
  return requestJson<SelectDirectoryResponse>('/data-directory/select', {
    method: 'POST',
    json: body,
    headers: browseHeaders,
  })
}
