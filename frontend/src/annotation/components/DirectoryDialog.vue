<script setup lang="ts">
// M2 shell: dialog markup and ids only. Behaviour is implemented in later milestones.
</script>

<template>
<dialog class="directory-dialog" id="dataDirectoryDialog" aria-labelledby="dataDirectoryDialogTitle" aria-describedby="dataDirectoryDialogHelp">
    <form class="directory-dialog-card" id="dataDirectoryForm">
      <div class="directory-dialog-heading">
        <div>
          <span class="eyebrow">Linux 服务器目录</span>
          <h2 id="dataDirectoryDialogTitle">选择标注文件夹</h2>
        </div>
        <button type="button" class="directory-dialog-close" id="cancelDataDirectoryIcon" aria-label="关闭">×</button>
      </div>
      <p id="dataDirectoryDialogHelp">这里浏览的是运行标注服务的 Linux 服务器。单击文件夹可选择，双击或按 Enter 可进入。</p>

      <div class="directory-browser-toolbar">
        <button type="button" class="button button--subtle button--compact directory-browser-tool" id="dataDirectoryUpButton" title="返回上一级目录" aria-label="返回上一级目录">
          <span aria-hidden="true">↑</span><span>上一级</span>
        </button>
        <nav class="directory-breadcrumbs" id="dataDirectoryBreadcrumbs" aria-label="当前目录路径"></nav>
        <button type="button" class="button button--subtle button--compact directory-browser-tool directory-browser-refresh" id="dataDirectoryRefreshButton" title="刷新当前目录" aria-label="刷新当前目录">
          <span aria-hidden="true">↻</span><span class="sr-only">刷新</span>
        </button>
      </div>

      <div class="directory-address-row">
        <label for="dataDirectoryPathInput">地址</label>
        <input id="dataDirectoryPathInput" name="data_directory" type="text" autocomplete="off" spellcheck="false" placeholder="/data/label-task" aria-describedby="dataDirectoryAddressHelp dataDirectoryError">
        <button type="button" class="button button--secondary button--compact" id="dataDirectoryGoButton">转到</button>
      </div>
      <small class="sr-only" id="dataDirectoryAddressHelp">输入 Linux 服务器绝对路径后按 Enter 或点击转到</small>

      <div class="directory-browser" id="dataDirectoryBrowser" aria-busy="false">
        <div class="directory-browser-state" id="dataDirectoryLoading" role="status">
          <span class="spinner" aria-hidden="true"></span>
          <span>正在读取服务器文件夹…</span>
        </div>
        <div class="directory-browser-state" id="dataDirectoryEmpty" hidden>
          <span class="directory-empty-icon" aria-hidden="true">□</span>
          <strong>此文件夹中没有子文件夹</strong>
          <small>仍可直接选择当前文件夹。</small>
        </div>
        <div class="directory-browser-list" id="dataDirectoryList" role="listbox" aria-label="服务器文件夹列表" tabindex="-1" hidden></div>
      </div>

      <div class="directory-selection-summary">
        <span>当前浏览：<code id="browseDataDirectoryText">—</code></span>
        <span>当前选择：<code id="selectedDataDirectoryText">—</code></span>
      </div>
      <small class="directory-current-path">服务当前使用：<code id="currentDataDirectoryText"></code></small>
      <small class="directory-current-path">允许范围：<code id="allowedDataRootsText"></code></small>
      <p class="directory-dialog-error" id="dataDirectoryError" role="alert" aria-live="polite"></p>
      <div class="directory-dialog-actions">
        <button type="button" class="button button--subtle" id="cancelDataDirectoryButton">取消</button>
        <button type="submit" class="button button--primary" id="confirmDataDirectoryButton"><span id="confirmDataDirectoryButtonText">选择此文件夹</span></button>
      </div>
    </form>
  </dialog>
</template>
