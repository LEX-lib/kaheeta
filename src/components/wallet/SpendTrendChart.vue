<script setup lang="ts">
import { computed } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { formatMinorUnits } from '@/lib/finance/money'
import { useChartTheme } from '@/composables/useChartTheme'
import type { TrendPoint } from '@/lib/finance/overview'

/**
 * `points[].total` is an integer in minor units (centavos); the axis, tooltip,
 * and accessible table all format through `formatMinorUnits`.
 */
const props = withDefaults(
  defineProps<{ points: TrendPoint[]; currency?: string }>(),
  { currency: 'PHP' },
)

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

const chartData = computed(() => ({
  labels: props.points.map((point) => point.label),
  datasets: [
    {
      label: 'Spend',
      data: props.points.map((point) => point.total),
      backgroundColor: paletteColors.value[0] ?? '#002244',
      hoverBackgroundColor: paletteColors.value[3] ?? '#e89820',
      borderRadius: 6,
      maxBarThickness: 48,
    },
  ],
}))

const chartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: reducedMotion.value ? 0 : 200 },
  plugins: {
    legend: { display: false },
    tooltip: {
      enabled: true,
      backgroundColor: surfaceColor.value,
      titleColor: headingColor.value,
      bodyColor: axisColor.value,
      borderColor: dividerColor.value,
      borderWidth: 1,
      callbacks: {
        label: (ctx: { parsed: { y: number } }) =>
          formatMinorUnits(ctx.parsed.y, props.currency),
      },
    },
  },
  scales: {
    x: {
      ticks: { color: mutedColor.value },
      grid: { display: false },
      border: { color: dividerColor.value },
    },
    y: {
      beginAtZero: true,
      // Keep the empty/no-spend axis readable: Chart.js otherwise picks a
      // fractional cent range and repeats "₱0.01" ticks. The floor is ₱1.
      suggestedMax: Math.max(100, ...props.points.map((point) => point.total)),
      ticks: {
        color: mutedColor.value,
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
  <section class="trend-card">
    <header class="trend-header">
      <h2 class="trend-title">Spending trend</h2>
      <span class="trend-subtitle">Last 6 months</span>
    </header>

    <div class="trend-body">
      <Chart
        type="bar"
        :data="chartData"
        :options="chartOptions"
        role="img"
        aria-label="Six month spending trend"
        class="w-full h-full"
      />
    </div>

    <div class="sr-only">
      <table>
        <caption>
          Six month spending trend
        </caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Total spent</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="point in points" :key="point.key">
            <th scope="row">{{ point.label }}</th>
            <td>{{ formatMinorUnits(point.total, props.currency) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.trend-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.trend-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.trend-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.trend-subtitle {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.trend-body {
  position: relative;
  height: 220px;
  min-width: 0;
}
</style>
