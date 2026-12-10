import { beforeEach } from 'vitest'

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

// 本机设置（如带入哪些属性）存在 localStorage 中；每个用例从空白开始，用例可以在挂载前写入
beforeEach(() => {
  // 部分用例在 node 环境中运行，没有 window
  if (typeof window !== 'undefined') window.localStorage.clear()
})
