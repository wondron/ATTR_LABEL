<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { carryListText } from '@/domain/carry'
import { annotationVersionBadge } from '@/domain/fields'
import { useCarrySettingsStore } from '@/stores/carrySettings'
import { useEditorStore } from '@/stores/editor'
import { useGuardsStore } from '@/stores/guards'
import { useSessionStore } from '@/stores/session'
import { useWorkspaceStore } from '@/stores/workspace'
import AnnotationForm from './AnnotationForm.vue'

const editor = useEditorStore()
const guards = useGuardsStore()
const session = useSessionStore()
const workspace = useWorkspaceStore()
const carrySettings = useCarrySettingsStore()

const bannerClass = computed(() => {
  const type = editor.bannerType
  return type && type !== 'info' ? `status-banner status-banner--${type}` : 'status-banner'
})

const bannerIcon = computed(() => {
  if (editor.bannerType === 'success') return 'check'
  return ['unlabeled', 'warning', 'error'].includes(editor.bannerType) ? 'alert' : 'info'
})

const saveStateClass = computed(() => {
  const mode = editor.saveStateMode
  return mode ? `save-state save-state--${mode}` : 'save-state'
})

const versionText = computed(() => annotationVersionBadge(session.config?.annotation_version))

/** 本机设置的带入属性，例如“食物名称、菜谱名称和设备型号”。 */
const carryList = computed(() => carryListText(carrySettings.fields))

const carryButtonTitle = computed(() => carryList.value
  ? `保存后进入下一张，并把本张的${carryList.value}带入下一张；下一张已有值时保留原值。快捷键 R`
  : '保存后进入下一张；这台电脑没有勾选要带入的属性，可在“带入设置”中选择。快捷键 R')

const carrySummaryText = computed(() => carryList.value ? `带入：${carryList.value}` : '带入：未勾选，只保存并进入下一张')
</script>

<template>
  <aside class="annotation-panel" aria-label="属性标注">
    <div id="statusBanner" role="status" aria-live="polite" :class="bannerClass">
      <AppIcon class="status-banner-icon" :name="bannerIcon" />
      <div>
        <strong id="statusBannerTitle">{{ editor.bannerTitle }}</strong>
        <p id="statusBannerText">{{ editor.bannerText }}</p>
      </div>
    </div>

    <AnnotationForm />

    <div class="annotation-actions">
      <div class="save-meta">
        <div :class="saveStateClass" id="saveState" aria-live="polite">{{ editor.saveStateText }}</div>
        <span class="schema-version" id="annotationVersionBadge" title="空白数值保存为 null；多选未选时保存为“无”">{{ versionText }}</span>
      </div>
      <div class="save-buttons">
        <button type="button" class="button button--secondary" id="saveButton" title="快捷键 Ctrl / ⌘ + S" aria-keyshortcuts="Control+S Meta+S" :disabled="guards.saveDisabled" @click="workspace.saveAnnotation(false)">保存</button>
        <button type="button" class="button button--primary" id="saveNextButton" title="快捷键 E" aria-keyshortcuts="E" :disabled="guards.saveNextDisabled" @click="workspace.saveAnnotation(true)">保存并下一张<kbd class="button-key" aria-hidden="true">E</kbd></button>
        <button type="button" class="button button--carry" id="saveCarryButton" :title="carryButtonTitle" aria-keyshortcuts="R" :disabled="guards.saveCarryDisabled" @click="workspace.saveAnnotation(true, { carry: true })">保存并带入下一张<kbd class="button-key" aria-hidden="true">R</kbd></button>
      </div>
      <div class="carry-summary">
        <span class="carry-summary-text" id="carrySummary" :title="`${carrySummaryText}（只对这台电脑生效）`">{{ carrySummaryText }}</span>
        <button
          type="button"
          class="carry-settings-button"
          id="openCarrySettingsButton"
          aria-haspopup="dialog"
          aria-controls="carrySettingsDialog"
          aria-describedby="carrySummary"
          title="选择“保存并带入下一张”带入哪些属性，只对这台电脑生效"
          @click="workspace.openCarrySettings"
        >
          <AppIcon name="settings" :size="14" />带入设置
        </button>
      </div>
      <div class="save-shortcut" title="另有：Ctrl / ⌘ + Enter 保存并下一张，Alt + ← / → 翻页，Esc 恢复适应窗口">
        <span><kbd>Q</kbd>上一张</span>
        <span><kbd>W</kbd>下一张</span>
        <span><kbd>D</kbd>删除</span>
        <span><kbd>Ctrl</kbd><kbd>S</kbd>保存</span>
      </div>
    </div>
  </aside>
</template>
