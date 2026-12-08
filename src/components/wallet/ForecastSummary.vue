<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { formatMinorUnits } from '@/lib/finance/money'
import { buildForecast, type ForecastResult } from '@/lib/finance/forecast'
import OverviewStatCard from './OverviewStatCard.vue'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Overview → planning summary.
 *
 * Self-contained: the parent loads accounts, the ledger and the recurring rules
 * (each with independent error handling), and this card owns every forecast
 * computation. A forecast failure therefore shows a retry inside the card and
 * never blanks the spend/budget/income stats above it.
 */
const props = withDefaults(
  defineProps<{
    accounts: FinanceAccount[]
    transactions: FinanceTransaction[]
    rules: FinanceRecurringRule[]
    currency: string
    isLoading?: boolean
    error?: string | null
    horizonDays?: number
  }>(),
  { isLoading: false, error: null, horizonDays: 30 },
)

defineEmits<{ retry: [] }>()

const AS_OF = dayjs().format('YYYY-MM-DD')
const UPCOMING_WINDOW_DAYS = 7

const forecast = computed<ForecastResult | null>(() => {
  try {
    return buildForecast({
      asOf: AS_OF,
      horizonDays: props.horizonDays,
      accounts: props.accounts,
      transactions: props.transactions,
      rules: props.rules,
    })
  } catch (error) {
    console.error('ForecastSummary: forecast failed', error)
    return null
  }
})

// Let the engine pick the currency from the accounts it can actually project;
// the page's display currency is only a fallback for the loading/empty states.
// Otherwise a focused display currency with no accounts would render all zeros.
const forecastCurrency = computed(() => forecast.value?.currency ?? props.currency)

const hasRules = computed(() => props.rules.filter((rule) => rule.active !== false).length > 0)

const projected = computed(() => forecast.value?.days.at(-1)?.netWorth ?? 0)
const projectedDelta = computed(() => projected.value - (forecast.value?.netWorthNow ?? 0))
const projectedHelper = computed(() => {
  if (!forecast.value) return null
  const delta = projectedDelta.value
  const formatted = formatMinorUnits(Math.abs(delta), forecastCurrency.value)
  if (delta === 0) return `Unchanged over ${props.horizonDays} days`
  return delta > 0
    ? `+${formatted} over ${props.horizonDays} days`
    : `−${formatted} over ${props.horizonDays} days`
})
const projectedTone = computed<'default' | 'danger'>(() =>
  projected.value < 0 ? 'danger' : 'default',
)

const safeToSpend = computed(() => forecast.value?.safeToSpend ?? 0)

// The headline total covers the whole 7-day window; the list shows the first 5.
const upcomingWindow = computed(() => {
  if (!forecast.value) return []
  const limit = dayjs(AS_OF).add(UPCOMING_WINDOW_DAYS, 'day').format('YYYY-MM-DD')
  return forecast.value.upcoming.filter(
    (item) => item.type === 'expense' && item.date >= AS_OF && item.date <= limit,
  )
})

const upcoming = computed(() => upcomingWindow.value.slice(0, 5))

const upcomingTotal = computed(() =>
  upcomingWindow.value.reduce((sum, item) => sum + item.amount, 0),
)

const upcomingHelper = computed(() => {
  const items = upcomingWindow.value
  if (items.length === 0) return 'Nothing due in the next 7 days'
  // The amount is already the card value — say when, not repeat the total.
  const count = `${items.length} bill${items.length === 1 ? '' : 's'}`
  const next = items[0]?.date
  return next ? `${count} · next ${dayjs(next).format('D MMM')}` : count
})

function formatDay(date: string): string {
  return dayjs(date).format('D MMM')
}
</script>

<template>
  <section class="forecast-summary" aria-label="Forecast">
    <header class="forecast-header">
      <h2 class="forecast-title">Cash-flow forecast</h2>
      <RouterLink :to="{ name: 'wallet-forecast' }" class="forecast-link">
        View forecast
        <iconify-icon icon="mdi:arrow-right" width="16" height="16" aria-hidden="true"></iconify-icon>
      </RouterLink>
    </header>

    <div v-if="isLoading" class="forecast-state">Loading forecast…</div>

    <div v-else-if="error" class="forecast-state" role="alert">
      <p class="forecast-error">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined size="small" @click="$emit('retry')" />
    </div>

    <div v-else-if="!hasRules" class="forecast-state">
      <p class="forecast-empty">Add a recurring income or bill to see where your balance is heading.</p>
      <RouterLink :to="{ name: 'wallet-forecast' }" class="forecast-cta">
        Add recurring items
      </RouterLink>
    </div>

    <div v-else-if="forecast" class="forecast-stats">
      <OverviewStatCard
        title="Safe to spend"
        :value="formatMinorUnits(safeToSpend, forecastCurrency)"
        helper="After committed bills and a 10% buffer"
      />

      <OverviewStatCard
        title="Projected net worth"
        :value="formatMinorUnits(projected, forecastCurrency)"
        :helper="projectedHelper"
        :tone="projectedTone"
      />

      <OverviewStatCard title="Due in 7 days" :value="formatMinorUnits(upcomingTotal, forecastCurrency)" :helper="upcomingHelper">
        <ul v-if="upcoming.length > 0" class="upcoming-list">
          <li v-for="item in upcoming" :key="`${item.date}-${item.ruleId}`" class="upcoming-row">
            <span class="upcoming-date">{{ formatDay(item.date) }}</span>
            <span class="upcoming-desc">{{ item.description }}</span>
            <span class="upcoming-amount">{{ formatMinorUnits(item.amount, forecastCurrency) }}</span>
          </li>
        </ul>
      </OverviewStatCard>
    </div>
  </section>
</template>

<style scoped>
.forecast-summary {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.forecast-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.forecast-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.forecast-link {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.forecast-link:hover {
  text-decoration: underline;
}

.forecast-stats {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1rem;
}

@media (min-width: 768px) {
  .forecast-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.forecast-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
}

.forecast-empty,
.forecast-error {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.forecast-error {
  color: var(--color-status-error);
}

.forecast-cta {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.forecast-cta:hover {
  text-decoration: underline;
}

.upcoming-list {
  margin: 0.25rem 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.upcoming-row {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  font-size: 0.8125rem;
  color: var(--color-typo-body);
  min-width: 0;
}

.upcoming-date {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  color: var(--color-typo-muted);
}

.upcoming-desc {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.upcoming-amount {
  flex: 0 0 auto;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
