<script setup lang="ts">
import { computed } from 'vue'
import type { ImageListItem } from '@/api/types'
import { imageKey, imageStatus, type ImageStatus } from '@/domain/images'
import { useEditorStore } from '@/stores/editor'
import { useGuardsStore } from '@/stores/guards'
import { useSelectionStore } from '@/stores/selection'
import { useImagesStore } from '@/stores/images'
import { useWorkspaceStore } from '@/stores/workspace'

const props = defineProps<{ item: ImageListItem }>()

const labels: Record<ImageStatus, string> = {
  labeled: '已标注',
  unlabeled: '未标注',
  invalid: 'JSON 异常',
  draft: '待审核草稿',
}

const images = useImagesStore()
const editor = useEditorStore()
const guards = useGuardsStore()
const workspace = useWorkspaceStore()
const selection = useSelectionStore()

const key = computed(() => imageKey(props.item))
const status = computed(() => imageStatus(props.item, images.draftImageIds))
const selected = computed(() => Boolean(editor.currentImage && imageKey(editor.currentImage) === key.value))
const checked = computed(() => selection.isSelected(key.value))

function onCheckClick(event: MouseEvent): void {
  // 不能 preventDefault：浏览器会在被取消的 click 结束后把勾选恢复原状，复选框就看不到选中。
  event.stopPropagation()
  workspace.toggleSelectedImage(key.value, event.shiftKey)
  // 以选择状态为准（例如被拒绝切换时恢复原状）
  ;(event.currentTarget as HTMLInputElement).checked = selection.isSelected(key.value)
}
</script>

<template>
  <div
    v-if="selection.active"
    class="image-item-wrap"
    :class="{ 'image-item-wrap--checked': checked }"
  >
    <label class="image-item-check">
      <input
        type="checkbox"
        :aria-label="`选择 ${String(item.name || item.image_id)}`"
        :checked="checked"
        :disabled="guards.selectionCheckboxDisabled"
        @click="onCheckClick"
      >
    </label>
    <button
      type="button"
      class="image-item"
      role="option"
      :aria-selected="selected ? 'true' : 'false'"
      :data-image-id="key"
      :data-status="status"
      :title="String(item.name || item.image_id)"
      :disabled="guards.listItemDisabled"
      @click="workspace.selectImage(item.image_id)"
    >
      <span :class="`state-dot state-dot--${status}`" aria-hidden="true"></span>
      <span class="image-item-name">{{ String(item.name || item.image_id) }}</span>
      <span :class="`image-item-state image-item-state--${status}`">{{ labels[status] }}</span>
    </button>
  </div>
  <button
    v-else
    type="button"
    class="image-item"
    role="option"
    :aria-selected="selected ? 'true' : 'false'"
    :data-image-id="key"
    :data-status="status"
    :title="String(item.name || item.image_id)"
    :disabled="guards.listItemDisabled"
    @click="workspace.selectImage(item.image_id)"
  >
    <span :class="`state-dot state-dot--${status}`" aria-hidden="true"></span>
    <span class="image-item-name">{{ String(item.name || item.image_id) }}</span>
    <span :class="`image-item-state image-item-state--${status}`">{{ labels[status] }}</span>
  </button>
</template>

<style scoped>
.image-item-wrap {
  display: flex;
  align-items: center;
  width: 100%;
  border-radius: var(--radius-sm);
  transition: background-color 120ms ease;
}

.image-item-wrap .image-item {
  flex: 1 1 auto;
  min-width: 0;
  padding-left: 6px;
}

/* 整个左侧区域都可点，比单独的小复选框好点中 */
.image-item-check {
  display: flex;
  flex: 0 0 30px;
  align-self: stretch;
  align-items: center;
  justify-content: center;
  width: 30px;
  margin: 0;
  cursor: pointer;
}

.image-item-check input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--primary);
}

.image-item-wrap--checked {
  background: var(--primary-soft);
}

.image-item-wrap--checked .image-item:not([aria-selected="true"]):hover {
  background: transparent;
}
</style>
