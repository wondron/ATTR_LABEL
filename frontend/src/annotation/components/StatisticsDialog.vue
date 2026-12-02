<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import type { StatisticsField, StatisticsValue } from '@/api/types'
import { formatPercentage } from '@/domain/format'
import { useGuardsStore } from '@/stores/guards'
import { useStatisticsStore } from '@/stores/statistics'
import { useWorkspaceStore } from '@/stores/workspace'

const statistics = useStatisticsStore()
const workspace = useWorkspaceStore()
const guards = useGuardsStore()
const expanded = ref<Record<string, boolean>>({})
const INITIAL_LIMIT = 12

function numberOr(value: unknown, fallback: number): number {
  return Number.isFinite(Number(value)) ? Number(value) : fallback
}

function sortedValues(field: StatisticsField): StatisticsValue[] {
  return [...field.values].sort((left, right) => {
    const countDifference = numberOr(right.count, 0) - numberOr(left.count, 0)
    if (countDifference) return countDifference
    return String(left.label || '').localeCompare(String(right.label || ''), 'zh-CN', { numeric: true })
  })
}

function visibleValues(field: StatisticsField): StatisticsValue[] {
  const values = sortedValues(field)
  return expanded.value[field.name] ? values : values.slice(0, INITIAL_LIMIT)
}

function toggleField(name: string): void {
  expanded.value = { ...expanded.value, [name]: !expanded.value[name] }
}

function onBackdropClick(event: MouseEvent): void {
  const dialog = event.currentTarget
  if (!(dialog instanceof HTMLDialogElement) || event.target !== dialog) return
  const bounds = dialog.getBoundingClientRect()
  const outside = event.clientX < bounds.left
    || event.clientX > bounds.right
    || event.clientY < bounds.top
    || event.clientY > bounds.bottom
  if (outside) workspace.closeStatistics()
}

const coverage = computed(() => statistics.coverageText)
</script>

<template>
  <dialog
    class="statistics-dialog"
    id="statisticsDialog"
    aria-labelledby="statisticsDialogTitle"
    aria-describedby="statisticsDialogDescription"
    @click="onBackdropClick"
    @close="workspace.closeStatistics()"
  >
    <div class="statistics-modal">
      <header class="statistics-modal-header">
        <div class="statistics-modal-heading">
          <span class="eyebrow">数据均衡性</span>
          <h2 id="statisticsDialogTitle">属性分布统计</h2>
          <p id="statisticsDialogDescription">按当前筛选结果统计；属性分布仅计入已保存的有效 JSON，未保存修改不计入。</p>
        </div>
        <div class="statistics-modal-actions">
          <button
            type="button"
            class="button button--subtle button--compact"
            id="refreshStatisticsButton"
            :aria-busy="statistics.loading ? 'true' : 'false'"
            :disabled="guards.refreshStatisticsDisabled"
            @click="workspace.loadStatistics()"
          >
            <AppIcon name="refresh" :size="14" />
            <span id="refreshStatisticsButtonText">{{ statistics.loading ? '汇总中…' : '刷新' }}</span>
          </button>
          <button type="button" class="dialog-close-button" id="closeStatisticsButton" aria-label="关闭属性分布统计" title="关闭（Esc）" autofocus @click="workspace.closeStatistics()"><AppIcon name="close" :size="18" /></button>
        </div>
      </header>

      <div class="statistics-modal-body">
        <section class="statistics-overview" id="statisticsOverview" aria-label="统计概览" :hidden="statistics.overviewHidden">
          <article class="overview-card overview-card--primary">
            <span>有效标注</span>
            <strong id="statisticsValidCount">{{ statistics.summary.valid }}</strong>
            <small id="statisticsLabeledDetail">{{ statistics.labeledDetail }}</small>
          </article>
          <article class="overview-card overview-card--success">
            <span>有效覆盖率</span>
            <strong id="statisticsCoverage">{{ coverage }}</strong>
            <small id="statisticsTotalDetail">{{ statistics.totalDetail }}</small>
          </article>
          <article class="overview-card overview-card--warning">
            <span>未标注</span>
            <strong id="statisticsUnlabeledCount">{{ statistics.summary.unlabeled }}</strong>
            <small>尚无对应 JSON</small>
          </article>
          <article class="overview-card overview-card--danger">
            <span>异常 JSON</span>
            <strong id="statisticsInvalidCount">{{ statistics.summary.invalid }}</strong>
            <small>不计入属性分布</small>
          </article>
        </section>

        <div class="statistics-context" id="statisticsContext" :hidden="statistics.contextHidden">
          <p><span class="context-dot" aria-hidden="true"></span>条形长度表示该值占有效标注图片的比例；多选属性的各项占比之和可能超过 100%。</p>
          <time id="statisticsUpdatedAt">{{ statistics.updatedAt }}</time>
        </div>

        <span class="sr-only" id="statisticsStatus" role="status" aria-live="polite">{{ statistics.statusText }}</span>
        <section class="statistics-content" id="statisticsContent" :aria-busy="statistics.loading ? 'true' : 'false'">
          <div v-if="statistics.showingLoading && !statistics.message" class="statistics-loading">
            <span class="spinner" aria-hidden="true"></span>
            <strong>正在汇总属性分布…</strong>
            <p>数据量较大时可能需要一点时间。</p>
          </div>
          <div v-else-if="statistics.message" :class="`statistics-message statistics-message--${statistics.message.type}`">
            <span class="statistics-message-mark" aria-hidden="true">{{ statistics.message.type === 'error' ? '!' : '—' }}</span>
            <strong>{{ statistics.message.title }}</strong>
            <p>{{ statistics.message.text }}</p>
            <button
              v-if="statistics.message.retryable"
              type="button"
              class="button button--secondary button--compact"
              @click="workspace.loadStatistics()"
            >
              重新加载
            </button>
          </div>
          <div v-else class="statistics-field-grid">
            <article v-for="field in statistics.fields" :key="field.name" class="statistics-field-card">
              <header class="statistics-field-header">
                <div>
                  <h3>{{ field.label || field.name }}</h3>
                  <code>{{ field.name }}</code>
                </div>
                <span v-if="field.multiple" class="statistics-field-badge">多选</span>
              </header>
              <p class="statistics-field-meta">
                {{ field.nullable ? `非空 ${field.filled} / ${field.valid_annotations} · 已出现 ${field.observed_values} 种值` : `统计基数 ${field.valid_annotations} 张 · 已出现 ${field.observed_values} 种值` }}
                <span v-if="field.nullable && field.missing > 0"> · {{ field.missing }} 张未填写</span>
              </p>
              <div
                v-if="sortedValues(field).length"
                class="distribution-list"
                :id="`statisticsValues-${field.name}`"
                role="list"
                :aria-label="`${field.label || field.name}值分布${sortedValues(field).length > INITIAL_LIMIT ? '，展开后可滚动' : ''}`"
                :tabindex="sortedValues(field).length > INITIAL_LIMIT ? 0 : undefined"
              >
                <div
                  v-for="(item, index) in visibleValues(field)"
                  :key="`${field.name}-${index}`"
                  class="distribution-row"
                  :class="{ 'distribution-row--zero': numberOr(item.count, 0) === 0, 'distribution-row--missing': item.is_missing }"
                  role="listitem"
                >
                  <div class="distribution-row-meta">
                    <span class="distribution-value" :title="String(item.label != null ? item.label : '未命名')">{{ item.label != null ? item.label : '未命名' }}</span>
                    <span class="distribution-measure">
                      <b>{{ numberOr(item.count, 0) }} 张</b>
                      <small>{{ formatPercentage(item.percentage) }}</small>
                    </span>
                  </div>
                  <div class="distribution-track" aria-hidden="true">
                    <span class="distribution-fill" :class="{ 'distribution-fill--present': numberOr(item.count, 0) > 0 }" :style="{ width: `${Math.max(0, Math.min(100, numberOr(item.percentage, 0)))}%` }"></span>
                  </div>
                </div>
              </div>
              <p v-else class="distribution-empty">暂无可展示的值</p>
              <button
                v-if="sortedValues(field).length > INITIAL_LIMIT"
                type="button"
                class="distribution-toggle"
                :aria-expanded="expanded[field.name] ? 'true' : 'false'"
                :aria-controls="`statisticsValues-${field.name}`"
                @click="toggleField(field.name)"
              >
                {{ expanded[field.name] ? '收起' : `展开全部 ${sortedValues(field).length} 个值` }}
              </button>
            </article>
          </div>
        </section>
      </div>
    </div>
  </dialog>
</template>
