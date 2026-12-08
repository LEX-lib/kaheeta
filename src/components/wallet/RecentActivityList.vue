<script setup lang="ts">
import { useRouter } from 'vue-router'
import dayjs from 'dayjs'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

const props = defineProps<{ items: FinanceTransaction[] }>()

const router = useRouter()

function displayDate(value: string): string {
  return dayjs(value).format('D MMM YYYY')
}

function amountLabel(item: FinanceTransaction): string {
  const value = formatMinorUnits(item.amount, item.currency || 'PHP')
  if (item.type === 'income') return `+${value}`
  if (item.type === 'expense') return `−${value}`
  return value
}

function categoryLabel(item: FinanceTransaction): string {
  return item.category || 'Uncategorised'
}

function addExpense(): void {
  void router.push({ name: 'wallet-transactions', query: { action: 'add-expense' } })
}
</script>

<template>
  <section class="recent-card">
    <header class="recent-header">
      <h2 class="recent-title">Recent activity</h2>
      <RouterLink :to="{ name: 'wallet-transactions' }" class="recent-link">
        View all
      </RouterLink>
    </header>

    <ul v-if="props.items.length" class="recent-list">
      <li v-for="item in props.items" :key="item.id">
        <RouterLink
          :to="{ name: 'wallet-transactions' }"
          class="recent-row"
          :aria-label="`${item.description}, ${amountLabel(item)}, ${displayDate(item.transaction_date)}`"
        >
          <span class="recent-meta">
            <span class="recent-category">{{ categoryLabel(item) }}</span>
            <span class="recent-date">{{ displayDate(item.transaction_date) }}</span>
          </span>
          <span class="recent-description">{{ item.description }}</span>
          <span class="recent-amount" :class="`is-${item.type}`">{{ amountLabel(item) }}</span>
        </RouterLink>
      </li>
    </ul>

    <div v-else class="recent-empty">
      <p class="recent-empty-title">No transactions yet</p>
      <p class="recent-empty-copy">Track your first transaction to see it here.</p>
      <Button label="Add expense" icon="pi pi-plus" size="small" @click="addExpense" />
    </div>
  </section>
</template>

<style scoped>
.recent-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.recent-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.recent-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.recent-link {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.recent-link:hover {
  text-decoration: underline;
}

.recent-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.recent-row {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas:
    'meta amount'
    'description amount';
  gap: 0.125rem 0.75rem;
  padding: 0.625rem 0.5rem;
  border-radius: 0.5rem;
  text-decoration: none;
  color: var(--color-typo-body);
  min-height: 44px;
}

.recent-row:hover {
  background: var(--color-surface-card-2);
}

.recent-row:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 1px;
}

.recent-meta {
  grid-area: meta;
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  min-width: 0;
}

.recent-category {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.recent-date {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.recent-description {
  grid-area: description;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-amount {
  grid-area: amount;
  align-self: center;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  white-space: nowrap;
}

.recent-amount.is-income {
  color: var(--color-status-success);
}

.recent-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.375rem;
  padding: 1.5rem 0.5rem;
  text-align: center;
}

.recent-empty-title {
  margin: 0;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.recent-empty-copy {
  margin: 0 0 0.5rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}
</style>
