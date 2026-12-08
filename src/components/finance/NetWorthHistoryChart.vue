<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { useMediaQuery } from '@vueuse/core'
import { formatMinorUnits } from '@/lib/finance/money'
import { useChartTheme } from '@/composables/useChartTheme'
import type { NetWorthPoint } from '@/lib/finance/netWorthHistory'

/**
 * Monthly net-worth history line for `/wallet/insights`.
 *
 * `points` comes straight from `buildNetWorthHistory`, so every value is an
 * integer in minor units for a single currency. This component only draws:
 * net worth (thick, low-alpha fill), assets, and liabilities. Hovering or
 * clicking a month emits its index so the breakdown card can follow the chart.
 *
 * Chart.js paints to <canvas>, which cannot read CSS variables, so colors come
 * from `useChartTheme()` and are normalised through `safeColor()` (same approach
 * as ForecastChart — a lazy route can mount before the stylesheet lands).
 */
const props = defineProps<{
  points: NetWorthPoint[]
  currency: string
  selectedIndex: number
}>()

const emit = defineEmits<{ 'update:selectedIndex': [index: number] }>()

const {
  paletteColors,
  axisColor,
  mutedColor,
  headingColor,
  gridColor,
  surfaceColor,
  dividerColor,
} = useChartTheme()

const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

/** Chart.js throws if a color string is empty (e.g. addColorStop('')). */
const FALLBACK_LINE_COLOR = '#002244'
const FALLBACK_DANGER_COLOR = '#b3261e'

function safeColor(value: string | undefined, fallback = FALLBACK_LINE_COLOR): string {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? fallback : trimmed
}

/** Turn a theme color token into an rgba() string for the area fill. */
function withAlpha(color: string, alpha: number): string {
  const value = safeColor(color)

  if (value.startsWith('#')) {
    const hex = value.slice(1)
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((char) => char + char)
            .join('')
        : hex
    const int = Number.parseInt(full, 16)
    if (Number.isFinite(int)) {
      const red = (int >> 16) & 255
      const green = (int >> 8) & 255
      const blue = int & 255
      return `rgba(${red}, ${green}, ${blue}, ${alpha})`
    }
  }

  if (value.startsWith('rgb(')) {
    return value.replace(/^rgb\(/, 'rgba(').replace(/\)$/, `, ${alpha})`)
  }
  return value
}

const hasPoints = computed(() => props.points.length > 0)

const netColor = computed(() => safeColor(paletteColors.value[1] || axisColor.value))
const assetsColor = computed(() => safeColor(paletteColors.value[2] || axisColor.value))
const liabilitiesColor = computed(() =>
  safeColor(
    paletteColors.value[6] || paletteColors.value[3] || axisColor.value,
    FALLBACK_DANGER_COLOR,
  ),
)

const labels = computed(() => props.points.map((point) => dayjs(point.date).format('MMM YY')))

const firstMonth = computed(() => {
  const first = props.points[0]
  return first ? dayjs(first.date).format('MMM YYYY') : ''
})

const lastMonth = computed(() => {
  const last = props.points[props.points.length - 1]
  return last ? dayjs(last.date).format('MMM YYYY') : ''
})

const ariaLabel = computed(() => {
  if (!hasPoints.value) return `${props.currency} net worth history`
  return `${props.currency} net worth history from ${firstMonth.value} to ${lastMonth.value}. Use the left and right arrow keys to inspect each month.`
})

/**
 * Pad the axis around every plotted value. `beginAtZero` is deliberately NOT
 * forced: net worth can sit below zero (credit-heavy months), and squashing the
 * interesting range against the top of the plot would hide that.
 */
const paddedBounds = computed(() => {
  const values = props.points.flatMap((point) => [point.net, point.assets, point.liabilities])
  if (values.length === 0) return { min: -100, max: 100 }

  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  const span = Math.max(rawMax - rawMin, Math.abs(rawMax), Math.abs(rawMin), 100)
  const padding = Math.max(100, Math.round(span * 0.08))

  return { min: rawMin - padding, max: rawMax + padding }
})

const chartData = computed(() => {
  // Read `selectedIndex` at computed level so the scriptable pointRadius below
  // re-runs (and Chart.js redraws) whenever the selected month changes.
  const selected = props.selectedIndex
  const net = netColor.value
  const surface = safeColor(surfaceColor.value, '#ffffff')

  const netFill = withAlpha(net, 0.12)

  return {
    labels: labels.value,
    datasets: [
      {
        label: 'Net worth',
        data: props.points.map((point) => point.net),
        borderColor: net,
        backgroundColor: netFill,
        fill: true,
        tension: 0.25,
        borderWidth: 3,
        pointRadius: (context: { dataIndex: number }) =>
          context.dataIndex === selected ? 5 : 0,
        pointBackgroundColor: net,
        pointBorderColor: surface,
        pointBorderWidth: 2,
        pointHoverRadius: 5,
        pointHitRadius: 18,
      },
      {
        label: 'Assets',
        data: props.points.map((point) => point.assets),
        borderColor: assetsColor.value,
        backgroundColor: withAlpha(assetsColor.value, 0.1),
        fill: false,
        tension: 0.25,
        borderWidth: 1.5,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHitRadius: 18,
      },
      {
        label: 'Liabilities',
        data: props.points.map((point) => point.liabilities),
        borderColor: liabilitiesColor.value,
        backgroundColor: withAlpha(liabilitiesColor.value, 0.1),
        fill: false,
        tension: 0.25,
        borderWidth: 1.5,
        borderDash: [5, 3],
        pointRadius: 0,
        pointHoverRadius: 4,
        pointHitRadius: 18,
      },
    ],
  }
})

interface ChartElementLike {
  index: number
}

/** Clamp an active-element index into the plotted range, or `null` when absent. */
function clampIndex(elements: ChartElementLike[] | undefined): number | null {
  const index = elements?.[0]?.index
  if (typeof index !== 'number' || !Number.isFinite(index)) return null
  const last = props.points.length - 1
  if (last < 0) return null
  return Math.min(Math.max(Math.trunc(index), 0), last)
}

function emitIndex(elements: ChartElementLike[] | undefined): void {
  const index = clampIndex(elements)
  if (index === null || index === props.selectedIndex) return
  emit('update:selectedIndex', index)
}

/**
 * Keyboard equivalent of hovering the chart. The canvas is focusable, so a
 * keyboard-only user can still inspect every month even though the data table
 * is screen-reader-only.
 */
function onKeydown(event: KeyboardEvent): void {
  const last = props.points.length - 1
  if (last < 0) return

  function select(index: number): void {
    event.preventDefault()
    const next = Math.min(Math.max(index, 0), last)
    if (next !== props.selectedIndex) emit('update:selectedIndex', next)
  }

  if (event.key === 'ArrowLeft') select(props.selectedIndex - 1)
  else if (event.key === 'ArrowRight') select(props.selectedIndex + 1)
  else if (event.key === 'Home') select(0)
  else if (event.key === 'End') select(last)
}

const chartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: reducedMotion.value ? 0 : 200 },
  interaction: { mode: 'index', intersect: false },
  onHover: (_event: unknown, elements: ChartElementLike[]) => emitIndex(elements),
  onClick: (_event: unknown, elements: ChartElementLike[]) => emitIndex(elements),
  plugins: {
    legend: {
      display: true,
      position: 'top',
      align: 'end',
      labels: {
        color: mutedColor.value,
        usePointStyle: true,
        boxWidth: 8,
        boxHeight: 8,
        padding: 14,
      },
    },
    tooltip: {
      enabled: true,
      backgroundColor: surfaceColor.value,
      titleColor: headingColor.value,
      bodyColor: axisColor.value,
      borderColor: dividerColor.value,
      borderWidth: 1,
      callbacks: {
        title: (items: Array<{ dataIndex: number }>) => {
          const index = items[0]?.dataIndex ?? 0
          const point = props.points[index]
          return point ? dayjs(point.date).format('MMMM YYYY') : ''
        },
        label: (context: { dataset: { label?: string }; parsed: { y: number | null } }) => {
          const value = context.parsed.y
          if (value === null || value === undefined) return ''
          const label = context.dataset.label ?? ''
          return `${label}: ${formatMinorUnits(value, props.currency)}`
        },
      },
    },
  },
  scales: {
    x: {
      ticks: {
        color: mutedColor.value,
        autoSkip: true,
        maxTicksLimit: 8,
        maxRotation: 0,
      },
      grid: { display: false },
      border: { color: dividerColor.value },
    },
    y: {
      // Never beginAtZero: the plot must follow the data when net worth is negative.
      suggestedMin: paddedBounds.value.min,
      suggestedMax: paddedBounds.value.max,
      ticks: {
        color: mutedColor.value,
        maxTicksLimit: 5,
        callback: (value: number | string) =>
          formatMinorUnits(Number(value), props.currency),
      },
      grid: { color: gridColor.value },
      border: { color: dividerColor.value },
    },
  },
}))
</script>

<template>
  <section class="nw-chart">
    <header class="chart-header">
      <div class="chart-heading">
        <h2 class="chart-title">Net worth over time</h2>
        <p class="chart-subtitle">
          <template v-if="hasPoints">{{ firstMonth }} → {{ lastMonth }} · {{ currency }}</template>
          <template v-else>{{ currency }}</template>
        </p>
      </div>
    </header>

    <div v-if="hasPoints" class="chart-body">
      <Chart
        type="line"
        :data="chartData"
        :options="chartOptions"
        role="img"
        tabindex="0"
        :aria-label="ariaLabel"
        class="w-full h-full"
        @keydown="onKeydown"
      />
    </div>

    <p v-else class="chart-empty">No history to chart yet.</p>
  </section>
</template>

<style scoped>
.nw-chart {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.chart-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.chart-heading {
  min-width: 0;
}

.chart-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.chart-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.chart-body {
  position: relative;
  height: 260px;
  min-width: 0;
}

.chart-body :deep([role='img']:focus-visible) {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
  border-radius: 0.375rem;
}

.chart-empty {
  margin: 0;
  padding: 2rem 0;
  text-align: center;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}
</style>
