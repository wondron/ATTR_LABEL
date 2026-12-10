<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspaceStore } from '@/stores/workspace'

/** 单选的选项按钮，外观与多选的 ChoiceGroup 相同。 */
const props = defineProps<{
  field: 'data_type'
  options: readonly string[]
  selected: string
}>()

const workspace = useWorkspaceStore()
const allOptions = computed(() => {
  const values = [...props.options]
  if (props.selected && !values.includes(props.selected)) values.push(props.selected)
  return values
})

function labelFor(value: string): string {
  return props.options.includes(value) ? value : `${value}（无效）`
}

function isInvalid(value: string): boolean {
  return !props.options.includes(value)
}
</script>

<template>
  <div class="choice-grid" role="radiogroup">
    <label
      v-for="(value, index) in allOptions"
      :key="`${field}-${value}`"
      class="choice-chip"
      :class="{ 'choice-chip--invalid': isInvalid(value) }"
    >
      <input
        type="radio"
        :name="field"
        :value="value"
        :id="`${field}-${index}`"
        :checked="selected === value"
        @change="workspace.updateField(field, value)"
      >
      <span>{{ labelFor(value) }}</span>
    </label>
  </div>
</template>
