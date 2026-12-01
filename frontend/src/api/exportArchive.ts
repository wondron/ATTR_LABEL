import { requestBlob, withGeneration } from './http'

export function exportAnnotatedData(): Promise<{ blob: Blob; response: Response }> {
  return requestBlob(withGeneration('/export'))
}
