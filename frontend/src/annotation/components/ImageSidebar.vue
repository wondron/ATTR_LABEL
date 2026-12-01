<script setup lang="ts">
import { useImagesStore } from '@/stores/images'
import ImageList from './ImageList.vue'
import ListTools from './ListTools.vue'

const images = useImagesStore()
</script>

<template>
  <aside class="image-sidebar" aria-label="图像列表">
    <div class="sidebar-heading">
      <h1>图像列表</h1>
      <span class="visible-count" id="visibleCount">{{ images.visibleCountText }}</span>
    </div>
    <ListTools />
    <ImageList />
  </aside>
</template>
