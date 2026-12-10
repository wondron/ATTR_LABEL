import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { FieldName } from '@/api/types'
import {
  CARRY_STORAGE_KEY,
  DEFAULT_CARRY_FIELDS,
  orderCarryFields,
  parseCarryFields,
  sameCarryFields,
  serialiseCarryFields,
} from '@/domain/carry'

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null // 浏览器禁用了本地存储
  }
}

function readStoredFields(): FieldName[] {
  try {
    return parseCarryFields(storage()?.getItem(CARRY_STORAGE_KEY) ?? null)
  } catch {
    return [...DEFAULT_CARRY_FIELDS]
  }
}

/**
 * “保存并带入下一张”带入哪些属性。保存在这台电脑的浏览器中（localStorage），
 * 不经过后端，换一台电脑或换一个浏览器各自设置，互不影响。
 */
export const useCarrySettingsStore = defineStore('carrySettings', () => {
  const fields = ref<FieldName[]>(readStoredFields())
  /** 浏览器不允许保存时为 true：设置只对当前页面有效，刷新后恢复。 */
  const storageFailed = ref(false)

  const isDefault = computed(() => sameCarryFields(fields.value, DEFAULT_CARRY_FIELDS))

  function persist(next: FieldName[] | null): void {
    fields.value = next == null ? [...DEFAULT_CARRY_FIELDS] : orderCarryFields(next)
    try {
      const store = storage()
      if (!store) throw new Error('localStorage unavailable')
      // 恢复默认时删掉记录，以后默认值调整了也跟着变
      if (next == null) store.removeItem(CARRY_STORAGE_KEY)
      else store.setItem(CARRY_STORAGE_KEY, serialiseCarryFields(fields.value))
      storageFailed.value = false
    } catch {
      storageFailed.value = true
    }
  }

  function isCarried(field: FieldName): boolean {
    return fields.value.includes(field)
  }

  function setFieldCarried(field: FieldName, carried: boolean): void {
    const next = fields.value.filter((item) => item !== field)
    if (carried) next.push(field)
    persist(next)
  }

  function resetToDefault(): void {
    persist(null)
  }

  /** 同一台电脑上的其他标签页改了设置时跟着更新。 */
  function syncFromStorage(event: StorageEvent): void {
    if (event.key !== null && event.key !== CARRY_STORAGE_KEY) return
    fields.value = readStoredFields()
  }

  return {
    fields,
    storageFailed,
    isDefault,
    isCarried,
    setFieldCarried,
    resetToDefault,
    syncFromStorage,
  }
})
