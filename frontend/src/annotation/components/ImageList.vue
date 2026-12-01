<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { observeElementRect, useVirtualizer, type VirtualItem, type Virtualizer } from '@tanstack/vue-virtual'
import type { ImageListItem as ImageRow } from '@/api/types'
import { imageKey } from '@/domain/images'
import { useImagesStore } from '@/stores/images'
import ImageListItem from './ImageListItem.vue'


function observeListRect(
  instance: Virtualizer<HTMLElement, Element>,
  cb: (rect: { width: number; height: number }) => void,
): void | (() => void) {
  return observeElementRect(instance as unknown as Parameters<typeof observeElementRect>[0], (rect) => {
    cb({
      width: rect.width > 0 ? rect.width : 280,
      height: rect.height > 0 ? rect.height : 600,
    })
  })
}

const ROW_HEIGHT = 36
const ITEM_WIDTH = 190
const VIRTUALIZE_AFTER = 80
const NARROW_QUERY = '(max-width: 680px)'

const images = useImagesStore()
const listRef = useTemplateRef<HTMLElement>('listRef')
const narrow = ref(false)
const focusedImageId = ref<string | undefined>()

function syncNarrow(): void {
  narrow.value = window.matchMedia(NARROW_QUERY).matches
}

const virtualized = computed(() => images.filtered.length > VIRTUALIZE_AFTER)
const itemSize = computed(() => (narrow.value ? ITEM_WIDTH : ROW_HEIGHT))

const virtualizer = useVirtualizer(
  computed(() => ({
    count: virtualized.value ? images.filtered.length : 0,
    getScrollElement: () => listRef.value,
    estimateSize: () => itemSize.value,
    overscan: 12,
    horizontal: narrow.value,
    enabled: virtualized.value,
    getItemKey: (index: number) => images.filtered[index]?.image_id ?? index,
    initialRect: { width: 280, height: 600 },
    observeElementRect: observeListRect,
  })),
)

const virtualRows = computed(() => {
  const rows = virtualizer.value.getVirtualItems()
  if (!virtualized.value) return rows
  const size = itemSize.value
  const seen = new Set(rows.map((row) => row.index))
  const extras: VirtualItem[] = []
  const focusId = focusedImageId.value
  if (focusId) {
    const index = images.filtered.findIndex((item) => imageKey(item) === focusId)
    if (index >= 0 && !seen.has(index)) {
      extras.push({
        key: images.filtered[index]?.image_id ?? index,
        index,
        start: index * size,
        end: index * size + size,
        size,
        lane: 0,
      })
    }
  }
  return extras.length ? [...rows, ...extras] : rows
})

const renderedVirtualRows = computed(() => {
  const rows: Array<{ row: VirtualItem; item: ImageRow }> = []
  for (const row of virtualRows.value) {
    const item = images.filtered[row.index]
    if (item) rows.push({ row, item })
  }
  return rows
})

const virtualizerStyle = computed(() => {
  const total = virtualizer.value.getTotalSize()
  if (narrow.value) {
    return {
      position: 'relative' as const,
      height: '100%',
      width: `${total}px`,
    }
  }
  return {
    position: 'relative' as const,
    width: '100%',
    height: `${total}px`,
  }
})

function virtualItemStyle(row: VirtualItem): Record<string, string> {
  if (narrow.value) {
    return {
      position: 'absolute',
      top: '0',
      left: '0',
      height: '100%',
      width: `${row.size}px`,
      transform: `translateX(${row.start}px)`,
    }
  }
  return {
    position: 'absolute',
    top: '0',
    left: '0',
    width: '100%',
    height: `${row.size}px`,
    transform: `translateY(${row.start}px)`,
  }
}

watch(
  () => images.filtered,
  async () => {
    const list = listRef.value
    if (!list) return
    const scrollTop = list.scrollTop
    const scrollLeft = list.scrollLeft
    focusedImageId.value =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.imageId : undefined
    await nextTick()
    list.scrollTop = scrollTop
    list.scrollLeft = scrollLeft
    await nextTick()
    if (focusedImageId.value) {
      const focused = list.querySelector<HTMLElement>(`.image-item[data-image-id="${CSS.escape(focusedImageId.value)}"]`)
      focused?.focus({ preventScroll: true })
    }
  },
)

let media: MediaQueryList | undefined

function onMediaChange(): void {
  syncNarrow()
}

onMounted(() => {
  syncNarrow()
  media = window.matchMedia(NARROW_QUERY)
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', onMediaChange)
  } else {
    media.addListener(onMediaChange)
  }
})

onUnmounted(() => {
  if (!media) return
  if (typeof media.removeEventListener === 'function') {
    media.removeEventListener('change', onMediaChange)
  } else {
    media.removeListener(onMediaChange)
  }
})
</script>

<template>
  <div
    ref="listRef"
    class="image-list"
    :class="{ 'image-list--virtual': virtualized, 'image-list--virtual-horizontal': virtualized && narrow }"
    id="imageList"
    role="listbox"
    aria-label="图像文件"
  >
    <div v-if="images.listLoading" class="list-placeholder" id="listPlaceholder">
      <span class="spinner" aria-hidden="true"></span>
      <p>正在读取图像列表…</p>
    </div>
    <div v-else-if="!images.filtered.length" class="empty-list">
      <strong>{{ images.items.length ? '没有匹配的图像' : '目录中没有图像' }}</strong>
      <p>{{ images.items.length ? '请调整文件名、标注状态或数据筛查条件。' : '当前文件夹中没有支持的图像。' }}</p>
    </div>
    <template v-else-if="!virtualized">
      <ImageListItem v-for="item in images.filtered" :key="item.image_id" :item="item" />
    </template>
    <div v-else class="image-list-virtual" :class="{ 'image-list-virtual--horizontal': narrow }" :style="virtualizerStyle">
      <div
        v-for="entry in renderedVirtualRows"
        :key="String(entry.row.key)"
        class="image-list-virtual-item"
        :style="virtualItemStyle(entry.row)"
      >
        <ImageListItem :item="entry.item" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.image-list-virtual {
  position: relative;
  width: 100%;
}

.image-list-virtual--horizontal {
  flex: 0 0 auto;
  width: auto;
  height: 100%;
}

.image-list-virtual-item {
  position: absolute;
  top: 0;
  left: 0;
}

.image-list-virtual-item :deep(.image-item),
.image-list-virtual-item :deep(.image-item-wrap) {
  height: 100%;
}
</style>
