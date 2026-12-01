import { ref } from 'vue'
import { defineStore } from 'pinia'

export type ToastType = 'info' | 'success' | 'warning' | 'error'

export type ToastItem = {
  id: number
  title: string
  message: string
  type: ToastType
}

let nextToastId = 1

export const useToastsStore = defineStore('toasts', () => {
  const items = ref<ToastItem[]>([])
  const timers = new Map<number, number>()

  function dismiss(id: number): void {
    const timer = timers.get(id)
    if (timer != null) {
      window.clearTimeout(timer)
      timers.delete(id)
    }
    items.value = items.value.filter((item) => item.id !== id)
  }

  function show(title: string, message: string, type: ToastType = 'info', duration?: number): void {
    const id = nextToastId
    nextToastId += 1
    items.value = [...items.value, { id, title, message, type }]
    const timeout = window.setTimeout(() => dismiss(id), duration ?? 4200)
    timers.set(id, timeout)
  }

  function clearAll(): void {
    for (const timer of timers.values()) window.clearTimeout(timer)
    timers.clear()
    items.value = []
  }

  return { items, show, dismiss, clearAll }
})
