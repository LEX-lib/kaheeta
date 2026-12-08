<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { useToast } from '@/composables/useToast'
import { useWalletAction } from '@/composables/useWalletAction'
import { buildForecast } from '@/lib/finance/forecast'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import ForecastChart from './ForecastChart.vue'
import UpcomingBills from './UpcomingBills.vue'
import RecurringList from './RecurringList.vue'
import ManageRecurring from './ManageRecurring.vue'

/**
 * `/wallet/forecast` — projected balances plus the recurring rules behind them.
 *
 * Reads are deliberately split: accounts + ledger load together (the projection
 * needs both), while recurring rules and expense categories load in their own
 * try/catch. A rules failure must never blank the projection, and a projection
 * failure must never hide the rules.
 */
type StatTone = 'default' | 'danger'

interface StatCard {
  key: string
  title: string
  value: string
  helper: string
  tone: StatTone
}

const toast = useToast()
const { pendingAction, clearPendingAction } = useWalletAction()

const accounts = ref<FinanceAccount[]>([])
const transactions = ref<FinanceTransaction[]>([])
const rules = ref<FinanceRecurringRule[]>([])
const categories = ref<FinanceCategory[]>([])

const isLoading = ref(true)
const error = ref<string | null>(null)

const rulesLoading = ref(true)
const rulesError = ref<string | null>(null)

const categoriesError = ref<string | null>(null)

const horizonDays = ref(30)
const metric = ref<'netWorth' | 'liquid'>('netWorth')

const showManage = ref(false)
const manageRecord = ref<FinanceRecurringRule | null>(null)

// One snapshot for the whole page; a long-lived tab does not need to tick.
const today = dayjs().format('YYYY-MM-DD')

const horizonOptions = [
  { label: '30d', value: 30 },
  { label: '60d', value: 60 },
  { label: '90d', value: 90 },
]

const metricOptions = [
  { label: 'Net worth', value: 'netWorth' },
  { label: 'Liquid', value: 'liquid' },
]

const forecast = computed(() =>
  buildForecast({
    asOf: today,
    horizonDays: horizonDays.value,
    accounts: accounts.value,
    transactions: transactions.value,
    rules: rules.value,
  }),
)

const hasActiveAccounts = computed(() => accounts.value.some((account) => !account.archived))

const excludedNotice = computed(() => {
  const result = forecast.value
  if (result.excludedCurrencies.length === 0) return null
  return `Showing ${result.currency} only. Excluded: ${result.excludedCurrencies.join(', ')}.`
})

const summaryCards = computed<StatCard[]>(() => {
  const result = forecast.value
  const currency = result.currency
  const lowest = result.lowestNetWorth
  const lowestValue = lowest?.value ?? result.netWorthNow

  return [
    {
      key: 'liquid',
      title: 'Liquid now',
      value: formatMinorUnits(result.liquidNow, currency),
      helper: 'Cash, bank and e-wallet balances.',
      tone: 'default',
    },
    {
      key: 'net-worth',
      title: 'Net worth now',
      value: formatMinorUnits(result.netWorthNow, currency),
      helper: `All active ${currency} accounts.`,
      tone: 'default',
    },
    {
      key: 'lowest',
      title: 'Lowest projected',
      value: formatMinorUnits(lowestValue, currency),
      helper: lowest ? `On ${dayjs(lowest.date).format('D MMM')}` : 'No change in this horizon.',
      tone: lowestValue < 0 ? 'danger' : 'default',
    },
    {
      key: 'safe-to-spend',
      title: 'Safe to spend',
      value: formatMinorUnits(result.safeToSpend, currency),
      helper:
        'Liquid today minus bills due before your next income, minus a 10% buffer.',
      tone: 'default',
    },
  ]
})

async function loadCore(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    const [accountRecords, transactionRecords] = await Promise.all([
      instrumentedGetFullList<FinanceAccount>('kaheeta_accounts', {
        sort: 'sort_order,name',
        requestKey: 'forecast-accounts',
      }),
      instrumentedGetFullList<FinanceTransaction>('kaheeta_transactions', {
        // The full ledger is required because balances need history. A bounded
        // window (last 12 months + opening balances, or a server aggregate) is a
        // Phase 4 backlog item; until then this is the known unbounded read.
        filter: pb.filter('deleted_at = ""'),
        sort: '-transaction_date,-created',
        requestKey: 'forecast-transactions',
      }),
    ])
    accounts.value = accountRecords
    transactions.value = transactionRecords
  } catch (err) {
    console.error('ForecastView: load failed', err)
    error.value = "Couldn't load your accounts and ledger."
  } finally {
    isLoading.value = false
  }
}

async function loadRules(): Promise<void> {
  rulesLoading.value = true
  rulesError.value = null

  try {
    rules.value = await instrumentedGetFullList<FinanceRecurringRule>(
      'kaheeta_recurring_transactions',
      {
        sort: 'next_date,created',
        requestKey: 'forecast-recurring',
      },
    )
  } catch (err) {
    console.error('ForecastView: recurring load failed', err)
    rules.value = []
    rulesError.value = "Couldn't load your recurring items."
  } finally {
    rulesLoading.value = false
  }
}

async function loadCategories(): Promise<void> {
  categoriesError.value = null

  try {
    categories.value = await instrumentedGetFullList<FinanceCategory>('kaheeta_categories', {
      filter: pb.filter('kind = {:kind} && archived = false', { kind: 'expense' }),
      sort: 'name',
      requestKey: 'forecast-categories',
    })
  } catch (err) {
    console.error('ForecastView: categories load failed', err)
    categories.value = []
    categoriesError.value = 'Category suggestions are unavailable right now.'
  }
}

function retryPage(): void {
  void loadCore()
  void loadRules()
  void loadCategories()
}

function openAdd(): void {
  manageRecord.value = null
  showManage.value = true
}

function openEdit(rule: FinanceRecurringRule): void {
  manageRecord.value = rule
  showManage.value = true
}

function onRuleSaved(saved: FinanceRecurringRule): void {
  const exists = rules.value.some((rule) => rule.id === saved.id)
  rules.value = exists
    ? rules.value.map((rule) => (rule.id === saved.id ? saved : rule))
    : [...rules.value, saved]
  rulesError.value = null
}

function onRuleDeleted(deleted: FinanceRecurringRule): void {
  rules.value = rules.value.filter((rule) => rule.id !== deleted.id)
}

/** Pause/resume optimistically; a failed update is reverted with a toast. */
async function toggleRule(rule: FinanceRecurringRule): Promise<void> {
  const wasActive = rule.active !== false
  const nextActive = !wasActive

  function applyActive(active: boolean): void {
    rules.value = rules.value.map((item) =>
      item.id === rule.id ? { ...item, active } : item,
    )
  }

  applyActive(nextActive)

  try {
    const updated = await pb
      .collection('kaheeta_recurring_transactions')
      .update<FinanceRecurringRule>(
        rule.id,
        { active: nextActive },
        { requestKey: `forecast-recurring-toggle-${rule.id}` },
      )
    rules.value = rules.value.map((item) => (item.id === rule.id ? updated : item))
  } catch (err) {
    console.error('ForecastView: toggle failed', err)
    applyActive(wasActive)
    toast.error(
      nextActive ? 'Failed to resume recurring item.' : 'Failed to pause recurring item.',
    )
  }
}

// Deep link from the shared wallet shell (?action=add-recurring). Only consume
// the action this view owns, exactly like BudgetsView does for add-budget.
watch(
  pendingAction,
  (action) => {
    if (action !== 'add-recurring') return
    clearPendingAction()
    openAdd()
  },
  { immediate: true },
)

onMounted(() => {
  void loadCore()
  void loadRules()
  void loadCategories()
})
</script>

<template>
  <div class="forecast-view">
    <header class="forecast-header">
      <div class="forecast-heading">
        <h1 class="forecast-title">Forecast</h1>
        <p class="forecast-subtitle">
          Projected balances from your recurring items and scheduled transactions.
        </p>
      </div>
      <Button
        v-if="hasActiveAccounts"
        label="Add recurring"
        icon="pi pi-plus"
        @click="openAdd"
      />
    </header>

    <WallecxSkeleton v-if="isLoading" variant="overview" />

    <section v-else-if="error" class="forecast-state" role="alert">
      <iconify-icon icon="mdi:alert-circle-outline" width="28" height="28" aria-hidden="true"></iconify-icon>
      <p class="forecast-state-title">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined @click="retryPage" />
    </section>

    <section v-else-if="!hasActiveAccounts" class="forecast-state">
      <iconify-icon icon="mdi:chart-timeline-variant" width="40" height="40" aria-hidden="true"></iconify-icon>
      <h2 class="forecast-state-title">Add accounts and recurring items to see a forecast</h2>
      <p class="forecast-state-copy">
        Forecasting starts from your account balances. Add an account, then schedule rent,
        salary or a subscription to project it forward.
      </p>
      <RouterLink :to="{ name: 'wallet-accounts' }" class="forecast-empty-link">
        Go to accounts
        <iconify-icon icon="mdi:arrow-right" width="18" height="18" aria-hidden="true"></iconify-icon>
      </RouterLink>
    </section>

    <template v-else>
      <div class="forecast-controls">
        <div class="forecast-control">
          <span class="forecast-control-label">Horizon</span>
          <SelectButton
            v-model="horizonDays"
            :options="horizonOptions"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            aria-label="Forecast horizon"
          />
        </div>
        <div class="forecast-control">
          <span class="forecast-control-label">Project</span>
          <SelectButton
            v-model="metric"
            :options="metricOptions"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            aria-label="Forecast metric"
          />
        </div>
      </div>

      <p v-if="excludedNotice" class="forecast-notice" role="status">{{ excludedNotice }}</p>

      <section class="forecast-stats" aria-label="Forecast summary">
        <article
          v-for="card in summaryCards"
          :key="card.key"
          class="forecast-stat"
          :class="`tone-${card.tone}`"
        >
          <p class="forecast-stat-title">{{ card.title }}</p>
          <p class="forecast-stat-value">{{ card.value }}</p>
          <p class="forecast-stat-helper">{{ card.helper }}</p>
        </article>
      </section>

      <div class="forecast-body">
        <ForecastChart
          :days="forecast.days"
          :currency="forecast.currency"
          :metric="metric"
        />
        <UpcomingBills
          :items="forecast.upcoming"
          :currency="forecast.currency"
          :as-of="today"
        />
      </div>
    </template>

    <p v-if="categoriesError && hasActiveAccounts" class="forecast-notice" role="status">
      <span>{{ categoriesError }} You can still type a category.</span>
      <Button
        label="Retry"
        icon="pi pi-refresh"
        size="small"
        severity="secondary"
        text
        @click="loadCategories"
      />
    </p>

    <RecurringList
      v-if="hasActiveAccounts || Boolean(error)"
      :rules="rules"
      :accounts="accounts"
      :is-loading="rulesLoading"
      :error="rulesError"
      @add="openAdd"
      @edit="openEdit"
      @toggle="toggleRule"
      @retry="loadRules"
    />

    <ManageRecurring
      v-model:visible="showManage"
      v-model:record="manageRecord"
      :accounts="accounts"
      :categories="categories"
      :currency="forecast.currency"
      @saved="onRuleSaved"
      @deleted="onRuleDeleted"
    />
  </div>
</template>

<style scoped>
.forecast-view {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  min-width: 0;
}

.forecast-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.forecast-heading {
  min-width: 0;
}

.forecast-title {
  margin: 0;
  font-size: clamp(1.375rem, 1.1rem + 1vw, 1.75rem);
  font-weight: 700;
  color: var(--color-typo-heading);
}

.forecast-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.forecast-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem 1.5rem;
}

.forecast-control {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}

.forecast-control-label {
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.forecast-control :deep(.p-togglebutton) {
  min-height: 44px;
}

.forecast-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-status-warning);
}

.forecast-stats {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.75rem;
}

@media (min-width: 640px) {
  .forecast-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .forecast-stats {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.forecast-stat {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1.125rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.forecast-stat-title {
  margin: 0;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.forecast-stat-value {
  margin: 0;
  font-size: clamp(1.25rem, 1rem + 0.8vw, 1.625rem);
  font-weight: 700;
  line-height: 1.15;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.forecast-stat-helper {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.tone-danger .forecast-stat-value {
  color: var(--color-status-error);
}

.tone-danger .forecast-stat-helper {
  color: var(--color-status-error);
  font-weight: 600;
}

.forecast-body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

@media (min-width: 1024px) {
  .forecast-body {
    display: grid;
    grid-template-columns: minmax(0, 1.9fr) minmax(0, 1fr);
    align-items: start;
  }
}

.forecast-state {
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
}

.forecast-state-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.forecast-state-copy {
  margin: 0 0 0.5rem;
  max-width: 32rem;
  font-size: 0.875rem;
}

.forecast-empty-link {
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

.forecast-empty-link:hover {
  color: var(--color-typo-link);
  border-color: var(--color-brand-accent);
}

.forecast-empty-link:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}
</style>
