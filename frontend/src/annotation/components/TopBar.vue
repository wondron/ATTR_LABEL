<script setup lang="ts">
import AppIcon from '@/components/AppIcon.vue'
import { useDirectoryBrowserStore } from '@/stores/directoryBrowser'
import { useDownloadsStore } from '@/stores/downloads'
import { useGuardsStore } from '@/stores/guards'
import { useImagesStore } from '@/stores/images'
import { useSessionStore } from '@/stores/session'
import { useWorkspaceStore } from '@/stores/workspace'

const session = useSessionStore()
const images = useImagesStore()
const guards = useGuardsStore()
const workspace = useWorkspaceStore()
const downloads = useDownloadsStore()
const directoryBrowser = useDirectoryBrowserStore()
// 开发服务器为 /annotation-guide.html，静态构建由后端的 /static/ 提供
const guideUrl = `${import.meta.env.BASE_URL}annotation-guide.html`
</script>

<template>
  <header class="topbar">
    <div class="brand" aria-label="食物图像多属性标注台">
      <span class="brand-mark" aria-hidden="true"><span></span></span>
      <span class="brand-copy">
        <strong>多属性标注台</strong>
        <small id="rootPath" :title="session.rootPathTitle">{{ session.rootPathText }}</small>
      </span>
    </div>

    <div class="topbar-stats" aria-label="标注统计">
      <span class="stat-pill"><b id="totalCount">{{ images.counts.total }}</b><small>全部</small></span>
      <span class="stat-pill stat-pill--success"><b id="labeledCount">{{ images.counts.labeled }}</b><small>已标注</small></span>
      <span class="stat-pill stat-pill--warning"><b id="unlabeledCount">{{ images.counts.unlabeled }}</b><small>未标注</small></span>
      <span class="stat-pill stat-pill--danger" id="invalidStat" :hidden="images.invalidStatHidden"><b id="invalidCount">{{ images.counts.invalid }}</b><small>异常</small></span>
    </div>

    <div class="topbar-actions">
      <a class="button button--secondary button--compact annotation-guide-link" :href="guideUrl" target="_blank" rel="noopener" title="在新标签页查看标注规范"><AppIcon name="book" :size="15" />标注规范<span class="sr-only">（在新标签页打开）</span></a>
      <a class="button button--secondary button--compact shooting-plan-link" href="/shooting-plan" target="_blank" rel="noopener" title="在新标签页生成拍摄计划"><AppIcon name="calendar" :size="15" />拍摄计划<span class="sr-only">（在新标签页打开）</span></a>
      <a class="button button--secondary button--compact monitor-link" href="/monitor" target="_blank" rel="noopener" title="在新标签页查看服务器和前后端的资源占用"><AppIcon name="activity" :size="15" />资源监控<span class="sr-only">（在新标签页打开）</span></a>
      <button
        type="button"
        class="button button--secondary button--compact statistics-button"
        id="openStatisticsButton"
        aria-haspopup="dialog"
        aria-controls="statisticsDialog"
        :aria-busy="guards.statisticsBusy ? 'true' : 'false'"
        :title="guards.statisticsTitle"
        :disabled="guards.statisticsDisabled"
        @click="workspace.openStatistics"
      >
        <AppIcon name="chart" :size="15" />
        <span>属性统计</span>
      </button>
      <button
        type="button"
        class="button button--secondary button--compact download-button"
        id="downloadAnnotatedButton"
        :aria-busy="downloads.downloading ? 'true' : 'false'"
        title="下载当前文件夹已保存的有效标注及原图"
        :disabled="guards.downloadDisabled"
        @click="workspace.downloadAnnotatedData"
      >
        <AppIcon name="download" :size="15" />{{ downloads.downloading ? '正在打包…' : '下载已标注数据' }}
      </button>
      <button
        type="button"
        class="button button--subtle button--compact folder-picker-button"
        id="chooseDataDirButton"
        aria-describedby="rootPath folderSwitchStatus"
        :aria-busy="directoryBrowser.switchingFolder ? 'true' : 'false'"
        title="浏览服务器上的标注数据目录"
        :disabled="guards.chooseDataDirDisabled"
        @click="workspace.openDataDirectoryDialog"
      >
        <AppIcon name="folder" :size="15" /><span id="chooseDataDirButtonText">{{ directoryBrowser.switchingFolder ? '切换中…' : '切换文件夹' }}</span>
      </button>
      <span class="sr-only" id="folderSwitchStatus" role="status" aria-live="polite">{{ directoryBrowser.switchingFolder ? '正在切换数据文件夹' : '' }}</span>
      <span
        class="service-status"
        id="serviceStatus"
        role="status"
        :class="{
          'service-status--online': session.serviceMode === 'online',
          'service-status--offline': session.serviceMode === 'offline',
        }"
      >
        <i aria-hidden="true"></i><span>{{ session.serviceText }}</span>
      </span>
    </div>
  </header>
</template>
