<script setup lang="ts">
import { computed } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { formatCurrency } from '@/lib/wallecx/currency'
import { useChartTheme } from '@/composables/useChartTheme'
import type { TrendPoint } from '@/lib/wallet/overview'

const props = defineProps<{ points: TrendPoint[] }>()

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
        label: (ctx: { parsed: { y: number } }) => formatCurrency(ctx.parsed.y),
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
      ticks: {
        color: mutedColor.value,
        callback: (value: number | string) => formatCurrency(Number(value)),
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

    <table class="sr-only">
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
          <td>{{ formatCurrency(point.total) }}</td>
        </tr>
      </tbody>
    </table>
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
