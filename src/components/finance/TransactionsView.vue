<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useConfirm } from 'primevue/useconfirm'
// Explicit import: Paginator is the first paginator in the app, so it may not
// be present in the generated components.d.ts until the next dev/build pass.
import Paginator from 'primevue/paginator'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList, instrumentedGetList } from '@/lib/pocketbase/perfInstrument'
import { useToast } from '@/composables/useToast'
import { useWalletAction } from '@/composables/useWalletAction'
import { formatMinorUnits } from '@/lib/finance/money'
import {
  EMPTY_TRANSACTION_FILTERS,
  summarizeTransactions,
  type TransactionFilters,
} from '@/lib/finance/transactionFilters'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import LegacyImportCard from './LegacyImportCard.vue'
import TransactionList from './TransactionList.vue'
import TransactionsToolbar from './TransactionsToolbar.vue'
import ManageTransaction from './ManageTransaction.vue'
import ReportsView from './ReportsView.vue'

const PER_PAGE = 50
const PRIMARY_CURRENCY = 'PHP'

type SubTab = 'list' | 'reports'

interface PageSummaryGroup {
  currency: string
  income: number
  expense: number
  net: number
}

const toast = useToast()
const confirm = useConfirm()
const { pendingAction, clearPendingAction } = useWalletAction()

// --- Data -------------------------------------------------------------------

const accounts = ref<FinanceAccount[]>([])
const categories = ref<FinanceCategory[]>([])
const items = ref<FinanceTransaction[]>([])
const totalItems = ref(0)
const page = ref(1)
const isLoading = ref(true)
const error = ref<string | null>(null)

const filters = ref<TransactionFilters>({ ...EMPTY_TRANSACTION_FILTERS })

const activeSubTab = ref<SubTab>('list')

const showManage = ref(false)
const manageRecord = ref<FinanceTransaction | null>(null)

const first = computed(() => (page.value - 1) * PER_PAGE)

const hasActiveFilters = computed(() => {
  const current = filters.value
  return (
    current.type !== 'all' ||
    Boolean(current.accountId) ||
    Boolean(current.category) ||
    Boolean(current.from) ||
    Boolean(current.to) ||
    current.search.trim() !== ''
  )
})

/**
 * Build the server filter with bound params — user input never reaches the
 * filter string directly (`pb.filter` escapes every `{:param}`).
 */
function buildFilter(): string {
  const clauses: string[] = ['deleted_at = ""']
  const params: Record<string, string> = {}
  const current = filters.value

  if (current.type !== 'all') {
    clauses.push('type = {:type}')
    params.type = current.type
  }
  if (current.accountId) {
    clauses.push('(account = {:account} || transfer_account = {:account})')
    params.account = current.accountId
  }
  if (current.category) {
    clauses.push('category = {:category}')
    params.category = current.category
  }
  if (current.from) {
    clauses.push('transaction_date >= {:from}')
    params.from = current.from
  }
  if (current.to) {
    // PocketBase stores dates as `YYYY-MM-DD HH:mm:ss.sssZ`, so a bare
    // `YYYY-MM-DD` upper bound would exclude records dated that same day.
    clauses.push('transaction_date <= {:to}')
    params.to = `${current.to} 23:59:59`
  }
  const search = current.search.trim()
  if (search) {
    clauses.push('(description ~ {:q} || notes ~ {:q})')
    params.q = search
  }

  return pb.filter(clauses.join(' && '), params)
}

// Out-of-order responses are dropped: only the latest request may write state.
let loadSeq = 0

async function loadTransactions(): Promise<void> {
  const seq = ++loadSeq
  isLoading.value = true
  error.value = null

  try {
    const result = await instrumentedGetList<FinanceTransaction>(
      'kaheeta_transactions',
      page.value,
      PER_PAGE,
      {
        filter: buildFilter(),
        sort: '-transaction_date,-created',
        requestKey: 'transactions-list',
      },
    )
    if (seq !== loadSeq) return
    items.value = result.items
    totalItems.value = result.totalItems
    page.value = result.page
  } catch (e: unknown) {
    if (seq !== loadSeq) return
    console.error('TransactionsView: loadTransactions failed', e)
    error.value = "Couldn't load your transactions."
    items.value = []
  } finally {
    if (seq === loadSeq) isLoading.value = false
  }
}

async function loadLookups(): Promise<void> {
  const [accountResult, categoryResult] = await Promise.allSettled([
    instrumentedGetFullList<FinanceAccount>('kaheeta_accounts', {
      sort: 'sort_order,name',
      requestKey: 'transactions-accounts',
    }),
    instrumentedGetFullList<FinanceCategory>('kaheeta_categories', {
      filter: pb.filter('archived = false'),
      requestKey: 'transactions-categories',
    }),
  ])

  let failed = false
  if (accountResult.status === 'fulfilled') {
    accounts.value = accountResult.value
  } else {
    failed = true
    console.error('TransactionsView: loadAccounts failed', accountResult.reason)
  }
  if (categoryResult.status === 'fulfilled') {
    categories.value = categoryResult.value
  } else {
    failed = true
    console.error('TransactionsView: loadCategories failed', categoryResult.reason)
  }

  if (failed) {
    toast.error('Some account and category details could not be loaded.')
  }
}

function filterKey(current: TransactionFilters): string {
  return [
    current.type,
    current.accountId ?? '',
    current.category ?? '',
    current.from ?? '',
    current.to ?? '',
    current.search.trim(),
  ].join('|')
}

// A filter change always restarts from page 1.
watch(
  () => filterKey(filters.value),
  () => {
    page.value = 1
    void loadTransactions()
  },
)

function onFiltersUpdate(next: TransactionFilters): void {
  filters.value = next
}

function clearFilters(): void {
  filters.value = { ...EMPTY_TRANSACTION_FILTERS }
}

// --- Page summary (current page only — the server filter is authoritative) ---

const pageSummary = computed<PageSummaryGroup[]>(() => {
  const groups = new Map<string, FinanceTransaction[]>()
  for (const transaction of items.value) {
    const code = transaction.currency || PRIMARY_CURRENCY
    const bucket = groups.get(code)
    if (bucket) bucket.push(transaction)
    else groups.set(code, [transaction])
  }

  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === b) return 0
      if (a === PRIMARY_CURRENCY) return -1
      if (b === PRIMARY_CURRENCY) return 1
      return a.localeCompare(b)
    })
    .map(([currency, list]) => ({ currency, ...summarizeTransactions(list) }))
})

// --- Dialogs ----------------------------------------------------------------

function openCreate(): void {
  manageRecord.value = null
  showManage.value = true
}

function openEdit(record: FinanceTransaction): void {
  manageRecord.value = record
  showManage.value = true
}

function onSaved(): void {
  void loadTransactions()
}

function onCategoryCreated(category: FinanceCategory): void {
  categories.value = [...categories.value, category]
}

/**
 * The legacy import may have created categories, budgets and ledger rows, so
 * both the lookups and the visible page have to be refetched.
 */
async function onLegacyImported(): Promise<void> {
  await loadLookups()
  void loadTransactions()
}

// --- Delete (soft) ----------------------------------------------------------

function deleteTransaction(record: FinanceTransaction): void {
  confirm.require({
    header: 'Delete transaction?',
    message: `"${record.description}" will be removed from your ledger and balances.`,
    icon: 'pi pi-exclamation-triangle',
    acceptProps: { label: 'Delete', severity: 'danger' },
    rejectProps: { label: 'Cancel', severity: 'secondary' },
    accept: async () => {
      try {
        await pb.collection('kaheeta_transactions').update(
          record.id,
          { deleted_at: new Date().toISOString() },
          { requestKey: 'transactions-delete' },
        )
        toast.success('Transaction deleted.')
        // Deleting the last row of a page would leave it blank — step back one.
        if (items.value.length === 1 && page.value > 1) page.value -= 1
        await loadTransactions()
      } catch (e: unknown) {
        console.error('TransactionsView: delete failed', e)
        toast.error('Failed to delete transaction. Please try again.')
      }
    },
  })
}

// --- Pagination -------------------------------------------------------------

function onPageChange(event: { page: number }): void {
  page.value = event.page + 1
  void loadTransactions()
}

// --- Deep links (?action=…) -------------------------------------------------

watch(
  pendingAction,
  (action) => {
    if (!action) return
    if (action === 'add-expense') {
      openCreate()
      clearPendingAction()
    } else if (action === 'open-reports') {
      activeSubTab.value = 'reports'
      clearPendingAction()
    }
  },
  { immediate: true },
)

onMounted(() => {
  void loadLookups()
  void loadTransactions()
})
</script>

<template>
  <div class="transactions">
    <header class="tx-header">
      <div class="tx-heading">
        <h1 class="tx-title">Transactions</h1>
        <p class="tx-subtitle">Every expense, income and transfer in one ledger.</p>
      </div>
      <Button label="Add transaction" icon="pi pi-plus" @click="openCreate" />
    </header>

    <Tabs v-model:value="activeSubTab" class="tx-sub-tabs">
      <TabList>
        <Tab value="list">List</Tab>
        <Tab value="reports">Reports</Tab>
      </TabList>
      <TabPanels>
        <TabPanel value="list">
          <div class="tx-tab-body">
            <LegacyImportCard
              :accounts="accounts"
              @imported="onLegacyImported"
              @accounts-changed="loadLookups"
            />

            <TransactionsToolbar
              :filters="filters"
              :accounts="accounts"
              :categories="categories"
              @update:filters="onFiltersUpdate"
              @add="openCreate"
            />

            <section v-if="error" class="tx-error" role="alert">
              <iconify-icon
                icon="mdi:alert-circle-outline"
                width="28"
                height="28"
                aria-hidden="true"
              ></iconify-icon>
              <p class="tx-error-title">{{ error }}</p>
              <Button
                label="Retry"
                icon="pi pi-refresh"
                severity="secondary"
                outlined
                @click="loadTransactions"
              />
            </section>

            <template v-else>
              <section
                v-if="!isLoading && items.length > 0"
                class="tx-summary"
                aria-label="Summary for this page"
              >
                <div class="tx-summary-head">
                  <span class="tx-summary-title">This page</span>
                  <span class="tx-summary-count">
                    {{ items.length }} shown · {{ totalItems }} total
                  </span>
                </div>
                <div class="tx-summary-groups">
                  <div
                    v-for="group in pageSummary"
                    :key="group.currency"
                    class="tx-summary-group"
                  >
                    <p class="tx-summary-currency">{{ group.currency }}</p>
                    <dl class="tx-summary-cells">
                      <div class="tx-summary-cell">
                        <dt>Income</dt>
                        <dd class="is-income">
                          {{ formatMinorUnits(group.income, group.currency) }}
                        </dd>
                      </div>
                      <div class="tx-summary-cell">
                        <dt>Expense</dt>
                        <dd class="is-expense">
                          {{ formatMinorUnits(group.expense, group.currency) }}
                        </dd>
                      </div>
                      <div class="tx-summary-cell">
                        <dt>Net</dt>
                        <dd :class="group.net < 0 ? 'is-expense' : 'is-income'">
                          {{ formatMinorUnits(group.net, group.currency) }}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </section>

              <TransactionList
                :items="items"
                :accounts="accounts"
                :is-loading="isLoading"
                @edit="openEdit"
                @delete="deleteTransaction"
              />

              <div v-if="!isLoading && items.length === 0" class="tx-empty">
                <iconify-icon
                  :icon="hasActiveFilters ? 'mdi:filter-remove-outline' : 'mdi:cash-multiple'"
                  width="40"
                  height="40"
                  aria-hidden="true"
                ></iconify-icon>
                <p class="tx-empty-title">
                  {{ hasActiveFilters ? 'No matching transactions' : 'No transactions yet' }}
                </p>
                <p class="tx-empty-copy">
                  {{
                    hasActiveFilters
                      ? 'Try a different search, or clear the filters to see everything.'
                      : 'Record your first expense, income or transfer to start your ledger.'
                  }}
                </p>
                <Button
                  v-if="hasActiveFilters"
                  label="Clear filters"
                  icon="pi pi-filter-slash"
                  severity="secondary"
                  @click="clearFilters"
                />
                <Button v-else label="Add transaction" icon="pi pi-plus" @click="openCreate" />
              </div>

              <Paginator
                v-if="!isLoading && totalItems > PER_PAGE"
                :first="first"
                :rows="PER_PAGE"
                :total-records="totalItems"
                :rows-per-page-options="[PER_PAGE]"
                template="FirstPageLink PrevPageLink CurrentPageReport NextPageLink LastPageLink"
                current-page-report-template="{first}–{last} of {totalRecords}"
                @page="onPageChange"
              />
            </template>
          </div>
        </TabPanel>

        <TabPanel value="reports">
          <!-- Mount lazily: PrimeVue keeps both panels mounted, so an eager
               ReportsView would fetch an empty ledger before the first save. -->
          <ReportsView v-if="activeSubTab === 'reports'" />
        </TabPanel>
      </TabPanels>
    </Tabs>

    <ManageTransaction
      v-model:visible="showManage"
      v-model:record="manageRecord"
      :accounts="accounts"
      :categories="categories"
      @created="onSaved"
      @updated="onSaved"
      @category-created="onCategoryCreated"
    />
  </div>
</template>

<style scoped>
.transactions {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  min-width: 0;
}

.tx-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.tx-heading {
  min-width: 0;
}

.tx-title {
  margin: 0;
  font-size: clamp(1.375rem, 1.1rem + 1vw, 1.75rem);
  font-weight: 700;
  color: var(--color-typo-heading);
}

.tx-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.tx-tab-body {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

:deep(.tx-sub-tabs .p-tablist .p-tab) {
  padding: 0.5rem 0.75rem;
  min-height: 44px;
}

:deep(.tx-sub-tabs .p-tabpanels) {
  padding: 1rem 0 0;
  background: transparent;
}

.tx-summary {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.tx-summary-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
}

.tx-summary-title {
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.tx-summary-count {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.tx-summary-groups {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.tx-summary-group {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.tx-summary-currency {
  margin: 0;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--color-typo-body);
}

.tx-summary-cells {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.5rem;
  margin: 0;
}

.tx-summary-cell {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.tx-summary-cell dt {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.tx-summary-cell dd {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.tx-summary-cell dd.is-income {
  color: var(--color-status-success);
}

.tx-summary-cell dd.is-expense {
  color: var(--color-status-error);
}

.tx-empty,
.tx-error {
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

.tx-empty-title,
.tx-error-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.tx-empty-copy {
  margin: 0 0 0.5rem;
  max-width: 32rem;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

@media (min-width: 900px) {
  .tx-summary-groups {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 2rem;
  }

  .tx-summary-group {
    flex: 0 1 auto;
    min-width: 16rem;
  }
}
</style>
