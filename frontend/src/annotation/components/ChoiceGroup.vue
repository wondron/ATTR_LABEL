<script setup lang="ts">
import { computed } from 'vue'
import { normaliseMulti } from '@/domain/annotations'
import { useWorkspaceStore } from '@/stores/workspace'

const props = defineProps<{
  field: 'container_type' | 'accessory_type' | 'rack_level'
  options: readonly string[]
  selected: unknown
  compact?: boolean
}>()

const workspace = useWorkspaceStore()
const selectedValues = computed(() => normaliseMulti(props.selected, []))
const allOptions = computed(() => {
  const values = [...props.options]
  for (const value of selectedValues.value) {
    if (!values.includes(value)) values.push(value)
  }
  return values
})

function labelFor(value: string): string {
  return props.options.includes(value) ? value : `${value}（无效）`
}

function isInvalid(value: string): boolean {
  return !props.options.includes(value)
}

function onChange(value: string, checked: boolean): void {
  workspace.handleChoiceChange(props.field, value, checked)
}
</script>

<template>
  <div :class="['choice-grid', { 'choice-grid--compact': compact }]">
    <label
      v-for="(value, index) in allOptions"
      :key="`${field}-${value}`"
      class="choice-chip"
      :class="{ 'choice-chip--invalid': isInvalid(value) }"
    >
      <input
        type="checkbox"
        :name="field"
        :value="value"
        :id="`${field}-${index}`"
        :checked="selectedValues.includes(value)"
        @change="onChange(value, ($event.target as HTMLInputElement).checked)"
      >
      <span>{{ labelFor(value) }}</span>
    </label>
  </div>
</template>
