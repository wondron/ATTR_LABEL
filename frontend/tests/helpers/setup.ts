function ensureDialogMethods(): void {
  const dialog = globalThis.HTMLDialogElement
  if (!dialog) {
    return
  }
  const proto = dialog.prototype
  if (typeof proto.showModal !== 'function') {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  }
  if (typeof proto.close !== 'function') {
    proto.close = function close(this: HTMLDialogElement, returnValue?: string) {
      if (returnValue !== undefined) {
        this.returnValue = returnValue
      }
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
}

ensureDialogMethods()
