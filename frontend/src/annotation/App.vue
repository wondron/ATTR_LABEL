<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useBeforeUnload } from '@/composables/useBeforeUnload'
import { useImageEvents } from '@/composables/useImageEvents'
import { useShortcuts } from '@/composables/useShortcuts'
import { useCarrySettingsStore } from '@/stores/carrySettings'
import { useWorkspaceStore } from '@/stores/workspace'
import AnnotationFilterDialog from './components/AnnotationFilterDialog.vue'
import AnnotationPanel from './components/AnnotationPanel.vue'
import CarrySettingsDialog from './components/CarrySettingsDialog.vue'
import DirectoryDialog from './components/DirectoryDialog.vue'
import ImageSidebar from './components/ImageSidebar.vue'
import StatisticsDialog from './components/StatisticsDialog.vue'
import ToastRegion from './components/ToastRegion.vue'
import TopBar from './components/TopBar.vue'
import ViewerPanel from './components/ViewerPanel.vue'

const workspace = useWorkspaceStore()
const carrySettings = useCarrySettingsStore()
useShortcuts()
useBeforeUnload()
useImageEvents()

onMounted(() => {
  window.addEventListener('storage', carrySettings.syncFromStorage)
  void workspace.initialise()
})

onUnmounted(() => {
  window.removeEventListener('storage', carrySettings.syncFromStorage)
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
  <CarrySettingsDialog />
  <DirectoryDialog />
  <ToastRegion />
</template>
