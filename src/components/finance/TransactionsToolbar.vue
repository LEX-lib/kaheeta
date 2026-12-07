<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import dayjs from 'dayjs'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import {
  EMPTY_TRANSACTION_FILTERS,
  type TransactionFilters,
  type TransactionTypeFilter,
} from '@/lib/finance/transactionFilters'

const props = defineProps<{
  filters: TransactionFilters
  accounts: FinanceAccount[]
  categories: FinanceCategory[]
}>()

const emit = defineEmits<{
  'update:filters': [filters: TransactionFilters]
  add: []
}>()

const TYPE_OPTIONS: Array<{ value: TransactionTypeFilter; label: string }> = [
  { value: 'all', label: 'All types' },
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
]

const accountOptions = computed(() =>
  props.accounts.map((account) => ({
    value: account.id,
    label: account.archived ? `${account.name} (archived)` : account.name,
  })),
)

// Transactions store the category *name* (not an id), and the same name can
// exist once per kind, so the filter list is de-duplicated by name.
const categoryOptions = computed(() => {
  const names = new Set(props.categories.map((category) => category.name))
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ value: name, label: name }))
})

const activeFilterCount = computed(() => {
  let count = 0
  if (props.filters.type !== 'all') count += 1
  if (props.filters.accountId) count += 1
  if (props.filters.category) count += 1
  if (props.filters.from) count += 1
  if (props.filters.to) count += 1
  if (props.filters.search.trim()) count += 1
  return count
})

const hasFilters = computed(() => activeFilterCount.value > 0)

function patch(partial: Partial<TransactionFilters>): void {
  emit('update:filters', { ...props.filters, ...partial })
}

function clearFilters(): void {
  cancelSearchTimer()
  searchInput.value = ''
  emit('update:filters', { ...EMPTY_TRANSACTION_FILTERS })
}

function clearSearch(): void {
  cancelSearchTimer()
  searchInput.value = ''
  patch({ search: '' })
}

// --- Search (debounced: every keystroke is a server round trip) -------------

const searchInput = ref(props.filters.search)
let searchTimer: ReturnType<typeof setTimeout> | undefined

function cancelSearchTimer(): void {
  if (searchTimer === undefined) return
  clearTimeout(searchTimer)
  searchTimer = undefined
}

watch(
  () => props.filters.search,
  (value) => {
    // Keep the input in sync when the parent resets filters (Clear button).
    if (value === searchInput.value) return
    cancelSearchTimer()
    searchInput.value = value
  },
)

function onSearchInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  searchInput.value = value
  cancelSearchTimer()
  searchTimer = setTimeout(() => {
    searchTimer = undefined
    patch({ search: value })
  }, 300)
}

onUnmounted(cancelSearchTimer)

// --- Selects ----------------------------------------------------------------

function setType(value: TransactionTypeFilter): void {
  if (value !== 'all' && value !== 'expense' && value !== 'income' && value !== 'transfer') return
  patch({ type: value })
}

function setAccount(value: string | null): void {
  patch({ accountId: typeof value === 'string' && value !== '' ? value : null })
}

function setCategory(value: string | null): void {
  patch({ category: typeof value === 'string' && value !== '' ? value : null })
}

// --- Date range -------------------------------------------------------------

const dateFrom = computed<Date | null>({
  get: () => (props.filters.from ? new Date(`${props.filters.from}T00:00:00`) : null),
  set: (value) => patch({ from: value ? dayjs(value).format('YYYY-MM-DD') : null }),
})

const dateTo = computed<Date | null>({
  get: () => (props.filters.to ? new Date(`${props.filters.to}T00:00:00`) : null),
  set: (value) => patch({ to: value ? dayjs(value).format('YYYY-MM-DD') : null }),
})

function setFrom(value: unknown): void {
  dateFrom.value = value instanceof Date ? value : null
}

function setTo(value: unknown): void {
  dateTo.value = value instanceof Date ? value : null
}
</script>

<template>
  <div class="tx-toolbar">
    <div class="tx-toolbar-row">
      <IconField class="tx-search">
        <InputIcon class="pi pi-search" />
        <InputText
          :model-value="searchInput"
          placeholder="Search description or notes…"
          class="tx-field"
          enterkeyhint="search"
          autocomplete="off"
          aria-label="Search transactions"
          @input="onSearchInput"
        />
        <InputIcon
          v-if="searchInput"
          class="pi pi-times tx-search-clear"
          role="button"
          tabindex="0"
          aria-label="Clear search"
          @click="clearSearch"
          @keydown.enter.prevent="clearSearch"
          @keydown.space.prevent="clearSearch"
        />
      </IconField>

      <Button
        label="Add"
        icon="pi pi-plus"
        class="tx-add"
        aria-label="Add transaction"
        @click="emit('add')"
      />
    </div>

    <div class="tx-toolbar-row">
      <label for="tx-filter-type" class="sr-only">Transaction type</label>
      <Select
        input-id="tx-filter-type"
        :model-value="filters.type"
        :options="TYPE_OPTIONS"
        option-label="label"
        option-value="value"
        class="tx-field tx-field--type"
        @update:model-value="setType"
      />
      <label for="tx-filter-account" class="sr-only">Account</label>
      <Select
        input-id="tx-filter-account"
        :model-value="filters.accountId"
        :options="accountOptions"
        option-label="label"
        option-value="value"
        show-clear
        placeholder="All accounts"
        class="tx-field tx-field--account"
        @update:model-value="setAccount"
      />
      <label for="tx-filter-category" class="sr-only">Category</label>
      <Select
        input-id="tx-filter-category"
        :model-value="filters.category"
        :options="categoryOptions"
        option-label="label"
        option-value="value"
        show-clear
        placeholder="All categories"
        class="tx-field tx-field--category"
        @update:model-value="setCategory"
      />
    </div>

    <div class="tx-toolbar-row">
      <label for="tx-filter-from" class="sr-only">From date</label>
      <DatePicker
        input-id="tx-filter-from"
        :model-value="dateFrom"
        placeholder="From date"
        date-format="dd M yy"
        show-icon
        icon-display="input"
        class="tx-field tx-field--date"
        @update:model-value="setFrom"
      />
      <label for="tx-filter-to" class="sr-only">To date</label>
      <DatePicker
        input-id="tx-filter-to"
        :model-value="dateTo"
        placeholder="To date"
        date-format="dd M yy"
        show-icon
        icon-display="input"
        class="tx-field tx-field--date"
        @update:model-value="setTo"
      />
      <Button
        label="Clear filters"
        icon="pi pi-filter-slash"
        severity="secondary"
        text
        class="tx-clear"
        :disabled="!hasFilters"
        @click="clearFilters"
      />
    </div>
  </div>
</template>

<style scoped>
.tx-toolbar {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}

.tx-toolbar-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.tx-field {
  min-width: 0;
  min-height: 44px;
}

.tx-search {
  flex: 1 1 12rem;
  min-width: 0;
}

.tx-search :deep(.p-inputtext) {
  width: 100%;
  min-height: 44px;
}

.tx-search-clear {
  cursor: pointer;
}

.tx-add {
  flex: 0 0 auto;
  min-height: 44px;
}

.tx-field--type {
  flex: 1 1 7rem;
}

.tx-field--account {
  flex: 1 1 9rem;
}

.tx-field--category {
  flex: 1 1 9rem;
}

.tx-field--date {
  flex: 1 1 8rem;
}

.tx-clear {
  flex: 0 0 auto;
  min-height: 44px;
}

@media (min-width: 1024px) {
  .tx-search {
    flex-basis: 18rem;
  }
}
</style>
