<script setup lang="ts">
import { computed } from 'vue'
import {
  annotationFilterButtonLabel,
  annotationFilterDefinitions,
  annotationFilterHoverText,
  annotationFilterSummaryText,
} from '@/domain/filters'
import { useGuardsStore } from '@/stores/guards'
import { useImagesStore } from '@/stores/images'
import { useSessionStore } from '@/stores/session'
import { useWorkspaceStore } from '@/stores/workspace'

const images = useImagesStore()
const guards = useGuardsStore()
const workspace = useWorkspaceStore()
const session = useSessionStore()

const filterCount = computed(() => Object.keys(images.annotationFilters).length)
const filterButtonLabel = computed(() => annotationFilterButtonLabel(filterCount.value))
const filterSummary = computed(() => annotationFilterSummaryText(filterCount.value, images.filtered.length))
const filterHover = computed(() => annotationFilterHoverText(
  images.annotationFilters,
  annotationFilterDefinitions(session.config, session.options),
))
</script>

<template>
  <div class="list-tools">
    <label class="search-box" for="imageSearch">
      <span aria-hidden="true"></span>
      <input
        id="imageSearch"
        type="search"
        placeholder="搜索文件名"
        autocomplete="off"
        :value="images.search"
        :disabled="guards.searchDisabled"
        @input="workspace.setSearch(($event.target as HTMLInputElement).value)"
      >
    </label>
    <div class="list-filter-row">
      <label class="filter-label" for="statusFilter">
        <span class="sr-only">按标注状态筛选</span>
        <select
          id="statusFilter"
          :value="images.statusFilter"
          :disabled="guards.statusFilterDisabled"
          @change="workspace.setStatusFilter(($event.target as HTMLSelectElement).value)"
        >
          <option value="all">全部状态</option>
          <option value="unlabeled">仅未标注</option>
          <option value="labeled">仅已标注</option>
          <option value="invalid">仅异常</option>
        </select>
      </label>
      <button
        type="button"
        class="button button--secondary button--compact"
        id="openFilterButton"
        aria-haspopup="dialog"
        aria-controls="annotationFilterDialog"
        :disabled="guards.openFilterDisabled"
        @click="workspace.openAnnotationFilter"
      >
        {{ filterButtonLabel }}
      </button>
    </div>
    <div class="annotation-filter-summary" id="annotationFilterSummaryRow" :hidden="!filterCount">
      <span id="annotationFilterSummary" role="status" aria-live="polite" :title="filterHover">{{ filterSummary }}</span>
      <button
        type="button"
        class="button button--subtle button--compact"
        id="clearAnnotationFilterButton"
        :disabled="guards.clearFilterDisabled"
        @click="workspace.commitAnnotationFilters({})"
      >
        清除
      </button>
    </div>
  </div>
</template>
