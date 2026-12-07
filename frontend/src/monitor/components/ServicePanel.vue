<script setup lang="ts">
import { computed } from 'vue'
import type { MonitorService, MonitorTraffic } from '@/api/types'
import { formatBytes, formatCount, formatMillis, formatPercent, formatRate } from '@/domain/monitor'

const props = defineProps<{
  title: string
  side: 'backend' | 'frontend'
  service: MonitorService | null
  /** 这一项统计出错时的原因 */
  error: string | null
}>()

const TRAFFIC_UNKNOWN: Record<Exclude<MonitorTraffic['status'], 'ok'>, string> = {
  no_frontend: '未知（前端无响应）',
  unsupported: '未知（前端没有加载流量统计）',
  warming_up: '下一组开始统计',
  unknown: '未知',
}

const responseText = computed(() => {
  const response = props.service?.response
  if (!response) return '—'
  if (response.error != null) return `失败：${response.error}`
  const text = formatMillis(response.millis)
  if (response.status === 200) return text
  return `${text}（HTTP ${response.status}${response.degraded ? '，数据目录不可用' : ''}）`
})

const responseFailed = computed(() => {
  const response = props.service?.response
  return Boolean(response && (response.error != null || response.status !== 200))
})

const traffic = computed(() => props.service?.traffic ?? null)
const trafficKnown = computed(() => traffic.value?.status === 'ok')
const trafficNote = computed(() => {
  const status = traffic.value?.status
  return status && status !== 'ok' ? TRAFFIC_UNKNOWN[status] : ''
})
</script>

<template>
  <section class="monitor-card monitor-panel" :aria-labelledby="`${side}PanelTitle`">
    <header class="monitor-panel-heading">
      <h2 :id="`${side}PanelTitle`">{{ title }}</h2>
      <span v-if="service?.process">PID {{ service.process.pid }}<template v-if="service.process.children">（含子进程 {{ service.process.children }} 个）</template></span>
    </header>
    <p v-if="error" class="monitor-panel-error">统计出错：{{ error }}</p>
    <template v-else-if="service">
      <p v-if="!service.process" class="monitor-panel-missing">未找到进程（本机没有进程监听端口 {{ service.port }}）</p>
      <dl class="monitor-metrics">
        <div :data-state="responseFailed ? 'danger' : undefined">
          <dt>响应</dt>
          <dd>{{ responseText }}</dd>
        </div>
        <template v-if="service.process">
          <div>
            <dt>CPU</dt>
            <dd>{{ formatPercent(service.process.cpu) }}</dd>
            <small>100% 为占满一个核心</small>
          </div>
          <div>
            <dt>内存</dt>
            <dd>{{ formatBytes(service.process.memory) }}</dd>
            <small>线程 {{ service.process.threads }}<template v-if="service.process.handles != null"> · 句柄 {{ service.process.handles }}</template></small>
          </div>
          <div v-if="service.process.read != null">
            <dt>读写</dt>
            <dd>读 {{ formatRate(service.process.read) }}</dd>
            <small>写 {{ formatRate(service.process.write) }}</small>
          </div>
        </template>
        <div>
          <dt>网络</dt>
          <template v-if="trafficKnown">
            <dd>收 {{ formatRate(traffic?.received) }}</dd>
            <small>发 {{ formatRate(traffic?.sent) }}</small>
          </template>
          <dd v-else class="monitor-metric-note">{{ trafficNote }}</dd>
        </div>
        <template v-if="trafficKnown">
          <div>
            <dt>请求</dt>
            <dd>{{ formatCount(traffic?.requests) }}</dd>
            <small>这一分钟 · 进行中 {{ formatCount(traffic?.active) }}</small>
          </div>
          <div v-if="side === 'frontend'">
            <dt>连接</dt>
            <dd>{{ formatCount(traffic?.connections) }}</dd>
            <small>客户端 {{ formatCount(traffic?.clients) }} 个</small>
          </div>
        </template>
      </dl>
    </template>
  </section>
</template>
