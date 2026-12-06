<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import dayjs from 'dayjs'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { useAuthStore } from '@/stores/auth'
import { formatCurrency } from '@/lib/wallecx/currency'
import { buildOverview, type OverviewSummary } from '@/lib/wallet/overview'
import type { Expenses } from '@/types/wallecx/expenses/types'
import type { ExpenseBudget } from '@/types/wallecx/expense-budgets/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import OverviewStatCard from './OverviewStatCard.vue'
import SpendTrendChart from './SpendTrendChart.vue'
import RecentActivityList from './RecentActivityList.vue'
import QuickActions from './QuickActions.vue'

const router = useRouter()
const auth = useAuthStore()

const expenses = ref<Expenses[]>([])
const budgets = ref<ExpenseBudget[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)

const summary = computed<OverviewSummary>(() => buildOverview(expenses.value, budgets.value))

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
  if (budgetOver.value) return `Over by ${formatCurrency(Math.abs(budget.value.left))}`
  return `of ${formatCurrency(budget.value.total)} budget`
})

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    const from = dayjs().subtract(5, 'month').startOf('month').format('YYYY-MM-DD')
    const [expenseRecords, budgetRecords] = await Promise.all([
      instrumentedGetFullList<Expenses>('wallecx_expenses', {
        filter: pb.filter('expense_date >= {:from}', { from }),
        sort: '-expense_date,-created',
        requestKey: 'overview-expenses',
      }),
      instrumentedGetFullList<ExpenseBudget>('wallecx_expense_budgets', {
        requestKey: 'overview-budgets',
      }),
    ])
    expenses.value = expenseRecords
    budgets.value = budgetRecords
  } catch (err) {
    console.error('OverviewView: load failed', err)
    error.value = "Couldn't load your overview."
  } finally {
    isLoading.value = false
  }
}

function addExpense(): void {
  void router.push({ name: 'wallet-expenses', query: { action: 'add-expense' } })
}

function openReports(): void {
  void router.push({ name: 'wallet-expenses', query: { action: 'open-reports' } })
}

onMounted(load)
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
          :value="formatCurrency(summary.monthSpend)"
          :helper="spendHelper"
          :tone="spendTone"
        />

        <OverviewStatCard
          title="Budget left"
          :value="budget.hasBudgets ? formatCurrency(budget.left) : '—'"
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
          <button v-else type="button" class="budget-cta" @click="openReports">
            Set up a budget in Reports
          </button>
        </OverviewStatCard>
      </div>

      <div class="overview-body">
        <SpendTrendChart :points="summary.trend" />
        <RecentActivityList :items="summary.recent" />
      </div>

      <QuickActions />
    </template>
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
