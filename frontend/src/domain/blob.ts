export function fileNameFromImageId(imageId: string): string {
  return String(imageId || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || String(imageId || 'image')
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
