<script setup lang="ts">
import AppIcon from '@/components/AppIcon.vue'
import { useToastsStore } from '@/stores/toasts'

const toasts = useToastsStore()
</script>

<template>
  <div class="toast-region" id="toastRegion" aria-live="polite" aria-atomic="true">
    <div
      v-for="toast in toasts.items"
      :key="toast.id"
      :class="`toast toast--${toast.type}`"
      :role="toast.type === 'error' ? 'alert' : 'status'"
    >
      <div class="toast-copy">
        <strong>{{ toast.title }}</strong>
        <p>{{ toast.message }}</p>
      </div>
      <button type="button" aria-label="关闭提示" @click="toasts.dismiss(toast.id)"><AppIcon name="close" :size="14" /></button>
    </div>
  </div>
</template>
