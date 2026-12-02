<script setup lang="ts">
import AppIcon from '@/components/AppIcon.vue'
import { useDownloadsStore } from '@/stores/downloads'
import { useEditorStore } from '@/stores/editor'
import { useGuardsStore } from '@/stores/guards'
import { useWorkspaceStore } from '@/stores/workspace'

const editor = useEditorStore()
const downloads = useDownloadsStore()
const guards = useGuardsStore()
const workspace = useWorkspaceStore()

function onPreviewLoad(): void {
  workspace.handlePreviewLoad()
}

function onPreviewError(): void {
  workspace.handlePreviewError()
}
</script>

<template>
  <section class="viewer-panel" aria-label="图像预览">
    <div class="viewer-header">
      <div class="current-file">
        <strong id="currentFileName" :title="editor.currentFileTitle">{{ editor.currentFileName }}</strong>
      </div>
      <div class="viewer-header-meta">
        <span id="positionText">{{ guards.positionText }}</span>
        <span :class="`annotation-state annotation-state--${editor.annotationStateMode}`" id="annotationState">{{ editor.annotationStateText }}</span>
      </div>
    </div>

    <div class="image-stage" id="imageStage">
      <div class="empty-view" id="emptyView" :class="{ hidden: editor.emptyViewHidden }">
        <div class="empty-view-mark" aria-hidden="true"><AppIcon name="image" :size="26" /></div>
        <strong>从左侧选择一张图像</strong>
        <p>查看图片并编辑右侧的 11 项属性</p>
      </div>
      <div class="viewer-loading" id="viewerLoading" aria-live="polite" :class="{ hidden: editor.viewerLoadingHidden }">
        <span class="spinner" aria-hidden="true"></span>
        <span>正在加载图像…</span>
      </div>
      <img
        id="previewImage"
        :alt="editor.previewAlt"
        draggable="false"
        :hidden="editor.previewHidden"
        :src="editor.previewSrc || undefined"
        :data-image-id="editor.previewImageId"
        decoding="async"
        fetchpriority="high"
        @load="onPreviewLoad"
        @error="onPreviewError"
      >
      <div class="image-error" id="imageError" role="alert" :class="{ hidden: editor.imageErrorHidden }">
        <strong>图像加载失败</strong>
        <span>请检查文件是否仍然存在</span>
      </div>

      <div class="zoom-toolbar" id="zoomToolbar" :hidden="editor.zoomToolbarHidden">
        <button type="button" id="zoomOutButton" aria-label="缩小图像" title="缩小" :disabled="guards.zoomOutDisabled" @click="workspace.zoomOut">−</button>
        <span id="zoomText">{{ editor.zoomText }}</span>
        <button type="button" id="zoomInButton" aria-label="放大图像" title="放大" :disabled="guards.zoomInDisabled" @click="workspace.zoomIn">＋</button>
        <span class="toolbar-divider" aria-hidden="true"></span>
        <button type="button" class="fit-button" id="fitButton" title="恢复适应窗口（Esc）" @click="workspace.fitPreview">适应</button>
      </div>
    </div>

    <div class="viewer-footer">
      <button type="button" class="button button--ghost" id="previousButton" title="上一张（Q）" aria-keyshortcuts="Q" :disabled="guards.previousDisabled" @click="workspace.moveRelative(-1)">
        <AppIcon name="left" /> 上一张
      </button>
      <div class="viewer-footer-actions">
        <button type="button" id="downloadImageButton" class="button button--ghost button--compact" title="下载当前图像的原始文件" :disabled="guards.downloadImageDisabled" :aria-busy="downloads.currentTask === 'current' ? 'true' : 'false'" @click="workspace.downloadCurrentImage"><AppIcon name="download" :size="15" />{{ downloads.currentTask === 'current' ? '正在下载…' : '下载当前图像' }}</button>
        <button type="button" class="button button--danger button--compact" id="deleteImageButton" title="删除当前图像（D）" aria-keyshortcuts="D" :disabled="guards.deleteDisabled" :aria-busy="editor.deleting ? 'true' : 'false'" @click="workspace.deleteCurrentImage"><AppIcon name="trash" :size="15" />{{ editor.deleting ? '正在删除…' : '删除当前图像' }}</button>
      </div>
      <button type="button" class="button button--ghost" id="nextButton" title="下一张（W）" aria-keyshortcuts="W" :disabled="guards.nextDisabled" @click="workspace.moveRelative(1)">
        下一张 <AppIcon name="right" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.viewer-footer-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
</style>
