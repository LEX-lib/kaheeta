<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction, TransactionType } from '@/types/finance/transactions/types'

const props = defineProps<{
  transaction: FinanceTransaction
  account?: FinanceAccount | null
  transferAccount?: FinanceAccount | null
}>()

const emit = defineEmits<{
  edit: [transaction: FinanceTransaction]
  delete: [transaction: FinanceTransaction]
}>()

const TYPE_LABELS: Record<TransactionType, string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
}

const isTransfer = computed(() => props.transaction.type === 'transfer')
const typeLabel = computed(() => TYPE_LABELS[props.transaction.type] ?? 'Transaction')
const currency = computed(() => props.transaction.currency || props.account?.currency || 'PHP')

const parsedDate = computed(() => dayjs(props.transaction.transaction_date))
const dayLabel = computed(() => (parsedDate.value.isValid() ? parsedDate.value.format('D') : '—'))
const monthLabel = computed(() => (parsedDate.value.isValid() ? parsedDate.value.format('MMM') : ''))
const fullDateLabel = computed(() =>
  parsedDate.value.isValid() ? parsedDate.value.format('D MMM YYYY') : 'Unknown date',
)

const accountName = computed(() => props.account?.name ?? 'Unknown account')
const transferAccountName = computed(() => props.transferAccount?.name ?? 'Unknown account')

const categoryLabel = computed(() => props.transaction.category?.trim() || 'Uncategorized')

const formattedAmount = computed(() => formatMinorUnits(props.transaction.amount, currency.value))

/** Expenses read as money out (`−`), income as money in (`+`), transfers stay neutral. */
const amountLabel = computed(() => {
  if (props.transaction.type === 'expense') return `−${formattedAmount.value}`
  if (props.transaction.type === 'income') return `+${formattedAmount.value}`
  return formattedAmount.value
})

const amountAriaLabel = computed(() => {
  if (props.transaction.type === 'expense') return `Expense of ${formattedAmount.value}`
  if (props.transaction.type === 'income') return `Income of ${formattedAmount.value}`
  return `Transfer of ${formattedAmount.value}`
})

const description = computed(() => props.transaction.description || 'Untitled transaction')

const openLabel = computed(
  () => `Edit ${description.value}, ${fullDateLabel.value}, ${amountAriaLabel.value}`,
)

function onEdit(): void {
  emit('edit', props.transaction)
}

function onDelete(event: MouseEvent): void {
  event.stopPropagation()
  emit('delete', props.transaction)
}
</script>

<template>
  <article class="tx-row" :class="`tx-row--${transaction.type}`">
    <button type="button" class="tx-open" :aria-label="openLabel" @click="onEdit">
      <time class="tx-date" :datetime="transaction.transaction_date.slice(0, 10)">
        <span class="tx-date-day">{{ dayLabel }}</span>
        <span class="tx-date-month">{{ monthLabel }}</span>
      </time>

      <span class="tx-body">
        <span class="tx-title-row">
          <span class="tx-description">{{ description }}</span>
          <span class="tx-badge">{{ typeLabel }}</span>
          <iconify-icon
            v-if="transaction.receipt"
            class="tx-receipt"
            icon="mdi:receipt-text-outline"
            width="16"
            height="16"
            role="img"
            aria-label="Receipt attached"
          ></iconify-icon>
        </span>

        <span class="tx-meta">
          <span class="tx-category">{{ categoryLabel }}</span>
          <span class="tx-meta-dot" aria-hidden="true">·</span>
          <span class="tx-account">{{ accountName }}</span>
          <template v-if="isTransfer">
            <iconify-icon
              icon="mdi:arrow-right"
              width="14"
              height="14"
              aria-hidden="true"
            ></iconify-icon>
            <span class="tx-account">{{ transferAccountName }}</span>
          </template>
        </span>
      </span>

      <span class="tx-amount">{{ amountLabel }}</span>
    </button>

    <button
      type="button"
      class="tx-delete"
      :aria-label="`Delete ${description}`"
      :title="`Delete ${description}`"
      @click="onDelete"
    >
      <iconify-icon icon="mdi:trash-can-outline" width="20" height="20" aria-hidden="true"></iconify-icon>
    </button>
  </article>
</template>

<style scoped>
.tx-row {
  display: flex;
  align-items: stretch;
  gap: 0.125rem;
  border-bottom: 1px solid var(--color-surface-divider);
  min-width: 0;
}

.tx-row:last-child {
  border-bottom: none;
}

.tx-open {
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
  min-height: 56px;
  padding: 0.5rem 0.25rem;
  border: none;
  border-radius: 0.5rem;
  background: transparent;
  text-align: left;
  font: inherit;
  color: inherit;
  cursor: pointer;
}

.tx-open:hover {
  background: var(--color-surface-card-2);
}

.tx-open:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: -2px;
}

.tx-date {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  flex: 0 0 auto;
  padding: 0.25rem 0;
  border-radius: 0.5rem;
  background: var(--color-surface-card-2);
  line-height: 1.1;
}

.tx-date-day {
  font-size: 0.9375rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.tx-date-month {
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.tx-body {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.tx-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem;
  min-width: 0;
}

.tx-description {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
  min-width: 0;
}

.tx-badge {
  flex: 0 0 auto;
  padding: 0.03125rem 0.375rem;
  border-radius: 999px;
  font-size: 0.625rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  background: var(--color-surface-card-2);
  color: var(--color-typo-muted);
}

.tx-row--expense .tx-badge {
  background: color-mix(in srgb, var(--color-status-error) 14%, transparent);
  color: var(--color-status-error);
}

.tx-row--income .tx-badge {
  background: color-mix(in srgb, var(--color-status-success) 14%, transparent);
  color: var(--color-status-success);
}

.tx-row--transfer .tx-badge {
  background: color-mix(in srgb, var(--color-status-info) 14%, transparent);
  color: var(--color-status-info);
}

.tx-receipt {
  flex: 0 0 auto;
  color: var(--color-typo-muted);
}

.tx-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.25rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  min-width: 0;
}

.tx-category,
.tx-account {
  overflow-wrap: anywhere;
}

.tx-meta-dot {
  opacity: 0.6;
}

.tx-amount {
  flex: 0 0 auto;
  font-size: 0.9375rem;
  font-weight: 700;
  text-align: right;
  white-space: nowrap;
  color: var(--color-typo-heading);
}

.tx-row--expense .tx-amount {
  color: var(--color-status-error);
}

.tx-row--income .tx-amount {
  color: var(--color-status-success);
}

.tx-row--transfer .tx-amount {
  color: var(--color-typo-body);
  font-weight: 600;
}

.tx-delete {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 44px;
  min-height: 44px;
  align-self: center;
  padding: 0;
  border: none;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--color-typo-muted);
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.tx-delete:hover {
  background: color-mix(in srgb, var(--color-status-error) 12%, transparent);
  color: var(--color-status-error);
}

.tx-delete:focus-visible {
  outline: 2px solid var(--color-status-error);
  outline-offset: 2px;
}

@media (max-width: 399px) {
  .tx-open {
    gap: 0.5rem;
  }

  .tx-date {
    width: 2.25rem;
  }

  .tx-amount {
    font-size: 0.875rem;
  }
}
</style>
