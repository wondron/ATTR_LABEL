<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { getMonitorSummary } from '@/api/monitor'
import { ApiError } from '@/api/http'
import type { MonitorHours, MonitorSeriesName, MonitorSummary } from '@/api/types'
import {
  STALE_MINUTES,
  findWarnings,
  formatBytes,
  formatClock,
  formatCount,
  formatDateClock,
  formatMillis,
  formatPercent,
  formatRate,
  isSectionError,
  serverOf,
  serviceOf,
  timeDifference,
  topCpuOf,
  topMemoryOf,
  type ChartSeries,
} from '@/domain/monitor'
import ServicePanel from './components/ServicePanel.vue'
import TrendChart from './components/TrendChart.vue'

const RANGES: MonitorHours[] = [1, 6, 24]
const COLORS = { first: '#2c56a0', second: '#d97706' }
/** 监控在整分钟记录，稍等几秒再取，拿到的就是刚写入的一组 */
const REFRESH_DELAY_MS = 5_000

const hours = ref<MonitorHours>(1)
const summary = ref<MonitorSummary | null>(null)
const loading = ref(false)
const errorText = ref('')

let requestId = 0
let timer: ReturnType<typeof setTimeout> | undefined
let refreshWhenVisible = false

function friendlyError(error: unknown): string {
  if (error instanceof TypeError) return '无法连接服务器，请检查网络后重试。'
  if (error instanceof SyntaxError) return '服务器返回的内容无法解析，请稍后重试。'
  if (error instanceof ApiError && error.message) return error.message
  return error instanceof Error && error.message ? error.message : '读取失败，请稍后重试。'
}

function scheduleRefresh(): void {
  clearTimeout(timer)
  const delay = 60_000 - (Date.now() % 60_000) + REFRESH_DELAY_MS
  timer = setTimeout(() => {
    if (document.visibilityState === 'hidden') {
      refreshWhenVisible = true // 标签页在后台时不取，回到前台再取
      return
    }
    void load()
  }, delay)
}

async function load(): Promise<void> {
  const current = ++requestId
  loading.value = true
  try {
    const result = await getMonitorSummary(hours.value)
    if (current !== requestId) return
    summary.value = result
    errorText.value = ''
  } catch (error) {
    if (current !== requestId) return
    errorText.value = friendlyError(error)
  } finally {
    if (current === requestId) {
      loading.value = false
      scheduleRefresh()
    }
  }
}

function selectRange(range: MonitorHours): void {
  if (hours.value === range) return
  hours.value = range
  void load()
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible' && refreshWhenVisible) {
    refreshWhenVisible = false
    void load()
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  void load()
})

onBeforeUnmount(() => {
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})

const latest = computed(() => summary.value?.latest ?? null)
const server = computed(() => (latest.value ? serverOf(latest.value) : null))
const serverError = computed(() => (latest.value && isSectionError(latest.value.server) ? latest.value.server.error : null))
const backend = computed(() => (latest.value ? serviceOf(latest.value, 'backend') : null))
const frontend = computed(() => (latest.value ? serviceOf(latest.value, 'frontend') : null))
const sectionError = (side: 'backend' | 'frontend'): string | null => {
  const value = latest.value?.[side]
  return isSectionError(value) ? value.error : null
}
const warnings = computed(() => (summary.value ? findWarnings(summary.value) : []))
const topCpu = computed(() => (latest.value ? topCpuOf(latest.value) : []))
const topMemory = computed(() => (latest.value ? topMemoryOf(latest.value) : []))

const stale = computed(() => {
  if (!summary.value || !latest.value) return false
  return timeDifference(summary.value.now, latest.value.time) / 60_000 > STALE_MINUTES
})

const status = computed<{ state: string; text: string }>(() => {
  if (!summary.value) {
    return errorText.value ? { state: 'error', text: '读取失败' } : { state: 'loading', text: '正在读取…' }
  }
  if (!latest.value) return { state: 'error', text: '还没有记录' }
  if (stale.value) return { state: 'error', text: `监控已停止 · 最后 ${formatDateClock(latest.value.time)}` }
  return { state: 'ready', text: `最新 ${formatClock(latest.value.time)} · 每分钟自动刷新` }
})

const loadText = computed(() => {
  const averages = server.value?.load
  return averages ? averages.map((value) => value.toFixed(2)).join(' ') : '—'
})

const range = computed(() => {
  const end = summary.value ? new Date(summary.value.now).getTime() : Date.now()
  return { start: end - (summary.value?.hours ?? hours.value) * 3_600_000, end }
})

type ChartDefinition = {
  key: string
  title: string
  subtitle: string
  format: (value: number) => string
  max?: number
  minMax?: number
  series: Array<[label: string, name: MonitorSeriesName]>
}

const chartDefinitions = computed<ChartDefinition[]>(() => {
  const nic = summary.value?.network_interface
  return [
    { key: 'cpu', title: '服务器 CPU', subtitle: '全部核心平均，以及最忙的一个核心', format: formatPercent, max: 100, series: [['平均', 'server_cpu'], ['最忙核心', 'server_busiest_core']] },
    { key: 'memory', title: '服务器内存', subtitle: '已用比例', format: formatPercent, max: 100, series: [['内存', 'server_memory']] },
    { key: 'network', title: nic ? `网络（${nic}）` : '网络', subtitle: '收发最多的网卡', format: (value) => formatRate(value), series: [['收', 'network_received'], ['发', 'network_sent']] },
    { key: 'disk', title: '磁盘读写', subtitle: '整台服务器', format: (value) => formatRate(value), series: [['读', 'disk_read'], ['写', 'disk_write']] },
    { key: 'process-cpu', title: '前后端 CPU', subtitle: '100% 为占满一个核心', format: formatPercent, minMax: 100, series: [['后端', 'backend_cpu'], ['前端', 'frontend_cpu']] },
    { key: 'response', title: '响应时间', subtitle: '监控访问后端和前端所用的时间', format: formatMillis, series: [['后端', 'backend_response'], ['前端', 'frontend_response']] },
    { key: 'requests', title: '请求数', subtitle: '每分钟', format: formatCount, minMax: 10, series: [['后端', 'backend_requests'], ['前端', 'frontend_requests']] },
    { key: 'process-memory', title: '前后端内存', subtitle: '含子进程', format: formatBytes, series: [['后端', 'backend_memory'], ['前端', 'frontend_memory']] },
  ]
})

const charts = computed(() => {
  const series = summary.value?.series
  if (!series) return []
  const colors = [COLORS.first, COLORS.second]
  return chartDefinitions.value.map((chart) => ({
    ...chart,
    lines: chart.series.map(([label, name], index): ChartSeries => ({
      label,
      values: series[name],
      color: colors[index] ?? COLORS.first,
    })),
  }))
})

const failures = computed(() => {
  const series = summary.value?.series
  if (!series) return { backend: 0, frontend: 0 }
  return {
    backend: series.backend_failed.filter(Boolean).length,
    frontend: series.frontend_failed.filter(Boolean).length,
  }
})
</script>

<template>
  <a class="skip-link" href="#monitorContent">跳到监控内容</a>
  <header class="monitor-topbar">
    <a class="brand monitor-brand" href="/" aria-label="返回多属性标注台">
      <span class="brand-mark" aria-hidden="true"><span></span></span>
      <span class="brand-copy"><strong>多属性标注台</strong><small>资源监控</small></span>
    </a>
    <span class="monitor-topbar-note">服务器与前后端 · 每分钟一组</span>
    <a class="button button--secondary button--compact monitor-back" href="/"><AppIcon name="left" :size="15" />返回标注台</a>
  </header>

  <main id="monitorContent" class="monitor-main">
    <div class="monitor-heading">
      <div>
        <span class="eyebrow">运行状况</span>
        <h1>资源监控</h1>
        <p>服务器和本程序前后端的 CPU、内存、磁盘、网速与响应时间，用来排查页面卡顿。</p>
      </div>
      <div class="monitor-heading-actions">
        <span id="monitorStatus" class="monitor-status" role="status" :data-state="status.state">{{ status.text }}</span>
        <button id="monitorRefresh" class="button button--secondary button--compact" type="button" :disabled="loading" :aria-busy="loading ? 'true' : 'false'" @click="load"><AppIcon name="refresh" :size="14" />刷新</button>
      </div>
    </div>

    <p v-if="errorText" id="monitorError" class="monitor-error" role="alert">无法读取监控记录：{{ errorText }}</p>

    <section v-if="summary && !latest" id="monitorEmpty" class="monitor-card monitor-empty">
      <strong>还没有监控记录</strong>
      <p>在服务器的仓库根目录运行 <code>scripts/monitor.sh start</code>，一分钟后本页会显示第一组数据。</p>
    </section>

    <template v-if="latest">
      <section id="monitorWarnings" class="monitor-card monitor-warnings" aria-labelledby="monitorWarningsTitle">
        <h2 id="monitorWarningsTitle">需要注意</h2>
        <ul v-if="warnings.length">
          <li v-for="warning in warnings" :key="warning.text" :data-level="warning.level"><AppIcon name="alert" :size="15" /><span>{{ warning.text }}</span></li>
        </ul>
        <p v-else class="monitor-ok"><AppIcon name="check" :size="15" />{{ formatClock(latest.time) }} 这一组各项正常。</p>
      </section>

      <div class="monitor-latest">
        <section class="monitor-card monitor-panel" aria-labelledby="serverPanelTitle">
          <header class="monitor-panel-heading">
            <h2 id="serverPanelTitle">服务器</h2>
            <span v-if="server">{{ server.cores }} 核</span>
          </header>
          <p v-if="serverError" class="monitor-panel-error">统计出错：{{ serverError }}</p>
          <template v-else-if="server">
            <dl class="monitor-metrics">
              <div>
                <dt>CPU</dt>
                <dd>{{ formatPercent(server.cpu) }}</dd>
                <small v-if="server.busiest_core != null">最忙核心 {{ formatPercent(server.busiest_core) }}</small>
              </div>
              <div v-if="server.load">
                <dt>负载</dt>
                <dd>{{ loadText }}</dd>
                <small>1、5、15 分钟</small>
              </div>
              <div>
                <dt>内存</dt>
                <dd>{{ formatPercent(server.memory.percent) }}</dd>
                <small>可用 {{ formatBytes(server.memory.available) }}，共 {{ formatBytes(server.memory.total) }}</small>
              </div>
              <div v-if="server.swap">
                <dt>交换</dt>
                <dd>{{ formatPercent(server.swap.percent) }}</dd>
                <small v-if="server.swap.in != null">换入 {{ formatRate(server.swap.in) }}，换出 {{ formatRate(server.swap.out) }}</small>
              </div>
              <div v-if="server.iowait != null">
                <dt>iowait</dt>
                <dd>{{ formatPercent(server.iowait) }}</dd>
                <small v-if="server.steal != null">steal {{ formatPercent(server.steal) }}</small>
              </div>
              <div v-if="server.disk">
                <dt>磁盘</dt>
                <dd>读 {{ formatRate(server.disk.read) }}</dd>
                <small>写 {{ formatRate(server.disk.write) }}<template v-if="server.disk.busiest"> · 最忙 {{ server.disk.busiest.name }} {{ formatPercent(server.disk.busiest.percent) }}</template></small>
              </div>
            </dl>
            <div class="monitor-nics">
              <span class="monitor-nics-label">网络</span>
              <ul v-if="server.nics.length">
                <li v-for="nic in server.nics" :key="nic.name">
                  <b>{{ nic.name }}</b> 收 {{ formatRate(nic.received) }} 发 {{ formatRate(nic.sent) }}
                  <em v-if="nic.errors || nic.drops">（<template v-if="nic.errors">错误 {{ nic.errors }}</template><template v-if="nic.errors && nic.drops">，</template><template v-if="nic.drops">丢包 {{ nic.drops }}</template>）</em>
                </li>
              </ul>
              <span v-else>无流量</span>
              <span v-if="server.loopback != null" class="monitor-loopback">本机回环 {{ formatRate(server.loopback) }}</span>
            </div>
          </template>
        </section>
        <ServicePanel title="后端" side="backend" :service="backend" :error="sectionError('backend')" />
        <ServicePanel title="前端" side="frontend" :service="frontend" :error="sectionError('frontend')" />
      </div>
    </template>

    <section v-if="summary" class="monitor-trends" aria-labelledby="monitorTrendsTitle">
      <div class="monitor-section-heading">
        <h2 id="monitorTrendsTitle">趋势</h2>
        <span v-if="failures.backend || failures.frontend" class="monitor-failures">
          这段时间没有响应：后端 {{ failures.backend }} 分钟，前端 {{ failures.frontend }} 分钟
        </span>
        <div class="monitor-range" role="group" aria-label="时间范围">
          <button
            v-for="option in RANGES"
            :key="option"
            type="button"
            class="monitor-range-button"
            :aria-pressed="hours === option ? 'true' : 'false'"
            @click="selectRange(option)"
          >{{ option }} 小时</button>
        </div>
      </div>
      <div class="monitor-chart-grid">
        <TrendChart
          v-for="chart in charts"
          :key="chart.key"
          :title="chart.title"
          :subtitle="chart.subtitle"
          :times="summary.series.time"
          :start="range.start"
          :end="range.end"
          :series="chart.lines"
          :format="chart.format"
          :max="chart.max"
          :min-max="chart.minMax"
          :interval="latest?.interval ?? 60"
        />
      </div>
    </section>

    <div v-if="latest" class="monitor-top-grid">
      <section class="monitor-card monitor-top" aria-labelledby="topCpuTitle">
        <h2 id="topCpuTitle">CPU 占用前五</h2>
        <p class="monitor-top-note">整台服务器上的进程，100% 为占满一个核心</p>
        <ol v-if="topCpu.length">
          <li v-for="row in topCpu" :key="row.pid"><span>{{ row.label }}</span><b>{{ formatPercent(row.cpu) }}</b></li>
        </ol>
        <p v-else class="monitor-top-note">无数据</p>
      </section>
      <section class="monitor-card monitor-top" aria-labelledby="topMemoryTitle">
        <h2 id="topMemoryTitle">内存占用前五</h2>
        <p class="monitor-top-note">整台服务器上的进程</p>
        <ol v-if="topMemory.length">
          <li v-for="row in topMemory" :key="row.pid"><span>{{ row.label }}</span><b>{{ formatBytes(row.memory) }}</b></li>
        </ol>
        <p v-else class="monitor-top-note">无数据</p>
      </section>
    </div>

    <p class="monitor-footnote">完整记录在服务器的 <code>logs/monitor/日期/小时.log</code>，保留最近 10 天；各项含义见 README「资源监控」。</p>
  </main>
  <noscript><p class="monitor-noscript">请启用浏览器 JavaScript 后查看资源监控。</p></noscript>
</template>
