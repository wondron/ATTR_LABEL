<script setup lang="ts">
import AppIcon from '@/components/AppIcon.vue'
import { useGuardsStore } from '@/stores/guards'
import { useImagesStore } from '@/stores/images'
import { useSelectionStore } from '@/stores/selection'
import { useWorkspaceStore } from '@/stores/workspace'
import ImageList from './ImageList.vue'
import ListTools from './ListTools.vue'

const images = useImagesStore()
const selection = useSelectionStore()
const guards = useGuardsStore()
const workspace = useWorkspaceStore()
</script>

<template>
  <aside class="image-sidebar" aria-label="图像列表">
    <div class="sidebar-heading">
      <h1>图像列表</h1>
      <div class="sidebar-heading-meta">
        <span class="visible-count" id="visibleCount">{{ images.visibleCountText }}</span>
        <button
          type="button"
          id="multiSelectToggle"
          class="button button--subtle button--compact"
          :aria-pressed="selection.active ? 'true' : 'false'"
          :disabled="guards.multiSelectToggleDisabled"
          @click="workspace.toggleMultiSelect"
        >
          <AppIcon name="list" :size="14" />{{ selection.active ? '退出多选' : '多选' }}
        </button>
      </div>
    </div>
    <ListTools />
    <ImageList />
  </aside>
</template>

<style scoped>
.sidebar-heading-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
</style>
