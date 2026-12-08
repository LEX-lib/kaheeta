<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { formatMinorUnits } from '@/lib/finance/money'
import type { NetWorthPoint } from '@/lib/finance/netWorthHistory'

/**
 * Month snapshot for `/wallet/insights`: hero net worth, the assets/liabilities
 * split, and the change against the previous month.
 *
 * All figures arrive as integer minor units for a single `currency`; nothing is
 * summed or converted here. `point === null` renders a quiet placeholder so the
 * card never disappears from the layout.
 */
const props = defineProps<{
  point: NetWorthPoint | null
  previous?: NetWorthPoint | null
  currency: string
}>()

const monthLabel = computed(() => {
  const date = props.point?.date
  return date ? dayjs(date).format('MMMM YYYY') : ''
})

const previousMonthLabel = computed(() => {
  const date = props.previous?.date
  return date ? dayjs(date).format('MMMM YYYY') : ''
})

const isNegative = computed(() => (props.point?.net ?? 0) < 0)

const netValue = computed(() =>
  props.point ? formatMinorUnits(props.point.net, props.currency) : '',
)
const assetsValue = computed(() =>
  props.point ? formatMinorUnits(props.point.assets, props.currency) : '',
)
const liabilitiesValue = computed(() =>
  props.point ? formatMinorUnits(props.point.liabilities, props.currency) : '',
)

const delta = computed(() => {
  if (!props.point || !props.previous) return null
  return props.point.net - props.previous.net
})

const isUp = computed(() => (delta.value ?? 0) > 0)
const isDown = computed(() => (delta.value ?? 0) < 0)
const isFlat = computed(() => delta.value === 0)

/** Signed absolute change, e.g. "+₱1,200.00" / "-₱340.00". */
const deltaValue = computed(() => {
  const value = delta.value
  if (value === null) return ''
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}${formatMinorUnits(Math.abs(value), props.currency)}`
})

/** Percent change vs the previous month, or `null` when there is no usable base. */
const deltaPct = computed(() => {
  const value = delta.value
  const previousNet = props.previous?.net ?? 0
  if (value === null || previousNet === 0) return null
  return (value / Math.abs(previousNet)) * 100
})

const deltaPctLabel = computed(() => {
  const pct = deltaPct.value
  if (pct === null || !Number.isFinite(pct)) return ''
  const sign = pct > 0 ? '+' : pct < 0 ? '-' : ''
  return `${sign}${Math.abs(pct).toFixed(1)}%`
})

const changeIcon = computed(() => {
  if (isUp.value) return 'mdi:arrow-up-bold'
  if (isDown.value) return 'mdi:arrow-down-bold'
  return 'mdi:minus'
})
</script>

<template>
  <section class="nw-breakdown" data-testid="net-worth-breakdown">
    <template v-if="point">
      <header class="nwb-header">
        <div class="nw-heading">
          <h2 class="nw-title">Net worth</h2>
          <p class="nw-month">{{ monthLabel }}</p>
        </div>
        <p v-if="previous" class="nw-previous">vs {{ previousMonthLabel }}</p>
      </header>

      <p class="nw-value" :class="{ 'is-negative': isNegative }">{{ netValue }}</p>

      <dl class="nw-split">
        <div class="nw-figure">
          <dt>Assets</dt>
          <dd>{{ assetsValue }}</dd>
        </div>
        <div class="nw-figure">
          <dt>Liabilities</dt>
          <dd>{{ liabilitiesValue }}</dd>
        </div>
      </dl>

      <p v-if="previous && delta !== null" class="nw-change" :class="{ 'is-up': isUp, 'is-down': isDown }">
        <iconify-icon :icon="changeIcon" width="16" height="16" aria-hidden="true"></iconify-icon>
        <span v-if="isFlat">No change</span>
        <template v-else>
          <span class="nw-change-value">{{ deltaValue }}</span>
          <span v-if="deltaPctLabel" class="nw-change-pct">({{ deltaPctLabel }})</span>
        </template>
        <span class="nw-change-label">from the previous month</span>
      </p>
    </template>

    <p v-else class="nw-placeholder">
      Select a month on the chart to see its breakdown.
    </p>
  </section>
</template>

<style scoped>
.nw-breakdown {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background:
    linear-gradient(135deg, var(--color-brand-accent-light), transparent 62%),
    var(--color-surface-card);
  min-width: 0;
}

.nwb-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
  min-width: 0;
}

.nw-heading {
  min-width: 0;
}

.nw-title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.nw-month {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-body);
  overflow-wrap: anywhere;
}

.nw-previous {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.nw-value {
  margin: 0;
  font-size: clamp(2rem, 1.6rem + 2vw, 2.75rem);
  font-weight: 700;
  line-height: 1.1;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
  min-width: 0;
}

.nw-value.is-negative {
  color: var(--color-status-error);
}

.nw-split {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.5rem 1.5rem;
  margin: 0.25rem 0 0;
  min-width: 0;
}

@media (min-width: 480px) {
  .nw-split {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.nw-figure {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.nw-figure dt {
  font-size: 0.75rem;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.nw-figure dd {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-body);
  overflow-wrap: anywhere;
}

.nw-change {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.25rem 0.375rem;
  margin: 0.25rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  min-width: 0;
}

.nw-change-value {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.nw-change.is-up .nw-change-value {
  color: var(--color-chart-3);
}

.nw-change.is-down .nw-change-value {
  color: var(--color-status-error);
}

.nw-change-pct,
.nw-change-label {
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.nw-placeholder {
  margin: 0;
  padding: 0.75rem 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}
</style>
