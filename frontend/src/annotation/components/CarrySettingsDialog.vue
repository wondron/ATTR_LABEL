<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { CARRY_FIELDS, DEFAULT_CARRY_FIELDS, carryFieldLabel, carryListText } from '@/domain/carry'
import { useCarrySettingsStore } from '@/stores/carrySettings'
import { useWorkspaceStore } from '@/stores/workspace'

const workspace = useWorkspaceStore()
const carrySettings = useCarrySettingsStore()
const dialogRef = ref<HTMLDialogElement | null>(null)

const summary = computed(() => {
  const list = carryListText(carrySettings.fields)
  return list ? `将带入${list}。` : '未勾选任何属性：只保存并进入下一张，不带入。'
})

const defaultText = `默认带入${carryListText(DEFAULT_CARRY_FIELDS)}。`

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
    workspace.closeCarrySettings()
  }
}

function onCancel(event: Event): void {
  event.preventDefault()
  workspace.closeCarrySettings()
}
</script>

<template>
  <dialog
    ref="dialogRef"
    class="annotation-filter-dialog carry-settings-dialog"
    id="carrySettingsDialog"
    aria-labelledby="carrySettingsTitle"
    aria-describedby="carrySettingsDescription"
    @cancel="onCancel"
    @click="onBackdropClick"
  >
    <div class="annotation-filter-modal">
      <header class="statistics-modal-header">
        <div class="statistics-modal-heading">
          <span class="eyebrow">这台电脑的设置</span>
          <h2 id="carrySettingsTitle">带入设置</h2>
          <p id="carrySettingsDescription">勾选按 R 或点击“保存并带入下一张”时带到下一张的属性。设置保存在这台电脑的浏览器中，不影响其他电脑。</p>
        </div>
        <button type="button" class="dialog-close-button" id="closeCarrySettingsButton" aria-label="关闭带入设置" title="关闭（Esc）" @click="workspace.closeCarrySettings()"><AppIcon name="close" :size="18" /></button>
      </header>
      <div class="annotation-filter-body">
        <fieldset class="carry-settings-fields" id="carrySettingsFields">
          <legend class="sr-only">带入下一张的属性</legend>
          <label v-for="field in CARRY_FIELDS" :key="field" class="annotation-filter-choice carry-settings-choice">
            <input
              type="checkbox"
              name="carry_fields"
              :value="field"
              :checked="carrySettings.isCarried(field)"
              @change="carrySettings.setFieldCarried(field, ($event.target as HTMLInputElement).checked)"
            >
            <span>{{ carryFieldLabel(field) }}</span>
          </label>
        </fieldset>
        <p class="annotation-filter-help carry-settings-help">只填入下一张还是默认值的属性；下一张已有不同的值时保留原值并提示。带入的内容是未保存的修改，保存后才写入 JSON。{{ defaultText }}</p>
        <p v-if="carrySettings.storageFailed" class="field-error carry-settings-warning" role="alert">浏览器不允许保存设置，本次修改只在当前页面有效，刷新后恢复。</p>
      </div>
      <footer class="annotation-filter-footer">
        <div class="annotation-filter-actions">
          <p class="carry-settings-summary" id="carrySettingsSummary" role="status">{{ summary }}</p>
          <span class="annotation-filter-action-spacer"></span>
          <button type="button" class="button button--subtle" id="resetCarrySettingsButton" :disabled="carrySettings.isDefault" @click="carrySettings.resetToDefault()">恢复默认</button>
          <button type="button" class="button button--primary" id="doneCarrySettingsButton" @click="workspace.closeCarrySettings()">完成</button>
        </div>
      </footer>
    </div>
  </dialog>
</template>
