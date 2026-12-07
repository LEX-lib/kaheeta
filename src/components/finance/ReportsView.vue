<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { useMediaQuery } from '@vueuse/core'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { useToast } from '@/composables/useToast'
import { useChartTheme } from '@/composables/useChartTheme'
import { formatMinorUnits } from '@/lib/finance/money'
import {
  buildReport,
  getPreviousRange,
  type BudgetProgressEntry,
} from '@/lib/finance/reports'
import { formatPeriodLabel, getPeriodRange, type Period } from '@/lib/wallecx/period'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { BudgetPeriod, FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import ManageBudget from './ManageBudget.vue'

const toast = useToast()

// --- Period ---------------------------------------------------------------

const period = ref<Period>('this-month')
const customFrom = ref<Date | null>(null)
const customTo = ref<Date | null>(null)

const periodRange = computed(() =>
  getPeriodRange(period.value, customFrom.value, customTo.value),
)

const periodLabel = computed(() =>
  formatPeriodLabel(period.value, customFrom.value, customTo.value),
)

const dateRangeError = computed<string | null>(() => {
  if (period.value !== 'custom') return null
  if (!customFrom.value || !customTo.value) return 'Choose a start and end date.'
  if (dayjs(customFrom.value).isAfter(dayjs(customTo.value), 'day')) {
    return 'From date must be on or before To date.'
  }
  return null
})

// Defaults the first time the user picks Custom without a stored range.
watch(period, (next) => {
  if (next !== 'custom') return
  if (!customFrom.value) customFrom.value = dayjs().startOf('month').toDate()
  if (!customTo.value) customTo.value = new Date()
})

// --- Data -----------------------------------------------------------------

const transactions = ref<FinanceTransaction[]>([])
const budgets = ref<FinanceBudget[]>([])
const accounts = ref<FinanceAccount[]>([])
const categories = ref<FinanceCategory[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)
let categoriesLoaded = false

/**
 * The fetch window has to cover more than the selected range:
 * - the previous equal-length range (for the comparison line), and
 * - the current calendar year (budget progress is measured against the current
 *   month/year even when the report shows an older period).
 */
const fetchWindow = computed<{ from: string; to: string }>(() => {
  const range = periodRange.value
  const previous = getPreviousRange(range)
  const today = dayjs()

  let start = range.from.startOf('day')
  if (previous.from.isBefore(start)) start = previous.from
  if (today.startOf('year').isBefore(start)) start = today.startOf('year')

  let end = range.to.endOf('day')
  if (today.endOf('year').isAfter(end)) end = today.endOf('year')

  return { from: start.format('YYYY-MM-DD'), to: end.format('YYYY-MM-DD') }
})

let loadSeq = 0

async function load(): Promise<void> {
  if (dateRangeError.value) return

  const seq = ++loadSeq
  isLoading.value = true
  error.value = null
  const { from, to } = fetchWindow.value
  // A bare date excludes rows stored with a time component on the final day.
  const toBound = `${to} 23:59:59`

  const [transactionResult, budgetResult, accountResult] = await Promise.allSettled([
    instrumentedGetFullList<FinanceTransaction>('kaheeta_transactions', {
      filter: pb.filter(
        'deleted_at = "" && transaction_date >= {:from} && transaction_date <= {:to}',
        { from, to: toBound },
      ),
      sort: '-transaction_date,-created',
      requestKey: 'reports-transactions',
    }),
    instrumentedGetFullList<FinanceBudget>('kaheeta_budgets', {
      requestKey: 'reports-budgets',
    }),
    instrumentedGetFullList<FinanceAccount>('kaheeta_accounts', {
      requestKey: 'reports-accounts',
    }),
  ])

  // A newer period change owns the state; drop this (auto-cancelled) response.
  if (seq !== loadSeq) return

  if (transactionResult.status === 'fulfilled') {
    transactions.value = transactionResult.value
  } else {
    console.error('ReportsView: transactions load failed', transactionResult.reason)
    transactions.value = []
    error.value = "Couldn't load your reports."
  }

  if (budgetResult.status === 'fulfilled') {
    budgets.value = budgetResult.value
  } else {
    console.warn('ReportsView: budgets load failed', budgetResult.reason)
  }

  if (accountResult.status === 'fulfilled') {
    accounts.value = accountResult.value
  } else {
    console.warn('ReportsView: accounts load failed', accountResult.reason)
  }

  isLoading.value = false
  void loadCategories()
}

async function loadBudgets(): Promise<void> {
  try {
    budgets.value = await instrumentedGetFullList<FinanceBudget>('kaheeta_budgets', {
      requestKey: 'reports-budgets',
    })
  } catch (e: unknown) {
    console.error('ReportsView: budgets reload failed', e)
    toast.error('Budgets saved, but the list could not refresh. Reload to see changes.')
  }
}

async function loadCategories(): Promise<void> {
  if (categoriesLoaded) return
  try {
    categories.value = await instrumentedGetFullList<FinanceCategory>('kaheeta_categories', {
      filter: pb.filter('kind = "expense" && archived = false'),
      sort: 'name',
      requestKey: 'reports-categories',
    })
    categoriesLoaded = true
  } catch (e: unknown) {
    // Category suggestions are non-critical: the budget editor still accepts
    // free-text categories.
    console.warn('ReportsView: category load failed', e)
  }
}

watch(
  [period, customFrom, customTo],
  () => {
    if (!dateRangeError.value) void load()
  },
  { immediate: true },
)

// --- Currency & report ----------------------------------------------------

/**
 * Reports never sum across currencies (finance invariant). Pick the currency
 * carrying most of the period's activity; fall back to the budgets' single
 * currency, then PHP.
 */
const primaryCurrency = computed<string>(() => {
  const fromKey = periodRange.value.from.format('YYYY-MM-DD')
  const toKey = periodRange.value.to.format('YYYY-MM-DD')
  const weights = new Map<string, number>()

  for (const tx of transactions.value) {
    if (tx.deleted_at || tx.type === 'transfer') continue
    const key = (tx.transaction_date ?? '').slice(0, 10)
    if (key < fromKey || key > toKey) continue
    const code = (tx.currency || 'PHP').toUpperCase()
    weights.set(code, (weights.get(code) ?? 0) + Math.abs(Number(tx.amount) || 0))
  }

  if (weights.size > 0) {
    const [code] = [...weights.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0] ?? []
    if (code) return code
  }

  const budgetCurrencies = new Set(
    budgets.value.map((budget) => (budget.currency || 'PHP').toUpperCase()),
  )
  if (budgetCurrencies.size === 1) {
    const [code] = [...budgetCurrencies]
    if (code) return code
  }

  return 'PHP'
})

const currencyTransactions = computed(() =>
  transactions.value.filter(
    (tx) => (tx.currency || 'PHP').toUpperCase() === primaryCurrency.value,
  ),
)

const currencyBudgets = computed(() =>
  budgets.value.filter(
    (budget) => (budget.currency || 'PHP').toUpperCase() === primaryCurrency.value,
  ),
)

const otherCurrencies = computed<string[]>(() => {
  const fromKey = periodRange.value.from.format('YYYY-MM-DD')
  const toKey = periodRange.value.to.format('YYYY-MM-DD')
  const codes = new Set<string>()

  for (const tx of transactions.value) {
    if (tx.deleted_at || tx.type === 'transfer') continue
    const key = (tx.transaction_date ?? '').slice(0, 10)
    if (key < fromKey || key > toKey) continue
    const code = (tx.currency || 'PHP').toUpperCase()
    if (code !== primaryCurrency.value) codes.add(code)
  }
  for (const budget of budgets.value) {
    const code = (budget.currency || 'PHP').toUpperCase()
    if (code !== primaryCurrency.value) codes.add(code)
  }
  return [...codes].sort((a, b) => a.localeCompare(b))
})

const report = computed(() =>
  buildReport(currencyTransactions.value, currencyBudgets.value, periodRange.value, dayjs()),
)

const totals = computed(() => report.value.totals)
const previous = computed(() => report.value.previous)
const hasActivity = computed(() => totals.value.expense > 0 || totals.value.income > 0)

const activeAccountCount = computed(
  () => accounts.value.filter((account) => !account.archived).length,
)

const deltaText = computed(() => {
  const pct = previous.value.deltaPct
  if (pct === null) return '— No prior spend'
  if (Math.abs(pct) < 0.05) return '— No change vs previous period'
  const rounded = Math.abs(pct).toFixed(1)
  return pct > 0 ? `↑ +${rounded}% vs previous period` : `↓ −${rounded}% vs previous period`
})

const deltaColor = computed(() => {
  const pct = previous.value.deltaPct
  if (pct === null || Math.abs(pct) < 0.05) return 'var(--color-typo-muted)'
  return pct > 0 ? 'var(--color-status-error)' : 'var(--color-status-success)'
})

// --- Chart ----------------------------------------------------------------

const {
  paletteColors,
  axisColor,
  headingColor,
  surfaceColor,
  dividerColor,
} = useChartTheme()

const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

function colorFor(index: number): string {
  const palette = paletteColors.value
  if (palette.length === 0) return '#002244'
  return palette[index % palette.length] ?? '#002244'
}

function formatMoney(minor: number): string {
  return formatMinorUnits(minor, primaryCurrency.value)
}

const categoryChartData = computed(() => {
  const items = report.value.byCategory
  return {
    labels: items.map((item) => item.category),
    datasets: [
      {
        label: 'Spend',
        data: items.map((item) => item.amount),
        backgroundColor: items.map((_, index) => colorFor(index)),
        borderWidth: 0,
        hoverOffset: 4,
      },
    ],
  }
})

const categoryChartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: reducedMotion.value ? 0 : 200 },
  cutout: '60%',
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
        label: (ctx: { label?: string; parsed: number }) =>
          `${ctx.label ?? 'Spend'}: ${formatMoney(ctx.parsed)}`,
      },
    },
  },
}))

function formatShare(share: number): string {
  const pct = Math.max(0, share) * 100
  const digits = pct > 0 && pct < 10 ? 1 : 0
  return `${pct.toFixed(digits)}%`
}

// --- Budgets --------------------------------------------------------------

const showManageBudget = ref(false)
const manageRecord = ref<FinanceBudget | null>(null)

function budgetPercent(entry: BudgetProgressEntry): number {
  if (entry.budget <= 0) return entry.spent > 0 ? 100 : 0
  return Math.min(100, (entry.spent / entry.budget) * 100)
}

function budgetStatusLabel(entry: BudgetProgressEntry): string {
  if (entry.over) return `Over by ${formatMoney(entry.spent - entry.budget)}`
  if (entry.spent === entry.budget) return 'On budget'
  return `${formatMoney(entry.left)} left`
}

function budgetPeriodLabel(value: BudgetPeriod): string {
  return value === 'yearly' ? 'Yearly' : 'Monthly'
}

function openAddBudget(): void {
  manageRecord.value = null
  showManageBudget.value = true
}

function openEditBudget(entry: BudgetProgressEntry): void {
  const found = currencyBudgets.value.find(
    (budget) => budget.category === entry.category && budget.period === entry.period,
  )
  if (!found) {
    toast.error('Budget not found. Refresh and try again.')
    return
  }
  manageRecord.value = found
  showManageBudget.value = true
}

function onBudgetSaved(): void {
  void loadBudgets()
}

function onBudgetDeleted(): void {
  void loadBudgets()
}
</script>

<template>
  <div class="reports">
    <section class="reports-controls" aria-label="Report period">
      <Tabs v-model:value="period" scrollable class="reports-period-tabs">
        <TabList>
          <Tab value="this-month">This month</Tab>
          <Tab value="this-quarter">This quarter</Tab>
          <Tab value="this-year">This year</Tab>
          <Tab value="custom">Custom</Tab>
        </TabList>
      </Tabs>

      <div v-if="period === 'custom'" class="reports-custom-range">
        <div class="reports-date-field">
          <label for="reports-custom-from" class="reports-date-label">From</label>
          <DatePicker
            input-id="reports-custom-from"
            v-model="customFrom"
            placeholder="From date"
            dateFormat="dd M yy"
            :max-date="customTo ?? undefined"
            class="w-full min-h-[44px]"
          />
        </div>
        <div class="reports-date-field">
          <label for="reports-custom-to" class="reports-date-label">To</label>
          <DatePicker
            input-id="reports-custom-to"
            v-model="customTo"
            placeholder="To date"
            dateFormat="dd M yy"
            :min-date="customFrom ?? undefined"
            class="w-full min-h-[44px]"
          />
        </div>
      </div>

      <p class="reports-scope">
        <span>{{ periodLabel }}</span>
        <span v-if="activeAccountCount > 0">
          · {{ activeAccountCount }} {{ activeAccountCount === 1 ? 'account' : 'accounts' }}
        </span>
        <span v-if="otherCurrencies.length > 0">
          · {{ primaryCurrency }} only ({{ otherCurrencies.join(', ') }} excluded)
        </span>
      </p>
    </section>

    <WallecxSkeleton v-if="isLoading && !dateRangeError" variant="reports-chart" />

    <section v-else-if="error" class="reports-state-card" role="alert">
      <iconify-icon icon="mdi:alert-circle-outline" width="28" height="28" aria-hidden="true" />
      <p class="reports-state-title">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined @click="load" />
    </section>

    <p v-else-if="dateRangeError" class="reports-range-error" role="alert">
      {{ dateRangeError }}
    </p>

    <template v-else>
      <template v-if="hasActivity">
        <div class="reports-summary">
          <div class="summary-card">
            <span class="summary-label">Spend</span>
            <span class="summary-value">{{ formatMoney(totals.expense) }}</span>
          </div>
          <div class="summary-card">
            <span class="summary-label">Income</span>
            <span class="summary-value summary-value--income">{{ formatMoney(totals.income) }}</span>
          </div>
          <div class="summary-card">
            <span class="summary-label">Net</span>
            <span
              class="summary-value"
              :style="{ color: totals.net < 0 ? 'var(--color-status-error)' : 'var(--color-typo-heading)' }"
            >
              {{ formatMoney(totals.net) }}
            </span>
          </div>
        </div>

        <div class="reports-comparison" role="status">
          <span class="reports-comparison-delta" :style="{ color: deltaColor }">
            {{ deltaText }}
          </span>
          <span class="reports-comparison-prev">
            Previous period: {{ formatMoney(previous.expense) }} spent
          </span>
        </div>

        <section v-if="report.byCategory.length > 0" class="reports-card">
          <header class="reports-card-head">
            <div class="reports-card-heading">
              <h2 class="reports-card-title">Spending by category</h2>
              <p class="reports-card-subtitle">{{ periodLabel }}</p>
            </div>
          </header>

          <div
            class="category-chart"
            role="img"
            :aria-label="`Spending by category for ${periodLabel}`"
          >
            <Chart
              type="doughnut"
              :data="categoryChartData"
              :options="categoryChartOptions"
              class="w-full h-full"
            />
          </div>

          <ul class="category-list">
            <li
              v-for="(item, index) in report.byCategory"
              :key="item.category"
              class="category-row"
            >
              <span
                class="category-swatch"
                :style="{ backgroundColor: colorFor(index) }"
                aria-hidden="true"
              ></span>
              <span class="category-name">{{ item.category }}</span>
              <span class="category-share">{{ formatShare(item.share) }}</span>
              <span class="category-amount">{{ formatMoney(item.amount) }}</span>
            </li>
          </ul>
        </section>
      </template>

      <section v-else class="reports-state-card">
        <iconify-icon
          icon="mdi:chart-bar-stacked"
          width="40"
          height="40"
          aria-hidden="true"
          style="color: var(--color-brand-primary)"
        ></iconify-icon>
        <p class="reports-state-title">No activity in this period.</p>
        <p class="reports-state-copy">Try a different period or add a transaction to get started.</p>
      </section>

      <section class="reports-card">
        <header class="reports-card-head">
          <div class="reports-card-heading">
            <h2 class="reports-card-title">Budgets</h2>
            <p class="reports-card-subtitle">
              Monthly budgets track the current month; yearly budgets track the current year.
            </p>
          </div>
          <Button
            label="Add budget"
            icon="pi pi-plus"
            size="small"
            class="min-h-[44px]"
            @click="openAddBudget"
          />
        </header>

        <div v-if="report.budgetProgress.length === 0" class="budget-empty">
          <p class="budget-empty-title">No budgets yet.</p>
          <p class="budget-empty-copy">Add one to track a category against its limit.</p>
        </div>

        <ul v-else class="budget-list">
          <li
            v-for="entry in report.budgetProgress"
            :key="`${entry.period}:${entry.category}`"
            class="budget-row"
          >
            <div class="budget-head">
              <div class="budget-heading">
                <span class="budget-category">{{ entry.category }}</span>
                <span class="budget-badge">{{ budgetPeriodLabel(entry.period) }}</span>
              </div>
              <Button
                icon="pi pi-pencil"
                text
                rounded
                class="budget-edit"
                :aria-label="`Edit ${entry.category} budget`"
                @click="openEditBudget(entry)"
              />
            </div>

            <div
              class="budget-bar"
              role="progressbar"
              :aria-valuenow="Math.round(budgetPercent(entry))"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-label="`${entry.category} budget used`"
            >
              <span
                class="budget-bar-fill"
                :class="{ 'is-over': entry.over }"
                :style="{ width: `${budgetPercent(entry)}%` }"
              ></span>
            </div>

            <div class="budget-meta">
              <span>{{ formatMoney(entry.spent) }} of {{ formatMoney(entry.budget) }}</span>
              <span
                :style="{ color: entry.over ? 'var(--color-status-error)' : 'var(--color-status-success)' }"
              >
                {{ budgetStatusLabel(entry) }}
              </span>
            </div>
          </li>
        </ul>
      </section>
    </template>

    <ManageBudget
      v-model:visible="showManageBudget"
      v-model:record="manageRecord"
      :categories="categories"
      :currency="primaryCurrency"
      @saved="onBudgetSaved"
      @deleted="onBudgetDeleted"
    />
  </div>
</template>

<style scoped>
.reports {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  min-width: 0;
}

.reports-controls {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

/* 44px touch targets on the period tabs (mobile contract). */
.reports-period-tabs :deep(.p-tab) {
  min-height: 44px;
  padding: 0.5rem 0.75rem;
}

.reports-custom-range {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}

.reports-date-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  flex: 1;
  min-width: 0;
}

.reports-date-label {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.reports-scope {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.reports-range-error {
  margin: 0;
  padding: 0.75rem 1rem;
  border: 1px solid color-mix(in srgb, var(--color-status-error) 40%, transparent);
  border-radius: 0.75rem;
  background: color-mix(in srgb, var(--color-status-error) 10%, transparent);
  color: var(--color-status-error);
  font-size: 0.875rem;
}

.reports-summary {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.75rem;
  min-width: 0;
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.summary-label {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.summary-value {
  font-size: clamp(1.125rem, 0.95rem + 0.9vw, 1.5rem);
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.summary-value--income {
  color: var(--color-status-success);
}

.reports-comparison {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.reports-comparison-delta {
  font-size: 0.875rem;
  font-weight: 600;
}

.reports-comparison-prev {
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.reports-card {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.reports-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
  min-width: 0;
}

.reports-card-heading {
  min-width: 0;
  flex: 1 1 12rem;
}

.reports-card-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.reports-card-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.category-chart {
  position: relative;
  width: 100%;
  height: 220px;
  min-width: 0;
}

.category-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}

.category-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.category-swatch {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.category-name {
  font-size: 0.875rem;
  color: var(--color-typo-body);
  overflow-wrap: anywhere;
  min-width: 0;
}

.category-share {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
  white-space: nowrap;
  text-align: right;
}

.category-amount {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  white-space: nowrap;
  text-align: right;
}

.budget-empty {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1rem;
  border: 1px dashed var(--color-surface-divider);
  border-radius: 0.75rem;
  text-align: center;
}

.budget-empty-title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.budget-empty-copy {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.budget-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.budget-row {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}

.budget-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  min-width: 0;
}

.budget-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  min-width: 0;
}

.budget-category {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
  min-width: 0;
}

.budget-badge {
  padding: 0.0625rem 0.4375rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.6875rem;
  font-weight: 600;
  color: var(--color-typo-muted);
}

.budget-edit {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
}

.budget-bar {
  height: 8px;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  overflow: hidden;
}

.budget-bar-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-brand-accent);
  transition: width 0.2s ease;
}

.budget-bar-fill.is-over {
  background: var(--color-status-error);
}

.budget-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  min-width: 0;
}

.reports-state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 2rem 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  text-align: center;
  color: var(--color-typo-muted);
}

.reports-state-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.reports-state-copy {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

@media (min-width: 640px) {
  .reports-summary {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .reports-card {
    padding: 1.25rem;
  }
}

@media (min-width: 768px) {
  .reports-custom-range {
    flex-direction: row;
    align-items: flex-end;
  }

  .reports-date-field {
    flex: 0 0 10rem;
  }

  .category-chart {
    height: 260px;
  }
}
</style>
