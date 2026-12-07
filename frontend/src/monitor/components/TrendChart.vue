<script setup lang="ts">
import { computed, ref } from 'vue'
import { chartPath, chartX, chartY, formatClock, nearestIndex, niceMax, type ChartFrame, type ChartSeries } from '@/domain/monitor'

const props = withDefaults(
  defineProps<{
    title: string
    subtitle?: string
    /** 每个点的时刻（服务器本地时间） */
    times: string[]
    /** 横轴起止，毫秒 */
    start: number
    end: number
    series: ChartSeries[]
    format: (value: number) => string
    /** 固定的纵轴上限，如百分比用 100 */
    max?: number
    /** 纵轴上限至少取这么多 */
    minMax?: number
    /** 两组记录的间隔（秒），相隔太久的点之间断开 */
    interval?: number
  }>(),
  { subtitle: '', max: undefined, minMax: 0, interval: 60 },
)

const WIDTH = 600
const HEIGHT = 150

const timestamps = computed(() => props.times.map((time) => new Date(time).getTime()))

const peak = computed(() => {
  let highest = 0
  for (const line of props.series) {
    for (const value of line.values) {
      if (value != null && value > highest) highest = value
    }
  }
  return highest
})

const frame = computed<ChartFrame>(() => ({
  start: props.start,
  end: props.end,
  max: props.max ?? niceMax(Math.max(peak.value, props.minMax)),
  width: WIDTH,
  height: HEIGHT,
  gap: props.interval * 1000 * 2.5,
}))

const hasData = computed(() => props.series.some((line) => line.values.some((value) => value != null)))

const paths = computed(() =>
  props.series.map((line) => ({ ...line, d: chartPath(timestamps.value, line.values, frame.value) })),
)

/** 只有一个点时折线画不出来，单独画成圆点 */
const dots = computed(() =>
  props.series.flatMap((line) =>
    line.values.flatMap((value, index) => {
      const time = timestamps.value[index]
      if (value == null || time == null) return []
      const before = line.values[index - 1]
      const after = line.values[index + 1]
      if (before != null || after != null) return []
      return [{ key: `${line.label}-${index}`, color: line.color, x: chartX(time, frame.value), y: chartY(value, frame.value) }]
    }),
  ),
)

function latestValue(values: Array<number | null>): number | null {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index]
    if (value != null) return value
  }
  return null
}

function highestValue(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value != null)
  return present.length ? Math.max(...present) : null
}

const legend = computed(() =>
  props.series.map((line) => {
    const latest = latestValue(line.values)
    return { label: line.label, color: line.color, text: latest == null ? '—' : props.format(latest) }
  }),
)

const summaryText = computed(() => {
  if (!hasData.value) return `${props.title}：这段时间没有数据`
  const parts = props.series.map((line) => {
    const latest = latestValue(line.values)
    const highest = highestValue(line.values)
    if (latest == null || highest == null) return `${line.label}没有数据`
    return `${line.label}最新 ${props.format(latest)}，最高 ${props.format(highest)}`
  })
  return `${props.title}：${parts.join('；')}`
})

const axisLabels = computed(() => {
  const middle = props.start + (props.end - props.start) / 2
  return [props.start, middle, props.end].map((time) => {
    const date = new Date(time)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  })
})

const hovered = ref<number | null>(null)
const plot = ref<HTMLElement | null>(null)

function onPointerMove(event: PointerEvent): void {
  const element = plot.value
  if (!element || !timestamps.value.length) return
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0) return
  const x = ((event.clientX - rect.left) / rect.width) * WIDTH
  const index = nearestIndex(timestamps.value, x, frame.value)
  hovered.value = index >= 0 ? index : null
}

function onKeydown(event: KeyboardEvent): void {
  const count = timestamps.value.length
  if (!count) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    const step = event.key === 'ArrowLeft' ? -1 : 1
    const current = hovered.value ?? (step < 0 ? count : -1)
    hovered.value = Math.min(count - 1, Math.max(0, current + step))
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    hovered.value = event.key === 'Home' ? 0 : count - 1
  } else if (event.key === 'Escape') {
    hovered.value = null
  }
}

const tooltip = computed(() => {
  const index = hovered.value
  if (index == null) return null
  const time = props.times[index]
  const stamp = timestamps.value[index]
  if (time == null || stamp == null) return null
  const x = chartX(stamp, frame.value)
  return {
    x,
    left: `${(x / WIDTH) * 100}%`,
    alignRight: x > WIDTH * 0.6,
    time: formatClock(time),
    rows: props.series.map((line) => {
      const value = line.values[index]
      return { label: line.label, color: line.color, text: value == null ? '—' : props.format(value) }
    }),
  }
})
</script>

<template>
  <figure class="monitor-chart">
    <figcaption class="monitor-chart-heading">
      <span class="monitor-chart-title">
        <strong>{{ title }}</strong>
        <small v-if="subtitle">{{ subtitle }}</small>
      </span>
      <span class="monitor-chart-legend">
        <span v-for="item in legend" :key="item.label" class="monitor-legend-item">
          <i :style="{ background: item.color }" aria-hidden="true"></i>{{ item.label }} <b>{{ item.text }}</b>
        </span>
      </span>
    </figcaption>
    <div
      ref="plot"
      class="monitor-chart-plot"
      tabindex="0"
      role="img"
      :aria-label="summaryText"
      @pointermove="onPointerMove"
      @pointerleave="hovered = null"
      @keydown="onKeydown"
      @blur="hovered = null"
    >
      <span class="monitor-chart-max" aria-hidden="true">{{ format(frame.max) }}</span>
      <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" aria-hidden="true">
        <line class="monitor-chart-gridline" x1="0" :y1="0" :x2="WIDTH" :y2="0" />
        <line class="monitor-chart-gridline" x1="0" :y1="HEIGHT / 2" :x2="WIDTH" :y2="HEIGHT / 2" />
        <line class="monitor-chart-axis" x1="0" :y1="HEIGHT" :x2="WIDTH" :y2="HEIGHT" />
        <path v-for="line in paths" :key="line.label" :d="line.d" :stroke="line.color" class="monitor-chart-line" />
        <circle v-for="dot in dots" :key="dot.key" :cx="dot.x" :cy="dot.y" r="2.5" :fill="dot.color" />
        <line v-if="tooltip" class="monitor-chart-cursor" :x1="tooltip.x" y1="0" :x2="tooltip.x" :y2="HEIGHT" />
      </svg>
      <span v-if="!hasData" class="monitor-chart-empty">这段时间没有数据</span>
      <div v-if="tooltip" class="monitor-chart-tooltip" :class="{ 'is-right': tooltip.alignRight }" :style="{ left: tooltip.left }">
        <strong>{{ tooltip.time }}</strong>
        <span v-for="row in tooltip.rows" :key="row.label"><i :style="{ background: row.color }" aria-hidden="true"></i>{{ row.label }} {{ row.text }}</span>
      </div>
    </div>
    <div class="monitor-chart-times" aria-hidden="true">
      <span v-for="(label, index) in axisLabels" :key="index">{{ label }}</span>
    </div>
  </figure>
</template>
