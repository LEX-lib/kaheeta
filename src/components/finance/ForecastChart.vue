<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { useMediaQuery } from '@vueuse/core'
import { formatMinorUnits } from '@/lib/finance/money'
import { useChartTheme } from '@/composables/useChartTheme'
import type { ForecastDay } from '@/lib/finance/forecast'

/**
 * Projected balance line for the Forecast page.
 *
 * `days` is already built by `buildForecast`, so this component only draws: one
 * point per day, today marked with a highlight dot, and a dashed zero baseline
 * whenever the projection dips below zero. Chart.js paints to <canvas>, which
 * cannot read CSS variables, so colors come from `useChartTheme()` plus the
 * theme-independent status token read once below.
 */
const props = defineProps<{
  days: ForecastDay[]
  currency: string
  metric: 'netWorth' | 'liquid'
}>()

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

// Status colors are theme-independent (see base.css), so one read is enough.
// It can still be empty if this lazy route mounts before the stylesheet is
// applied, so every chart color is normalised through `safeColor()`.
const zeroLineToken = readStatusColor('--color-status-error')

/** Chart.js throws if a color string is empty (e.g. addColorStop('')). */
const FALLBACK_LINE_COLOR = '#002244'
const FALLBACK_ZERO_COLOR = '#b3261e'

function safeColor(value: string | undefined, fallback = FALLBACK_LINE_COLOR): string {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? fallback : trimmed
}

function readStatusColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

const METRIC_LABELS: Record<'netWorth' | 'liquid', string> = {
  netWorth: 'Net worth',
  liquid: 'Liquid balance',
}

const metricLabel = computed(() => METRIC_LABELS[props.metric])

const values = computed(() =>
  props.days.map((day) => (props.metric === 'liquid' ? day.liquid : day.netWorth)),
)

const minValue = computed(() => (values.value.length ? Math.min(...values.value) : 0))
const hasNegative = computed(() => minValue.value < 0)

// Sit slightly below the lowest point so a negative dip is never clipped.
const suggestedMin = computed(() => {
  const min = minValue.value
  const padding = Math.max(100, Math.round(Math.abs(min) * 0.05))
  return min - padding
})

const lastDateLabel = computed(() => {
  const last = props.days[props.days.length - 1]?.date
  return last ? dayjs(last).format('D MMM') : ''
})

const ariaLabel = computed(() => {
  const first = props.days[0]?.date
  const last = props.days[props.days.length - 1]?.date
  if (!first || !last) return `${metricLabel.value} projection`
  return `${metricLabel.value} projection from ${dayjs(first).format('D MMM')} to ${dayjs(last).format('D MMM')}, in ${props.currency}`
})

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

interface ScriptableChartContext {
  chart: {
    ctx: CanvasRenderingContext2D
    chartArea?: { top: number; bottom: number }
  }
}

const chartData = computed(() => {
  const lineColor =
    props.metric === 'liquid'
      ? safeColor(paletteColors.value[3] || axisColor.value)
      : safeColor(paletteColors.value[1] || axisColor.value)
  const data = values.value

  const datasets: Array<Record<string, unknown>> = [
    {
      label: metricLabel.value,
      data,
      borderColor: lineColor,
      backgroundColor: (context: ScriptableChartContext) => {
        const { ctx, chartArea } = context.chart
        if (!chartArea) return withAlpha(lineColor, 0.16)
        const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom)
        gradient.addColorStop(0, withAlpha(lineColor, 0.28))
        gradient.addColorStop(1, withAlpha(lineColor, 0))
        return gradient
      },
      fill: true,
      tension: 0.25,
      borderWidth: 2,
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHitRadius: 16,
    },
  ]

  // Zero reference line: a plain dataset of zeros keeps this dependency-free
  // (no chartjs-plugin-annotation).
  if (hasNegative.value) {
    datasets.push({
      label: 'Zero',
      data: data.map(() => 0),
      borderColor: safeColor(zeroLineToken, FALLBACK_ZERO_COLOR),
      borderDash: [6, 4],
      borderWidth: 1,
      pointRadius: 0,
      fill: false,
      tension: 0,
    })
  }

  // Mark today (the first projected day) with a single highlighted point.
  if (data.length > 0) {
    const todayColor = safeColor(paletteColors.value[3] || axisColor.value)
    datasets.push({
      label: 'Today',
      data: data.map((value, index) => (index === 0 ? value : null)),
      borderColor: todayColor,
      backgroundColor: todayColor,
      showLine: false,
      pointRadius: 4,
      pointHoverRadius: 5,
      fill: false,
    })
  }

  return {
    labels: props.days.map((day) => dayjs(day.date).format('D MMM')),
    datasets,
  }
})

const chartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: reducedMotion.value ? 0 : 200 },
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: { display: false },
    tooltip: {
      enabled: true,
      backgroundColor: surfaceColor.value,
      titleColor: headingColor.value,
      bodyColor: axisColor.value,
      borderColor: dividerColor.value,
      borderWidth: 1,
      // The zero baseline and today marker are decoration, not data points.
      filter: (item: { datasetIndex: number }) => item.datasetIndex === 0,
      callbacks: {
        label: (context: { parsed: { y: number | null } }) =>
          context.parsed.y === null
            ? ''
            : formatMinorUnits(context.parsed.y, props.currency),
      },
    },
  },
  scales: {
    x: {
      ticks: {
        color: mutedColor.value,
        autoSkip: true,
        maxTicksLimit: 6,
        maxRotation: 0,
      },
      grid: { display: false },
      border: { color: dividerColor.value },
    },
    y: {
      suggestedMin: suggestedMin.value,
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
  <section class="forecast-chart">
    <header class="chart-header">
      <div class="chart-heading">
        <h2 class="chart-title">
          Projected {{ metric === 'liquid' ? 'liquid balance' : 'net worth' }}
        </h2>
        <p class="chart-subtitle">Today → {{ lastDateLabel }} · {{ currency }}</p>
      </div>
      <span v-if="hasNegative" class="chart-warning">
        <iconify-icon icon="mdi:alert-circle-outline" width="18" height="18" aria-hidden="true"></iconify-icon>
        Below zero
      </span>
    </header>

    <div class="chart-body">
      <Chart
        type="line"
        :data="chartData"
        :options="chartOptions"
        role="img"
        :aria-label="ariaLabel"
        class="w-full h-full"
      />
    </div>

    <div class="sr-only">
      <table>
        <caption>
          {{ ariaLabel }}
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">{{ metricLabel }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="day in days" :key="day.date">
            <th scope="row">{{ dayjs(day.date).format('D MMM YYYY') }}</th>
            <td>{{ formatMinorUnits(metric === 'liquid' ? day.liquid : day.netWorth, currency) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.forecast-chart {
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
}

.chart-warning {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--color-status-error);
}

.chart-body {
  position: relative;
  height: 240px;
  min-width: 0;
}

@media (min-width: 640px) {
  .chart-body {
    height: 280px;
  }
}
</style>
