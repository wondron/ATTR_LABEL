<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'
import { useImagesStore } from '@/stores/images'
import ImageListItem from './ImageListItem.vue'

const images = useImagesStore()
const listRef = useTemplateRef<HTMLElement>('listRef')

watch(
  () => images.filtered,
  async () => {
    const list = listRef.value
    if (!list) return
    const scrollTop = list.scrollTop
    const focusedId =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.imageId : undefined
    await nextTick()
    if (focusedId) {
      const focused = list.querySelector<HTMLElement>(`.image-item[data-image-id="${CSS.escape(focusedId)}"]`)
      focused?.focus({ preventScroll: true })
    }
    list.scrollTop = scrollTop
  },
)
</script>

<template>
  <div ref="listRef" class="image-list" id="imageList" role="listbox" aria-label="图像文件">
    <div v-if="images.listLoading" class="list-placeholder" id="listPlaceholder">
      <span class="spinner" aria-hidden="true"></span>
      <p>正在读取图像列表…</p>
    </div>
    <div v-else-if="!images.filtered.length" class="empty-list">
      <strong>{{ images.items.length ? '没有匹配的图像' : '目录中没有图像' }}</strong>
      <p>{{ images.items.length ? '请调整文件名、标注状态或数据筛查条件。' : '当前文件夹中没有支持的图像。' }}</p>
    </div>
    <ImageListItem v-else v-for="item in images.filtered" :key="item.image_id" :item="item" />
  </div>
</template>
