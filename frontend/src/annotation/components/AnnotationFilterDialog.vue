<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import {
  annotationFilterDefinitions,
  availableFilterModes,
  type AnnotationFilters,
  type FilterMode,
} from '@/domain/filters'
import { useGuardsStore } from '@/stores/guards'
import { useImagesStore } from '@/stores/images'
import { useSessionStore } from '@/stores/session'
import { useWorkspaceStore } from '@/stores/workspace'

const images = useImagesStore()
const session = useSessionStore()
const workspace = useWorkspaceStore()
const guards = useGuardsStore()
const draft = ref<AnnotationFilters>({})
const dialogRef = ref<HTMLDialogElement | null>(null)

const definitions = computed(() => annotationFilterDefinitions(session.config, session.options))

function modeOf(name: string): FilterMode {
  return draft.value[name as keyof AnnotationFilters]?.mode ?? 'all'
}

function syncDraft(): void {
  draft.value = { ...images.annotationFilters }
  const error = document.getElementById('annotationFilterError')
  if (error) error.textContent = ''
}

function resetDraft(): void {
  draft.value = {}
  const error = document.getElementById('annotationFilterError')
  if (error) error.textContent = ''
}

function onModeChange(name: string, mode: string): void {
  const key = name as keyof AnnotationFilters
  if (mode === 'all') {
    const next = { ...draft.value }
    delete next[key]
    draft.value = next
  } else {
    draft.value = { ...draft.value, [key]: { ...draft.value[key], mode: mode as Exclude<FilterMode, 'all'> } }
  }
  const error = document.getElementById('annotationFilterError')
  if (error) error.textContent = ''
}

function onValueInput(name: string, value: string): void {
  const key = name as keyof AnnotationFilters
  const current = draft.value[key]
  const mode = current?.mode === 'contains' ? 'contains' : 'value'
  draft.value = { ...draft.value, [key]: { ...current, mode, value } }
  const error = document.getElementById('annotationFilterError')
  if (error) error.textContent = ''
}

function onChoiceChange(name: string, option: string, checked: boolean): void {
  const key = name as keyof AnnotationFilters
  const current = draft.value[key]
  const existing = current?.values ?? []
  const values = checked
    ? [...new Set([...existing, option])]
    : existing.filter((item) => item !== option)
  draft.value = { ...draft.value, [key]: { ...current, mode: 'value', values } }
  const error = document.getElementById('annotationFilterError')
  if (error) error.textContent = ''
}

function valuesHidden(name: string): boolean {
  const mode = modeOf(name)
  return mode !== 'value' && mode !== 'contains'
}

function onBackdropClick(event: MouseEvent): void {
  const dialog = dialogRef.value
  if (!dialog || event.target !== dialog) return
  const bounds = dialog.getBoundingClientRect()
  if (
    event.clientX < bounds.left
    || event.clientX > bounds.right
    || event.clientY < bounds.top
    || event.clientY > bounds.bottom
  ) {
    workspace.closeAnnotationFilter()
  }
}

function onCancel(event: Event): void {
  event.preventDefault()
  workspace.closeAnnotationFilter()
}

onMounted(() => {
  const dialog = dialogRef.value
  dialog?.addEventListener('opened', syncDraft)
})

onUnmounted(() => {
  const dialog = dialogRef.value
  dialog?.removeEventListener('opened', syncDraft)
})
</script>

<template>
  <dialog
    ref="dialogRef"
    class="annotation-filter-dialog"
    id="annotationFilterDialog"
    aria-labelledby="annotationFilterTitle"
    aria-describedby="annotationFilterDescription"
    @cancel="onCancel"
    @click="onBackdropClick"
    @close="workspace.closeAnnotationFilter()"
  >
    <form class="annotation-filter-modal" id="annotationFilterForm" novalidate @submit="workspace.applyAnnotationFilters">
      <header class="statistics-modal-header">
        <div class="statistics-modal-heading">
          <span class="eyebrow">按标注值查看图像</span>
          <h2 id="annotationFilterTitle">数据筛查</h2>
          <p id="annotationFilterDescription">不同属性需同时满足；多选属性命中任一所选值即可。未标注图像及缺失属性按默认值匹配。</p>
        </div>
        <button type="button" class="dialog-close-button" id="closeAnnotationFilterButton" aria-label="关闭数据筛查" title="关闭（Esc）" @click="workspace.closeAnnotationFilter()"><AppIcon name="close" :size="18" /></button>
      </header>
      <div class="annotation-filter-body">
        <p class="annotation-filter-help">按已保存的标注筛选，可与文件名、标注状态筛选同时使用。异常 JSON 不参与属性匹配。</p>
        <div class="annotation-filter-fields" id="annotationFilterFields">
          <div v-for="field in definitions" :key="field.name" class="annotation-filter-field">
            <label :for="`annotationFilterMode_${field.name}`">{{ field.label }}</label>
            <select
              :id="`annotationFilterMode_${field.name}`"
              :value="modeOf(field.name)"
              @change="onModeChange(field.name, ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="[value, text] in availableFilterModes(field)" :key="value" :value="value">{{ text }}</option>
            </select>
            <div
              class="annotation-filter-values"
              :id="field.multiple ? `annotationFilterChoices_${field.name}` : undefined"
              :role="field.multiple ? 'group' : undefined"
              :aria-label="`${field.label}筛选值`"
              :hidden="valuesHidden(field.name)"
            >
              <template v-if="field.multiple">
                <label v-for="option in field.options" :key="option" class="annotation-filter-choice">
                  <input
                    type="checkbox"
                    :value="option"
                    :checked="Boolean(draft[field.name]?.values?.includes(option))"
                    :disabled="valuesHidden(field.name)"
                    @change="onChoiceChange(field.name, option, ($event.target as HTMLInputElement).checked)"
                  >
                  <span>{{ option }}</span>
                </label>
              </template>
              <select
                v-else-if="field.options.length"
                :id="`annotationFilterValue_${field.name}`"
                :aria-label="`${field.label}筛选值`"
                :disabled="valuesHidden(field.name)"
                :value="draft[field.name]?.value != null ? String(draft[field.name]?.value) : field.options[0]"
                @change="onValueInput(field.name, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
              </select>
              <input
                v-else
                :id="`annotationFilterValue_${field.name}`"
                :aria-label="`${field.label}筛选值`"
                :type="field.numeric ? 'number' : 'text'"
                :step="field.decimal ? 'any' : '1'"
                :min="field.name === 'food_count' ? '0' : field.name === 'food_size' ? '1' : undefined"
                :placeholder="field.numeric ? '输入数值' : field.name === 'recipe_ingredients' ? '输入食材，例如：苹果' : '输入食物名称'"
                :disabled="valuesHidden(field.name)"
                :value="draft[field.name]?.value != null ? String(draft[field.name]?.value) : ''"
                @input="onValueInput(field.name, ($event.target as HTMLInputElement).value)"
                @change="onValueInput(field.name, ($event.target as HTMLInputElement).value)"
              >
            </div>
          </div>
        </div>
      </div>
      <footer class="annotation-filter-footer">
        <p class="field-error" id="annotationFilterError" role="alert"></p>
        <div class="annotation-filter-actions">
          <button type="button" class="button button--subtle" id="resetAnnotationFilterButton" @click="resetDraft">重置条件</button>
          <span class="annotation-filter-action-spacer"></span>
          <button type="button" class="button button--secondary" id="cancelAnnotationFilterButton" @click="workspace.closeAnnotationFilter()">取消</button>
          <button type="submit" class="button button--primary" id="applyAnnotationFilterButton" :disabled="guards.applyFilterDisabled">应用筛选</button>
        </div>
      </footer>
    </form>
  </dialog>
</template>
