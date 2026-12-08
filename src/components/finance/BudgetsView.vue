<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { useConfirm } from 'primevue/useconfirm'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { useToast } from '@/composables/useToast'
import { useWalletAction } from '@/composables/useWalletAction'
import { budgetProgress, type BudgetProgress } from '@/lib/finance/budgets'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import BudgetCard from './BudgetCard.vue'
import ManageBudget from './ManageBudget.vue'

/**
 * `/wallet/budgets` — the source of truth for category budgets.
 *
 * Progress is measured against the **current** calendar month/year (never the
 * selected report range), and the ledger is read once so every card shares the
 * same snapshot. The Reports tab keeps its read-only copy of the same math.
 */
const PRIMARY_CURRENCY = 'PHP'

const toast = useToast()
const confirm = useConfirm()
const { pendingAction, clearPendingAction } = useWalletAction()

const budgets = ref<FinanceBudget[]>([])
const categories = ref<FinanceCategory[]>([])
const transactions = ref<FinanceTransaction[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)
const ledgerError = ref<string | null>(null)

const showManage = ref(false)
const manageRecord = ref<FinanceBudget | null>(null)

const now = dayjs()

const progressByBudget = computed(() => {
  const map = new Map<string, BudgetProgress>()
  for (const budget of budgets.value) {
    map.set(budget.id, budgetProgress(budget, transactions.value, now))
  }
  return map
})

const monthly = computed(() => budgets.value.filter((budget) => budget.period === 'monthly'))
const yearly = computed(() => budgets.value.filter((budget) => budget.period === 'yearly'))

function progressFor(budget: FinanceBudget): BudgetProgress {
  return (
    progressByBudget.value.get(budget.id) ?? {
      spent: 0,
      remaining: budget.amount,
      pct: 0,
      over: false,
    }
  )
}

// The header summary is PHP-only: summing a USD envelope into a peso total
// would break the "never sum across currencies" invariant. Other currencies are
// still shown per card below.
const monthlyInPrimary = computed(() =>
  monthly.value.filter((budget) => currencyOf(budget) === PRIMARY_CURRENCY),
)
const totalMonthlyBudget = computed(() =>
  monthlyInPrimary.value.reduce((sum, budget) => sum + budget.amount, 0),
)
const totalMonthlySpent = computed(() =>
  monthlyInPrimary.value.reduce((sum, budget) => sum + progressFor(budget).spent, 0),
)

async function loadBudgets(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    const [budgetRecords, categoryRecords] = await Promise.all([
      instrumentedGetFullList<FinanceBudget>('kaheeta_budgets', {
        sort: 'period,category',
        requestKey: 'budgets-list',
      }),
      instrumentedGetFullList<FinanceCategory>('kaheeta_categories', {
        filter: pb.filter('kind = {:kind} && archived = false', { kind: 'expense' }),
        sort: 'name',
        requestKey: 'budgets-categories',
      }),
    ])
    budgets.value = budgetRecords
    categories.value = categoryRecords
  } catch (err) {
    console.error('BudgetsView: load failed', err)
    error.value = "Couldn't load your budgets."
  } finally {
    isLoading.value = false
  }
}

async function loadTransactions(): Promise<void> {
  ledgerError.value = null
  try {
    transactions.value = await instrumentedGetFullList<FinanceTransaction>(
      'kaheeta_transactions',
      {
        filter: pb.filter('deleted_at = ""'),
        sort: '-transaction_date,-created',
        requestKey: 'budgets-transactions',
      },
    )
  } catch (err) {
    console.error('BudgetsView: ledger load failed', err)
    ledgerError.value = "Spend totals are unavailable right now."
    transactions.value = []
  }
}

function openAdd(): void {
  manageRecord.value = null
  showManage.value = true
}

function openEdit(budget: FinanceBudget): void {
  manageRecord.value = budget
  showManage.value = true
}

function onSaved(saved: FinanceBudget): void {
  const index = budgets.value.findIndex((budget) => budget.id === saved.id)
  if (index === -1) {
    budgets.value = [...budgets.value, saved]
    return
  }
  budgets.value = budgets.value.map((budget) => (budget.id === saved.id ? saved : budget))
}

function onDeleted(deleted: FinanceBudget): void {
  budgets.value = budgets.value.filter((budget) => budget.id !== deleted.id)
}

/** Trash icon on a card deletes directly (with confirmation), not via the editor. */
function onDeleteRequest(budget: FinanceBudget): void {
  confirm.require({
    header: 'Delete budget?',
    message: `The ${budget.period} budget for "${budget.category}" will be removed.`,
    icon: 'pi pi-trash',
    acceptProps: { label: 'Delete', severity: 'danger' },
    rejectProps: { label: 'Cancel', severity: 'secondary' },
    accept: async () => {
      try {
        await pb.collection('kaheeta_budgets').delete(budget.id, {
          requestKey: 'budgets-delete',
        })
        toast.success('Budget deleted.')
        onDeleted(budget)
      } catch (err) {
        console.error('BudgetsView: delete failed', err)
        toast.error('Failed to delete the budget. Please try again.')
      }
    },
  })
}

watch(
  pendingAction,
  (action) => {
    if (action !== 'add-budget') return
    clearPendingAction()
    openAdd()
  },
  { immediate: true },
)

onMounted(() => {
  void loadBudgets()
  void loadTransactions()
})

function currencyOf(budget: FinanceBudget): string {
  return budget.currency || PRIMARY_CURRENCY
}

function summaryLine(): string | null {
  if (monthlyInPrimary.value.length === 0) return null
  return `${formatMinorUnits(totalMonthlySpent.value, PRIMARY_CURRENCY)} of ${formatMinorUnits(totalMonthlyBudget.value, PRIMARY_CURRENCY)} monthly budget used`
}

const summary = computed(summaryLine)
</script>

<template>
  <div class="budgets-view">
    <header class="budgets-header">
      <div>
        <h1 class="budgets-title">Budgets</h1>
        <p class="budgets-subtitle">
          Set an envelope per category and track this month's spending.
        </p>
      </div>
      <Button label="Add budget" icon="pi pi-plus" @click="openAdd" />
    </header>

    <p v-if="summary" class="budgets-summary">{{ summary }}</p>

    <p v-if="ledgerError" class="budgets-notice" role="status">{{ ledgerError }}</p>

    <WallecxSkeleton v-if="isLoading" variant="overview" />

    <section v-else-if="error" class="budgets-error" role="alert">
      <iconify-icon icon="mdi:alert-circle-outline" width="28" height="28" aria-hidden="true"></iconify-icon>
      <p class="budgets-error-title">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined @click="loadBudgets" />
    </section>

    <section v-else-if="budgets.length === 0" class="budgets-empty">
      <iconify-icon icon="mdi:piggy-bank-outline" width="40" height="40" aria-hidden="true"></iconify-icon>
      <h2 class="budgets-empty-title">Set your first budget</h2>
      <p class="budgets-empty-copy">
        Pick a category and an amount. Spending on that category counts against it for the
        current month or year.
      </p>
      <Button label="Add budget" icon="pi pi-plus" @click="openAdd" />
    </section>

    <template v-else>
      <section v-if="monthly.length > 0" class="budgets-group" aria-labelledby="budgets-monthly">
        <h2 id="budgets-monthly" class="budgets-group-title">Monthly</h2>
        <div class="budgets-grid">
          <BudgetCard
            v-for="budget in monthly"
            :key="budget.id"
            :budget="budget"
            :progress="progressFor(budget)"
            @edit="openEdit(budget)"
            @delete="onDeleteRequest(budget)"
          />
        </div>
      </section>

      <section v-if="yearly.length > 0" class="budgets-group" aria-labelledby="budgets-yearly">
        <h2 id="budgets-yearly" class="budgets-group-title">Yearly</h2>
        <div class="budgets-grid">
          <BudgetCard
            v-for="budget in yearly"
            :key="budget.id"
            :budget="budget"
            :progress="progressFor(budget)"
            @edit="openEdit(budget)"
            @delete="onDeleteRequest(budget)"
          />
        </div>
      </section>

      <p v-if="monthly.some((budget) => currencyOf(budget) !== PRIMARY_CURRENCY)" class="budgets-notice">
        Amounts are shown per budget currency and never converted.
      </p>
    </template>

    <ManageBudget
      v-model:visible="showManage"
      v-model:record="manageRecord"
      :categories="categories"
      :currency="PRIMARY_CURRENCY"
      @saved="onSaved"
      @deleted="onDeleted"
    />
  </div>
</template>

<style scoped>
.budgets-view {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
}

.budgets-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.budgets-title {
  margin: 0;
  font-size: clamp(1.375rem, 1.1rem + 1vw, 1.75rem);
  font-weight: 700;
  color: var(--color-typo-heading);
}

.budgets-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.budgets-summary {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-body);
}

.budgets-notice {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-status-warning);
}

.budgets-group {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.budgets-group-title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.budgets-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1rem;
}

@media (min-width: 640px) {
  .budgets-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .budgets-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.budgets-empty,
.budgets-error {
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

.budgets-empty-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.budgets-empty-copy {
  margin: 0;
  max-width: 32rem;
  font-size: 0.875rem;
}

.budgets-error-title {
  margin: 0;
  font-weight: 600;
  color: var(--color-typo-heading);
}
</style>
