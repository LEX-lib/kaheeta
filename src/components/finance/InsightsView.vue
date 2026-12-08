<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { buildNetWorthHistory, type NetWorthRange, type CurrencyNetWorthSeries } from '@/lib/finance/netWorthHistory'
import { pickOverviewCurrency } from '@/lib/finance/overview'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import NetWorthBreakdown from './NetWorthBreakdown.vue'
import NetWorthHistoryChart from './NetWorthHistoryChart.vue'

/**
 * `/wallet/insights` — net worth over time.
 *
 * The whole (non-deleted) ledger is read once; `buildNetWorthHistory` sweeps it
 * into one monthly series **per currency** (never summed). The page picks one
 * currency at a time and lets the range control refold the same ledger.
 *
 * Reads mirror ForecastView.loadCore: accounts + ledger together in one
 * try/catch, because the history is meaningless without both.
 */
const accounts = ref<FinanceAccount[]>([])
const transactions = ref<FinanceTransaction[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)

const range = ref<NetWorthRange>(6)
const currency = ref('')

const selectedIndex = ref(0)

// One snapshot for the page lifetime; the month buckets must not drift while
// the tab stays open past midnight.
const now = dayjs()

const rangeOptions: Array<{ label: string; value: NetWorthRange }> = [
  { label: '3M', value: 3 },
  { label: '6M', value: 6 },
  { label: '12M', value: 12 },
  { label: 'All', value: 'all' },
]

const series = computed<CurrencyNetWorthSeries[]>(() =>
  buildNetWorthHistory({
    accounts: accounts.value,
    transactions: transactions.value,
    asOf: now,
    range: range.value,
  }),
)

const hasActiveAccounts = computed(() => accounts.value.some((account) => !account.archived))

const currencyOptions = computed(() =>
  series.value.map((item) => ({ label: item.currency, value: item.currency })),
)

const activeSeries = computed<CurrencyNetWorthSeries | null>(() => {
  const list = series.value
  return list.find((item) => item.currency === currency.value) ?? list[0] ?? null
})

const points = computed(() => activeSeries.value?.points ?? [])

const selectedPoint = computed(() => points.value[selectedIndex.value] ?? null)
const previousPoint = computed(() =>
  selectedIndex.value > 0 ? points.value[selectedIndex.value - 1] ?? null : null,
)

/**
 * Announced when the selected month changes (chart hover is pointer-only, but
 * the keyboard arrows and clicks must be audible).
 */
const selectedLiveSummary = computed(() => {
  const point = selectedPoint.value
  const active = activeSeries.value
  if (!point || !active) return ''
  const month = dayjs(point.date).format('MMMM YYYY')
  const net = formatMinorUnits(point.net, active.currency)
  const assets = formatMinorUnits(point.assets, active.currency)
  const liabilities = formatMinorUnits(point.liabilities, active.currency)
  return `${month}: net worth ${net}, assets ${assets}, liabilities ${liabilities}.`
})

const firstPointMonth = computed(() => {
  const first = points.value[0]
  return first ? dayjs(first.date).format('MMMM YYYY') : ''
})

const currencyNotice = computed(() => {
  if (series.value.length <= 1) return null
  const codes = series.value.map((item) => item.currency).join(', ')
  return `${codes} are charted separately — amounts are never converted or combined.`
})

const tableCaption = computed(() => {
  const active = activeSeries.value
  const first = points.value[0]
  const last = points.value[points.value.length - 1]
  if (!active || !first || !last) return 'Net worth history'
  return `Net worth history in ${active.currency} from ${dayjs(first.date).format('MMMM YYYY')} to ${dayjs(last.date).format('MMMM YYYY')}`
})

/** Case-insensitive lookup that returns the series' own currency code. */
function seriesCodeFor(list: CurrencyNetWorthSeries[], wanted: string): string | null {
  const upper = wanted.trim().toUpperCase()
  if (upper === '') return null
  const found = list.find((item) => item.currency.toUpperCase() === upper)
  return found ? found.currency : null
}

// Keep the currency selection valid whenever the ledger reloads or the range
// changes the set of currencies. Preference: Overview's dominant currency,
// then PHP, then whatever came first.
watch(
  series,
  (list) => {
    if (list.length === 0) {
      currency.value = ''
      return
    }
    if (seriesCodeFor(list, currency.value)) return

    currency.value =
      seriesCodeFor(list, pickOverviewCurrency(transactions.value, [])) ??
      seriesCodeFor(list, 'PHP') ??
      list[0]?.currency ??
      ''
  },
  { immediate: true },
)

// A new series or range means new buckets: snap the selection to the latest
// month, which is the "current" snapshot the breakdown should open on.
watch(
  activeSeries,
  (active) => {
    const length = active?.points.length ?? 0
    selectedIndex.value = length > 0 ? length - 1 : 0
  },
  { immediate: true },
)

async function loadCore(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    const [accountRecords, transactionRecords] = await Promise.all([
      instrumentedGetFullList<FinanceAccount>('kaheeta_accounts', {
        sort: 'sort_order,name',
        requestKey: 'insights-accounts',
      }),
      instrumentedGetFullList<FinanceTransaction>('kaheeta_transactions', {
        // History needs the full ledger (opening balances + every movement). A
        // bounded window or server aggregate is the same Phase 4 backlog item
        // that ForecastView and AccountsView carry.
        filter: pb.filter('deleted_at = ""'),
        sort: '-transaction_date,-created',
        requestKey: 'insights-transactions',
      }),
    ])
    accounts.value = accountRecords
    transactions.value = transactionRecords
  } catch (err) {
    console.error('InsightsView: load failed', err)
    error.value = "Couldn't load your history."
  } finally {
    isLoading.value = false
  }
}

onMounted(() => {
  void loadCore()
})
</script>

<template>
  <div class="insights-view">
    <header class="insights-header">
      <div class="insights-heading">
        <h1 class="insights-title">Insights</h1>
        <p class="insights-subtitle">
          How your net worth has changed, month by month.
        </p>
      </div>
    </header>

    <WallecxSkeleton v-if="isLoading" variant="overview" />

    <section v-else-if="error" class="insights-state" role="alert">
      <iconify-icon icon="mdi:alert-circle-outline" width="28" height="28" aria-hidden="true"></iconify-icon>
      <p class="insights-state-title">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined @click="loadCore" />
    </section>

    <section
      v-else-if="!hasActiveAccounts"
      class="insights-state"
      data-testid="insights-empty-accounts"
    >
      <iconify-icon icon="mdi:chart-timeline-variant" width="40" height="40" aria-hidden="true"></iconify-icon>
      <h2 class="insights-state-title">Add an account to start your history</h2>
      <p class="insights-state-copy">
        Your net worth is built from account balances. Add a cash, bank, e-wallet, or credit
        account and the history starts from the month it was created.
      </p>
      <RouterLink :to="{ name: 'wallet-accounts' }" class="insights-empty-link">
        Go to accounts
        <iconify-icon icon="mdi:arrow-right" width="18" height="18" aria-hidden="true"></iconify-icon>
      </RouterLink>
    </section>

    <template v-else-if="activeSeries">
      <div class="insights-controls">
        <div class="insights-control">
          <span class="insights-control-label">Range</span>
          <SelectButton
            v-model="range"
            :options="rangeOptions"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            aria-label="History range"
          />
        </div>
        <div v-if="series.length > 1" class="insights-control">
          <span class="insights-control-label">Currency</span>
          <Select
            v-model="currency"
            :options="currencyOptions"
            option-label="label"
            option-value="value"
            aria-label="Currency"
            class="insights-currency"
          />
        </div>
      </div>

      <p v-if="currencyNotice" class="insights-notice" role="status">{{ currencyNotice }}</p>

      <NetWorthBreakdown
        :point="selectedPoint"
        :previous="previousPoint"
        :currency="activeSeries.currency"
      />

      <p class="sr-only" aria-live="polite">{{ selectedLiveSummary }}</p>

      <NetWorthHistoryChart
        v-if="points.length > 1"
        v-model:selected-index="selectedIndex"
        :points="points"
        :currency="activeSeries.currency"
      />

      <section v-else-if="points.length === 1" class="insights-state insights-state--inline">
        <iconify-icon icon="mdi:timeline-clock-outline" width="28" height="28" aria-hidden="true"></iconify-icon>
        <h2 class="insights-state-title">Not enough history yet</h2>
        <p class="insights-state-copy">
          The chart appears once there are two months to compare. Your first point,
          {{ firstPointMonth }}, is the month your earliest account was created.
        </p>
      </section>

      <section v-else class="insights-state insights-state--inline">
        <iconify-icon icon="mdi:timeline-clock-outline" width="28" height="28" aria-hidden="true"></iconify-icon>
        <h2 class="insights-state-title">No history to show yet</h2>
        <p class="insights-state-copy">
          Add an account or a transaction and check back once there is something to chart.
        </p>
      </section>

      <p class="insights-explainer">
        Opens at your first account. Imported history can appear as a single step.
      </p>

      <div class="sr-only">
        <table data-testid="net-worth-history-table">
          <caption>{{ tableCaption }}</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Assets</th>
              <th scope="col">Liabilities</th>
              <th scope="col">Net worth</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="point in points"
              :key="point.date"
              data-testid="net-worth-history-row"
            >
              <th scope="row">{{ dayjs(point.date).format('MMMM YYYY') }}</th>
              <td>{{ formatMinorUnits(point.assets, activeSeries.currency) }}</td>
              <td>{{ formatMinorUnits(point.liabilities, activeSeries.currency) }}</td>
              <td>{{ formatMinorUnits(point.net, activeSeries.currency) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <section v-else class="insights-state">
      <iconify-icon icon="mdi:timeline-clock-outline" width="40" height="40" aria-hidden="true"></iconify-icon>
      <h2 class="insights-state-title">No history to show yet</h2>
      <p class="insights-state-copy">
        Add a transaction or account and check back once there is something to chart.
      </p>
    </section>
  </div>
</template>

<style scoped>
.insights-view {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  min-width: 0;
}

.insights-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.insights-heading {
  min-width: 0;
}

.insights-title {
  margin: 0;
  font-size: clamp(1.375rem, 1.1rem + 1vw, 1.75rem);
  font-weight: 700;
  color: var(--color-typo-heading);
}

.insights-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.insights-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem 1.5rem;
  min-width: 0;
}

.insights-control {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
  max-width: 100%;
}

.insights-control-label {
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.insights-control :deep(.p-selectbutton) {
  display: flex;
  flex-wrap: wrap;
}

.insights-control :deep(.p-togglebutton) {
  min-height: 44px;
}

.insights-currency {
  width: 7.5rem;
  max-width: 100%;
}

.insights-notice {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.insights-explainer {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.insights-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 2.5rem 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  text-align: center;
  color: var(--color-typo-muted);
  min-width: 0;
}

.insights-state--inline {
  padding: 1.75rem 1rem;
}

.insights-state-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.insights-state-copy {
  margin: 0 0 0.5rem;
  max-width: 32rem;
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

.insights-empty-link {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-height: 44px;
  padding: 0 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.5rem;
  background: var(--color-surface-card-2);
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.insights-empty-link:hover {
  color: var(--color-typo-link);
  border-color: var(--color-brand-accent);
}

.insights-empty-link:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}
</style>
