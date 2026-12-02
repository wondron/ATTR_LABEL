<script setup lang="ts">
import { useDirectoryBrowserStore } from '@/stores/directoryBrowser'
import AppIcon from '@/components/AppIcon.vue'
import { useWorkspaceStore } from '@/stores/workspace'

const directoryBrowser = useDirectoryBrowserStore()
const workspace = useWorkspaceStore()

function onCancel(event: Event): void {
  if (directoryBrowser.switchingFolder || directoryBrowser.browsingFolder) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  workspace.closeDataDirectoryDialog()
}

function onBackdropClick(event: MouseEvent): void {
  const dialog = event.currentTarget
  if (!(dialog instanceof HTMLDialogElement) || event.target !== dialog) return
  workspace.closeDataDirectoryDialog()
}

function onItemKeydown(event: KeyboardEvent, path: string): void {
  if (event.key !== 'Enter') return
  event.preventDefault()
  void workspace.browseDataDirectories(path)
}

function isSelected(path: string): boolean {
  return directoryBrowser.selectedPath === path
}

function isCurrentBreadcrumb(index: number): boolean {
  return index === directoryBrowser.breadcrumbs.length - 1 && directoryBrowser.browseMode !== 'roots'
}
</script>

<template>
  <dialog
    class="directory-dialog"
    id="dataDirectoryDialog"
    aria-labelledby="dataDirectoryDialogTitle"
    aria-describedby="dataDirectoryDialogHelp"
    @cancel="onCancel"
    @click="onBackdropClick"
    @close="directoryBrowser.open = false"
  >
    <form class="directory-dialog-card" id="dataDirectoryForm" @submit="workspace.chooseDataDirectory">
      <div class="directory-dialog-heading">
        <div>
          <span class="eyebrow">Linux 服务器目录</span>
          <h2 id="dataDirectoryDialogTitle">选择标注文件夹</h2>
        </div>
        <button type="button" class="directory-dialog-close" id="cancelDataDirectoryIcon" aria-label="关闭" :disabled="directoryBrowser.busy" @click="workspace.closeDataDirectoryDialog()"><AppIcon name="close" :size="18" /></button>
      </div>
      <p id="dataDirectoryDialogHelp">这里浏览的是运行标注服务的 Linux 服务器。单击文件夹可选择，双击或按 Enter 可进入。</p>

      <div class="directory-browser-toolbar">
        <button type="button" class="button button--subtle button--compact directory-browser-tool" id="dataDirectoryUpButton" title="返回上一级目录" aria-label="返回上一级目录" :disabled="directoryBrowser.upDisabled" @click="workspace.browseDataDirectories(directoryBrowser.browseParentPath)">
          <span aria-hidden="true">↑</span><span>上一级</span>
        </button>
        <nav class="directory-breadcrumbs" id="dataDirectoryBreadcrumbs" aria-label="当前目录路径">
          <button
            type="button"
            class="directory-breadcrumb"
            data-path=""
            :disabled="directoryBrowser.busy || directoryBrowser.browseMode === 'roots'"
            @click="workspace.browseDataDirectories(null)"
          >
            可用位置
          </button>
          <template v-for="(item, index) in directoryBrowser.breadcrumbs" :key="item.path">
            <span class="directory-breadcrumb-separator" aria-hidden="true">></span>
            <button
              type="button"
              class="directory-breadcrumb"
              :data-path="item.path"
              :title="item.path"
              :disabled="directoryBrowser.busy || isCurrentBreadcrumb(index)"
              :aria-current="isCurrentBreadcrumb(index) ? 'location' : undefined"
              @click="workspace.browseDataDirectories(item.path)"
            >
              {{ item.name }}
            </button>
          </template>
        </nav>
        <button type="button" class="button button--subtle button--compact directory-browser-tool directory-browser-refresh" id="dataDirectoryRefreshButton" title="刷新当前目录" aria-label="刷新当前目录" :disabled="directoryBrowser.busy" @click="workspace.browseDataDirectories(directoryBrowser.browseMode === 'roots' ? null : directoryBrowser.browsePath)">
          <AppIcon name="refresh" :size="14" /><span class="sr-only">刷新</span>
        </button>
      </div>

      <div class="directory-address-row">
        <label for="dataDirectoryPathInput">地址</label>
        <input
          id="dataDirectoryPathInput"
          name="data_directory"
          type="text"
          autocomplete="off"
          spellcheck="false"
          placeholder="/data/label-task"
          aria-describedby="dataDirectoryAddressHelp dataDirectoryError"
          :value="directoryBrowser.pathInput"
          :disabled="directoryBrowser.busy"
          @input="workspace.onDirectoryPathInput(($event.target as HTMLInputElement).value)"
          @keydown="($event.key === 'Enter') && ($event.preventDefault(), workspace.browseEnteredDataDirectory())"
        >
        <button type="button" class="button button--secondary button--compact" id="dataDirectoryGoButton" :disabled="directoryBrowser.busy" @click="workspace.browseEnteredDataDirectory()">转到</button>
      </div>
      <small class="sr-only" id="dataDirectoryAddressHelp">输入 Linux 服务器绝对路径后按 Enter 或点击转到</small>

      <div class="directory-browser" id="dataDirectoryBrowser" :aria-busy="directoryBrowser.browsingFolder ? 'true' : 'false'">
        <div class="directory-browser-state" id="dataDirectoryLoading" role="status" :hidden="!directoryBrowser.browsingFolder">
          <span class="spinner" aria-hidden="true"></span>
          <span>正在读取服务器文件夹…</span>
        </div>
        <div class="directory-browser-state" id="dataDirectoryEmpty" :hidden="directoryBrowser.browsingFolder || directoryBrowser.items.length !== 0">
          <span class="directory-empty-icon" aria-hidden="true"><AppIcon name="folder" :size="26" /></span>
          <strong>此文件夹中没有子文件夹</strong>
          <small>仍可直接选择当前文件夹。</small>
        </div>
        <div class="directory-browser-list" id="dataDirectoryList" role="listbox" aria-label="服务器文件夹列表" tabindex="-1" :hidden="directoryBrowser.browsingFolder || directoryBrowser.items.length === 0">
          <button
            v-for="item in directoryBrowser.items"
            :key="item.path"
            type="button"
            class="directory-browser-item"
            :class="{ 'directory-browser-item--selected': isSelected(item.path) }"
            :data-path="item.path"
            role="option"
            :aria-selected="isSelected(item.path) ? 'true' : 'false'"
            :title="`${item.path}\n单击选择，双击进入`"
            :disabled="directoryBrowser.busy"
            @click="workspace.selectBrowsedDirectory(item.path)"
            @dblclick="workspace.browseDataDirectories(item.path)"
            @keydown="onItemKeydown($event, item.path)"
          >
            <span class="directory-browser-item-icon" aria-hidden="true"><AppIcon name="folder" /></span>
            <span class="directory-browser-item-copy">
              <strong>{{ item.name }}</strong>
              <small>{{ item.path }}</small>
            </span>
          </button>
        </div>
      </div>

      <div class="directory-selection-summary">
        <span>当前浏览：<code id="browseDataDirectoryText">{{ directoryBrowser.browseText }}</code></span>
        <span>当前选择：<code id="selectedDataDirectoryText">{{ directoryBrowser.selectedText }}</code></span>
      </div>
      <small class="directory-current-path">服务当前使用：<code id="currentDataDirectoryText">{{ directoryBrowser.currentText }}</code></small>
      <small class="directory-current-path">允许范围：<code id="allowedDataRootsText">{{ directoryBrowser.allowedRootsText }}</code></small>
      <p class="directory-dialog-error" id="dataDirectoryError" role="alert" aria-live="polite">{{ directoryBrowser.errorText }}</p>
      <div class="directory-dialog-actions">
        <button type="button" class="button button--subtle" id="cancelDataDirectoryButton" :disabled="directoryBrowser.busy" @click="workspace.closeDataDirectoryDialog()">取消</button>
        <button type="submit" class="button button--primary" id="confirmDataDirectoryButton" :disabled="directoryBrowser.confirmDisabled">
          <span id="confirmDataDirectoryButtonText">{{ directoryBrowser.switchingFolder ? '正在切换…' : '选择此文件夹' }}</span>
        </button>
      </div>
    </form>
  </dialog>
</template>
