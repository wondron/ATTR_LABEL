<script setup lang="ts">
import { onMounted } from 'vue'
import { useBeforeUnload } from '@/composables/useBeforeUnload'
import { useImageEvents } from '@/composables/useImageEvents'
import { useShortcuts } from '@/composables/useShortcuts'
import { useWorkspaceStore } from '@/stores/workspace'
import AnnotationFilterDialog from './components/AnnotationFilterDialog.vue'
import AnnotationPanel from './components/AnnotationPanel.vue'
import DirectoryDialog from './components/DirectoryDialog.vue'
import ImageSidebar from './components/ImageSidebar.vue'
import StatisticsDialog from './components/StatisticsDialog.vue'
import ToastRegion from './components/ToastRegion.vue'
import TopBar from './components/TopBar.vue'
import ViewerPanel from './components/ViewerPanel.vue'

const workspace = useWorkspaceStore()
useShortcuts()
useBeforeUnload()
useImageEvents()

onMounted(() => {
  void workspace.initialise()
})
</script>

<template>
  <a class="skip-link" href="#annotationForm">跳到标注表单</a>
  <div class="app-shell">
    <TopBar />
    <main class="workspace">
      <ImageSidebar />
      <ViewerPanel />
      <AnnotationPanel />
    </main>
  </div>
  <AnnotationFilterDialog />
  <StatisticsDialog />
  <DirectoryDialog />
  <ToastRegion />
</template>
