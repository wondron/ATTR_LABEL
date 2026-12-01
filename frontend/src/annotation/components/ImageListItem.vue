<script setup lang="ts">
import { computed } from 'vue'
import type { ImageListItem } from '@/api/types'
import { imageKey, imageStatus, type ImageStatus } from '@/domain/images'
import { useEditorStore } from '@/stores/editor'
import { useGuardsStore } from '@/stores/guards'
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

const key = computed(() => imageKey(props.item))
const status = computed(() => imageStatus(props.item, images.draftImageIds))
const selected = computed(() => Boolean(editor.currentImage && imageKey(editor.currentImage) === key.value))
</script>

<template>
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
</template>
