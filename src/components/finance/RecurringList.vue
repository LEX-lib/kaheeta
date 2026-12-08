<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceRecurringRule, RecurringFrequency } from '@/types/finance/recurring/types'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'

/**
 * Presentational list of recurring rules. Data loading, saving, and auto-post
 * live in `ForecastView` / `ManageRecurring`; pausing a rule is the only
 * mutation this component can request.
 */
const props = withDefaults(
  defineProps<{
    rules: FinanceRecurringRule[]
    accounts: FinanceAccount[]
    isLoading?: boolean
    error?: string | null
  }>(),
  { isLoading: false, error: null },
)

defineEmits<{
  add: []
  edit: [rule: FinanceRecurringRule]
  toggle: [rule: FinanceRecurringRule]
  retry: []
}>()

const accountNames = computed(() => {
  const map = new Map<string, string>()
  for (const account of props.accounts) map.set(account.id, account.name)
  return map
})

function accountName(id: string | undefined): string {
  if (!id) return '—'
  return accountNames.value.get(id) ?? 'Account'
}

const FREQUENCY_NOUNS: Record<RecurringFrequency, [string, string]> = {
  daily: ['day', 'days'],
  weekly: ['week', 'weeks'],
  monthly: ['month', 'months'],
  yearly: ['year', 'years'],
}

function frequencyLabel(rule: FinanceRecurringRule): string {
  const interval = Number.isFinite(rule.interval) && rule.interval > 0 ? rule.interval : 1
  const simple: Record<RecurringFrequency, string> = {
    daily: 'Daily',
    weekly: 'Weekly',
    monthly: 'Monthly',
    yearly: 'Yearly',
  }
  if (interval === 1) return simple[rule.frequency] ?? 'Monthly'
  const [singular, plural] = FREQUENCY_NOUNS[rule.frequency] ?? ['month', 'months']
  return `Every ${interval} ${interval === 1 ? singular : plural}`
}

function nextDateLabel(rule: FinanceRecurringRule): string {
  if (!rule.next_date) return 'No date set'
  return dayjs(rule.next_date).format('D MMM YYYY')
}

function endDateLabel(rule: FinanceRecurringRule): string | null {
  if (!rule.end_date) return null
  return `until ${dayjs(rule.end_date).format('D MMM YYYY')}`
}

const ordered = computed(() =>
  [...props.rules].sort((a, b) => {
    if ((a.active !== false) !== (b.active !== false)) return a.active !== false ? -1 : 1
    return (a.next_date || '').localeCompare(b.next_date || '')
  }),
)
</script>

<template>
  <section class="recurring" aria-labelledby="recurring-heading">
    <header class="recurring-header">
      <div>
        <h2 id="recurring-heading" class="recurring-title">Recurring items</h2>
        <p class="recurring-subtitle">
          Salaries, rent, and subscriptions that repeat. Active items post automatically when due.
        </p>
      </div>
      <Button label="Add recurring" icon="pi pi-plus" severity="secondary" outlined @click="$emit('add')" />
    </header>

    <WallecxSkeleton v-if="isLoading" variant="expense-row" :count="3" />

    <div v-else-if="error" class="recurring-state" role="alert">
      <p class="recurring-error">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined size="small" @click="$emit('retry')" />
    </div>

    <div v-else-if="rules.length === 0" class="recurring-state">
      <iconify-icon icon="mdi:calendar-clock" width="32" height="32" aria-hidden="true"></iconify-icon>
      <p class="recurring-empty">
        No recurring items yet. Add rent, a salary, or a subscription to see it in the forecast.
      </p>
      <Button label="Add recurring item" icon="pi pi-plus" @click="$emit('add')" />
    </div>

    <ul v-else class="recurring-list">
      <li
        v-for="rule in ordered"
        :key="rule.id"
        class="recurring-row"
        :class="{ 'is-paused': rule.active === false }"
      >
        <div class="recurring-main">
          <div class="recurring-heading">
            <span class="recurring-desc">{{ rule.description }}</span>
            <span v-if="rule.active === false" class="recurring-badge">Paused</span>
            <span v-if="rule.type === 'income'" class="recurring-badge is-income">Income</span>
            <span v-if="rule.type === 'transfer'" class="recurring-badge is-transfer">Transfer</span>
          </div>
          <p class="recurring-meta">
            {{ accountName(rule.account) }}
            <template v-if="rule.type === 'transfer'">
              → {{ accountName(rule.transfer_account) }}
            </template>
            · {{ frequencyLabel(rule) }} · next {{ nextDateLabel(rule) }}
            <template v-if="endDateLabel(rule)"> · {{ endDateLabel(rule) }}</template>
          </p>
        </div>

        <span class="recurring-amount" :class="{ 'is-income': rule.type === 'income' }">
          {{ rule.type === 'income' ? '+' : rule.type === 'expense' ? '−' : '' }}{{
            formatMinorUnits(rule.amount, rule.currency || 'PHP')
          }}
        </span>

        <div class="recurring-actions">
          <span class="recurring-toggle">
            <ToggleSwitch
              :model-value="rule.active !== false"
              :input-id="`recurring-active-${rule.id}`"
              :aria-label="`${rule.active === false ? 'Resume' : 'Pause'} ${rule.description}`"
              @update:model-value="$emit('toggle', rule)"
            />
          </span>
          <button
            type="button"
            class="recurring-edit"
            :aria-label="`Edit ${rule.description}`"
            @click="$emit('edit', rule)"
          >
            <iconify-icon icon="mdi:pencil-outline" width="18" height="18" aria-hidden="true"></iconify-icon>
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.recurring {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.recurring-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}

.recurring-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.recurring-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  max-width: 48rem;
}

.recurring-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  color: var(--color-typo-muted);
}

.recurring-empty,
.recurring-error {
  margin: 0;
  font-size: 0.875rem;
}

.recurring-error {
  color: var(--color-status-error);
}

.recurring-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  overflow: hidden;
}

.recurring-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  min-width: 0;
}

.recurring-row + .recurring-row {
  border-top: 1px solid var(--color-surface-divider);
}

.recurring-row.is-paused {
  opacity: 0.7;
}

.recurring-main {
  flex: 1 1 auto;
  min-width: 0;
}

.recurring-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
}

.recurring-desc {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.recurring-badge {
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.6875rem;
  font-weight: 600;
  color: var(--color-typo-muted);
}

.recurring-badge.is-income {
  color: var(--color-status-success);
}

.recurring-badge.is-transfer {
  color: var(--color-typo-link);
}

.recurring-meta {
  margin: 0.125rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.recurring-amount {
  flex: 0 0 auto;
  font-size: 0.9375rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-typo-heading);
}

.recurring-amount.is-income {
  color: var(--color-status-success);
}

.recurring-actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  flex: 0 0 auto;
}

/* PrimeVue's switch is 40px wide; the wrapper restores a 44px touch target
 * without changing the control's visual size. */
.recurring-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
}

.recurring-edit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--color-typo-muted);
  cursor: pointer;
}

.recurring-edit:hover {
  background: var(--color-surface-card-2);
  color: var(--color-typo-heading);
}

.recurring-edit:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

@media (max-width: 639px) {
  .recurring-row {
    flex-wrap: wrap;
  }

  .recurring-main {
    flex-basis: 100%;
  }
}
</style>
