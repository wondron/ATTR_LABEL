<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import {
  annotationFilterButtonLabel,
  annotationFilterDefinitions,
  annotationFilterHoverText,
  annotationFilterSummaryText,
} from '@/domain/filters'
import { useDownloadsStore } from '@/stores/downloads'
import { useGuardsStore } from '@/stores/guards'
import { useImagesStore } from '@/stores/images'
import { useSessionStore } from '@/stores/session'
import { useSelectionStore } from '@/stores/selection'
import { useWorkspaceStore } from '@/stores/workspace'

const images = useImagesStore()
const guards = useGuardsStore()
const workspace = useWorkspaceStore()
const selection = useSelectionStore()
const downloads = useDownloadsStore()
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
      <AppIcon name="search" :size="15" />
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
        <AppIcon name="filter" :size="14" />{{ filterButtonLabel }}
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
    <div class="selection-bar" id="selectionBar" :hidden="!selection.active">
      <span
        id="selectionSummary"
        role="status"
        aria-live="polite"
        :class="{ 'selection-summary--over': selection.overLimit }"
      >{{ selection.summaryText }}</span>
      <button
        type="button"
        id="selectAllButton"
        class="button button--subtle button--compact"
        :title="selection.selectAllTitle"
        :disabled="guards.selectAllDisabled"
        @click="workspace.selectAllFiltered"
      >
        全选
      </button>
      <button
        type="button"
        id="clearSelectionButton"
        class="button button--subtle button--compact"
        :disabled="guards.clearSelectionDisabled"
        @click="workspace.clearImageSelection"
      >
        清空
      </button>
      <button
        type="button"
        id="downloadSelectedButton"
        class="button button--secondary button--compact"
        :disabled="guards.downloadSelectedDisabled"
        :aria-busy="downloads.currentTask === 'selection' ? 'true' : 'false'"
        @click="workspace.downloadSelectedImages"
      >
        <AppIcon name="download" :size="14" />{{ downloads.currentTask === 'selection' ? '正在打包…' : '下载所选' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
/* 多选工具条：已选数量单独一行，下面是 全选 / 清空 / 下载所选 */
.selection-bar {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--primary-line);
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
}

#selectionSummary {
  grid-column: 1 / -1;
  min-width: 0;
  color: var(--primary-dark);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

#downloadSelectedButton:not(:disabled) {
  border-color: var(--action-line);
  color: var(--action-ink);
  background: var(--action);
}

#downloadSelectedButton:not(:disabled):hover {
  border-color: var(--action-line-hover);
  background: var(--action-hover);
}

#selectionSummary.selection-summary--over {
  color: var(--warning);
  font-weight: 650;
}
</style>
