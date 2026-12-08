<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import dayjs from 'dayjs'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { useAuthStore } from '@/stores/auth'
import { formatMinorUnits } from '@/lib/finance/money'
import {
  accountBalance,
  assetTotalByCurrency,
  liabilityTotalByCurrency,
  netWorthByCurrency,
} from '@/lib/finance/accounts'
import {
  buildFinanceOverview,
  pickOverviewCurrency,
  type FinanceOverview,
} from '@/lib/finance/overview'
import { ACCOUNT_TYPE_ICONS, ACCOUNT_TYPE_LABELS } from '@/lib/finance/accountSchema'
import { useGroupBalances } from '@/composables/useGroupBalances'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import OverviewStatCard from './OverviewStatCard.vue'
import SpendTrendChart from './SpendTrendChart.vue'
import RecentActivityList from './RecentActivityList.vue'
import QuickActions from './QuickActions.vue'
import NetWorthCard from './NetWorthCard.vue'
import AccountsStrip from './AccountsStrip.vue'
import GroupBalancesCard from './GroupBalancesCard.vue'
import ForecastSummary from './ForecastSummary.vue'

const router = useRouter()
const auth = useAuthStore()

const PRIMARY_CURRENCY = 'PHP'
const ACCOUNT_STRIP_LIMIT = 4

const transactions = ref<FinanceTransaction[]>([])
const budgets = ref<FinanceBudget[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)

// Accounts load independently of the transaction/budget summary so a failure in
// one never blanks the other section.
const accounts = ref<FinanceAccount[]>([])
const accountsLoading = ref(true)
const accountsError = ref<string | null>(null)

// Recurring rules load independently too: a forecast failure must not blank the
// dashboard stats.
const recurringRules = ref<FinanceRecurringRule[]>([])
const recurringLoading = ref(true)
const recurringError = ref<string | null>(null)

// The dashboard shows one display currency (never summed across currencies).
const displayCurrency = computed(() => pickOverviewCurrency(transactions.value, budgets.value))

const summary = computed<FinanceOverview>(() =>
  buildFinanceOverview(transactions.value, budgets.value, dayjs(), displayCurrency.value),
)

const greeting = computed(() => {
  const hour = dayjs().hour()
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
  const name = auth.user?.name || auth.user?.email || 'there'
  return `Good ${part}, ${name}`
})

const spendHelper = computed(() => {
  const delta = summary.value.deltaPct
  if (delta === null) return 'No spend last month'
  const formatted = Math.abs(delta).toFixed(1)
  if (delta > 0) return `+${formatted}% vs last month`
  if (delta < 0) return `−${formatted}% vs last month`
  return 'Same as last month'
})

const spendTone = computed<'default' | 'warning'>(() =>
  (summary.value.deltaPct ?? 0) > 25 ? 'warning' : 'default',
)

const budget = computed(() => summary.value.budget)
const budgetOver = computed(() => budget.value.left < 0)
const budgetProgress = computed(() => {
  if (!budget.value.hasBudgets || budget.value.total <= 0) return 0
  return Math.min(100, Math.max(0, (budget.value.spent / budget.value.total) * 100))
})
const budgetHelper = computed(() => {
  if (!budget.value.hasBudgets) return 'No budget set'
  if (budgetOver.value)
    return `Over by ${formatMinorUnits(Math.abs(budget.value.left), displayCurrency.value)}`
  return `of ${formatMinorUnits(budget.value.total, displayCurrency.value)} budget`
})

const incomeHelper = computed(() =>
  summary.value.monthIncome > 0 ? 'Income recorded this month' : 'No income this month',
)

const cashFlowTone = computed<'default' | 'success' | 'danger'>(() => {
  const net = summary.value.netCashFlow
  if (net > 0) return 'success'
  if (net < 0) return 'danger'
  return 'default'
})

const cashFlowHelper = computed(() => {
  const net = summary.value.netCashFlow
  if (net === 0) return 'Income matches spending'
  return net > 0 ? 'Income covers spending' : 'Spending exceeds income'
})

// --- Accounts & net worth -------------------------------------------------

const activeAccounts = computed(() => accounts.value.filter((account) => !account.archived))
const hasAccounts = computed(() => activeAccounts.value.length > 0)

const netWorthTotals = computed(() =>
  netWorthByCurrency(accounts.value, transactions.value),
)
const assetTotals = computed(() =>
  assetTotalByCurrency(accounts.value, transactions.value),
)
const liabilityTotals = computed(() =>
  liabilityTotalByCurrency(accounts.value, transactions.value),
)

const primaryNetWorthMinor = computed(() => netWorthTotals.value[PRIMARY_CURRENCY] ?? 0)
const primaryNetWorth = computed(() =>
  formatMinorUnits(primaryNetWorthMinor.value, PRIMARY_CURRENCY),
)
const primaryAssets = computed(() =>
  formatMinorUnits(assetTotals.value[PRIMARY_CURRENCY] ?? 0, PRIMARY_CURRENCY),
)
const primaryLiabilities = computed(() =>
  formatMinorUnits(liabilityTotals.value[PRIMARY_CURRENCY] ?? 0, PRIMARY_CURRENCY),
)

const otherCurrencySummaries = computed(() =>
  Object.keys(netWorthTotals.value)
    .filter((currency) => currency !== PRIMARY_CURRENCY)
    .sort((a, b) => a.localeCompare(b))
    .map((currency) => {
      const net = netWorthTotals.value[currency] ?? 0
      return {
        currency,
        netWorth: formatMinorUnits(net, currency),
        assets: formatMinorUnits(assetTotals.value[currency] ?? 0, currency),
        liabilities: formatMinorUnits(liabilityTotals.value[currency] ?? 0, currency),
        isNegative: net < 0,
      }
    }),
)

const accountStripItems = computed(() =>
  activeAccounts.value.slice(0, ACCOUNT_STRIP_LIMIT).map((account) => {
    const balance = accountBalance(account, transactions.value)
    const isCredit = account.type === 'credit'
    const currency = account.currency || PRIMARY_CURRENCY
    return {
      id: account.id,
      name: account.name,
      typeLabel: ACCOUNT_TYPE_LABELS[account.type] ?? 'Account',
      balance: isCredit
        ? balance > 0
          ? `In credit ${formatMinorUnits(balance, currency)}`
          : `Owed ${formatMinorUnits(Math.abs(balance), currency)}`
        : formatMinorUnits(balance, currency),
      isNegative: !isCredit && balance < 0,
      icon: account.icon || ACCOUNT_TYPE_ICONS[account.type] || 'mdi:wallet-outline',
      color: account.color || '',
    }
  }),
)

const hasMoreAccounts = computed(() => activeAccounts.value.length > ACCOUNT_STRIP_LIMIT)

// --- Group balances -------------------------------------------------------

const {
  isLoading: groupBalancesLoading,
  error: groupBalancesError,
  totals: groupBalanceTotals,
  reload: reloadGroupBalances,
} = useGroupBalances()

const groupBalanceCodes = computed(() => {
  const codes = Object.keys(groupBalanceTotals.value.byCurrency)
  return codes.sort((a, b) => {
    if (a === PRIMARY_CURRENCY) return -1
    if (b === PRIMARY_CURRENCY) return 1
    return a.localeCompare(b)
  })
})

function groupBalanceLine(currency: string) {
  const totals = groupBalanceTotals.value.byCurrency[currency]
  const net = totals?.net ?? 0
  const owedToYou = totals?.owedToYou ?? 0
  const youOwe = totals?.youOwe ?? 0
  return {
    currency,
    owedToYou: formatMinorUnits(owedToYou, currency),
    youOwe: formatMinorUnits(youOwe, currency),
    net: formatMinorUnits(net, currency),
    isNegative: net < 0,
    hasOwedToYou: owedToYou > 0,
    hasYouOwe: youOwe > 0,
  }
}

const primaryGroupBalance = computed(() =>
  groupBalanceTotals.value.byCurrency[PRIMARY_CURRENCY] !== undefined
    ? groupBalanceLine(PRIMARY_CURRENCY)
    : null,
)

const otherGroupBalances = computed(() =>
  groupBalanceCodes.value
    .filter((currency) => currency !== PRIMARY_CURRENCY)
    .map(groupBalanceLine),
)

const showGroupBalances = computed(
  () =>
    groupBalancesLoading.value ||
    groupBalancesError.value !== null ||
    groupBalanceCodes.value.length > 0,
)

// --- Data loading ---------------------------------------------------------

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    // One full non-deleted ledger powers both the dashboard stats (which filter
    // by month internally) and the live account balances.
    const [transactionRecords, budgetRecords] = await Promise.all([
      instrumentedGetFullList<FinanceTransaction>('kaheeta_transactions', {
        filter: pb.filter('deleted_at = ""'),
        sort: '-transaction_date,-created',
        requestKey: 'overview-transactions',
      }),
      instrumentedGetFullList<FinanceBudget>('kaheeta_budgets', {
        requestKey: 'overview-finance-budgets',
      }),
    ])
    transactions.value = transactionRecords
    budgets.value = budgetRecords
  } catch (err) {
    console.error('OverviewView: load failed', err)
    error.value = "Couldn't load your overview."
  } finally {
    isLoading.value = false
  }
}

async function loadAccounts(): Promise<void> {
  accountsLoading.value = true
  accountsError.value = null

  try {
    accounts.value = await instrumentedGetFullList<FinanceAccount>('kaheeta_accounts', {
      sort: 'sort_order,name',
      requestKey: 'overview-accounts',
    })
  } catch (err) {
    console.error('OverviewView: accounts load failed', err)
    accountsError.value = "Couldn't load your accounts."
    accounts.value = []
  } finally {
    accountsLoading.value = false
  }
}

async function loadRecurringRules(): Promise<void> {
  recurringLoading.value = true
  recurringError.value = null

  try {
    recurringRules.value = await instrumentedGetFullList<FinanceRecurringRule>(
      'kaheeta_recurring_transactions',
      { sort: 'next_date,created', requestKey: 'overview-recurring-rules' },
    )
  } catch (err) {
    console.error('OverviewView: recurring rules load failed', err)
    recurringError.value = "Couldn't load your recurring items."
    recurringRules.value = []
  } finally {
    recurringLoading.value = false
  }
}

function addExpense(): void {
  void router.push({ name: 'wallet-transactions', query: { action: 'add-expense' } })
}

function openBudgets(): void {
  void router.push({ name: 'wallet-budgets' })
}

onMounted(() => {
  void load()
  void loadAccounts()
  void loadRecurringRules()
  void reloadGroupBalances()
})
</script>

<template>
  <div class="overview">
    <header class="overview-header">
      <div class="overview-heading">
        <h1 class="overview-greeting">{{ greeting }}</h1>
        <p class="overview-subtitle">Here's where your month stands.</p>
      </div>
      <Button label="Add expense" icon="pi pi-plus" @click="addExpense" />
    </header>

    <NetWorthCard
      :is-loading="accountsLoading"
      :error="accountsError"
      :has-accounts="hasAccounts"
      :net-worth="primaryNetWorth"
      :assets="primaryAssets"
      :liabilities="primaryLiabilities"
      :is-negative="primaryNetWorthMinor < 0"
      :other-currencies="otherCurrencySummaries"
      @retry="loadAccounts"
    />

    <AccountsStrip v-if="hasAccounts" :items="accountStripItems" :has-more="hasMoreAccounts" />

    <WallecxSkeleton v-if="isLoading" variant="overview" />

    <section v-else-if="error" class="overview-error" role="alert">
      <iconify-icon
        icon="mdi:alert-circle-outline"
        width="28"
        height="28"
        aria-hidden="true"
      ></iconify-icon>
      <p class="overview-error-title">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined @click="load" />
    </section>

    <template v-else>
      <div class="overview-stats">
        <OverviewStatCard
          title="Spend this month"
          :value="formatMinorUnits(summary.monthSpend, displayCurrency)"
          :helper="spendHelper"
          :tone="spendTone"
        />

        <OverviewStatCard
          title="Budget left"
          :value="budget.hasBudgets ? formatMinorUnits(budget.left, displayCurrency) : '—'"
          :helper="budgetHelper"
          :tone="budgetOver ? 'danger' : 'default'"
        >
          <div
            v-if="budget.hasBudgets"
            class="budget-progress"
            role="progressbar"
            :aria-valuenow="Math.round(budgetProgress)"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-label="`Budget used: ${Math.round(budgetProgress)}%`"
          >
            <span
              class="budget-progress-fill"
              :class="{ 'is-over': budgetOver }"
              :style="{ width: `${budgetProgress}%` }"
            ></span>
          </div>
          <button v-else type="button" class="budget-cta" @click="openBudgets">
            Set up a budget
          </button>
        </OverviewStatCard>

        <OverviewStatCard
          title="Income this month"
          :value="formatMinorUnits(summary.monthIncome, displayCurrency)"
          :helper="incomeHelper"
        />

        <OverviewStatCard
          title="Net cash flow"
          :value="formatMinorUnits(summary.netCashFlow, displayCurrency)"
          :helper="cashFlowHelper"
          :tone="cashFlowTone"
        />
      </div>

      <div class="overview-body">
        <SpendTrendChart :points="summary.trend" :currency="displayCurrency" />
        <RecentActivityList :items="summary.recent" />
      </div>

      <ForecastSummary
        :accounts="accounts"
        :transactions="transactions"
        :rules="recurringRules"
        :currency="displayCurrency"
        :is-loading="recurringLoading"
        :error="recurringError"
        @retry="loadRecurringRules"
      />

      <QuickActions />
    </template>

    <GroupBalancesCard
      v-if="showGroupBalances"
      :is-loading="groupBalancesLoading"
      :error="groupBalancesError"
      :primary="primaryGroupBalance"
      :others="otherGroupBalances"
      @retry="reloadGroupBalances"
    />
  </div>
</template>

<style scoped>
.overview {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
}

.overview-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.overview-heading {
  min-width: 0;
}

.overview-greeting {
  margin: 0;
  font-size: clamp(1.375rem, 1.1rem + 1vw, 1.75rem);
  font-weight: 700;
  color: var(--color-typo-heading);
}

.overview-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.overview-stats {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1rem;
}

.overview-body {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1rem;
}

@media (min-width: 768px) {
  .overview-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .overview-body {
    grid-template-columns: 2fr 1fr;
  }
}

.budget-progress {
  margin-top: 0.25rem;
  height: 8px;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  overflow: hidden;
}

.budget-progress-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-brand-accent);
  transition: width 0.2s ease;
}

.budget-progress-fill.is-over {
  background: var(--color-status-error);
}

.budget-cta {
  align-self: flex-start;
  margin-top: 0.25rem;
  padding: 0;
  border: none;
  background: none;
  color: var(--color-typo-link);
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}

.budget-cta:hover {
  text-decoration: underline;
}

.overview-error {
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

.overview-error-title {
  margin: 0;
  font-weight: 600;
  color: var(--color-typo-heading);
}
</style>
