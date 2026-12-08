<script setup lang="ts">
import { computed } from 'vue'
import { formatMinorUnits } from '@/lib/finance/money'
import type { BudgetProgress } from '@/lib/finance/budgets'
import type { FinanceBudget } from '@/types/finance/budgets/types'

/**
 * One budget row: category, envelope, live spend, and a progress bar.
 *
 * Tone thresholds are deliberately simple: >= 80% used turns amber, spending
 * past the envelope turns red. `pct` may exceed 100; the bar itself is clamped.
 */
const props = defineProps<{
  budget: FinanceBudget
  progress: BudgetProgress
}>()

defineEmits<{ edit: []; delete: [] }>()

const currency = computed(() => props.budget.currency || 'PHP')

const pct = computed(() => Math.max(0, props.progress.pct))
const barWidth = computed(() => Math.min(100, pct.value))
const isOver = computed(() => props.progress.over)
const isWarning = computed(() => !isOver.value && pct.value >= 80)

const state = computed<'ok' | 'warning' | 'over'>(() => {
  if (isOver.value) return 'over'
  if (isWarning.value) return 'warning'
  return 'ok'
})

const periodLabel = computed(() =>
  props.budget.period === 'yearly' ? 'Yearly' : 'Monthly',
)

const remainingLabel = computed(() =>
  isOver.value
    ? `Over by ${formatMinorUnits(Math.abs(props.progress.remaining), currency.value)}`
    : `${formatMinorUnits(props.progress.remaining, currency.value)} left`,
)
</script>

<template>
  <article class="budget-card" :class="`is-${state}`">
    <header class="budget-head">
      <div class="budget-heading">
        <h3 class="budget-category">{{ budget.category }}</h3>
        <span class="budget-period">{{ periodLabel }}</span>
      </div>
      <div class="budget-actions">
        <button
          type="button"
          class="budget-icon-button"
          :aria-label="`Edit ${budget.category} budget`"
          @click="$emit('edit')"
        >
          <iconify-icon icon="mdi:pencil-outline" width="18" height="18" aria-hidden="true"></iconify-icon>
        </button>
        <button
          type="button"
          class="budget-icon-button is-danger"
          :aria-label="`Delete ${budget.category} budget`"
          @click="$emit('delete')"
        >
          <iconify-icon icon="mdi:trash-can-outline" width="18" height="18" aria-hidden="true"></iconify-icon>
        </button>
      </div>
    </header>

    <p class="budget-amounts">
      <span class="budget-spent">{{ formatMinorUnits(progress.spent, currency) }}</span>
      <span class="budget-of">of {{ formatMinorUnits(budget.amount, currency) }}</span>
    </p>

    <div
      class="budget-bar"
      role="progressbar"
      :aria-valuenow="Math.min(100, Math.round(pct))"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-label="`${budget.category} budget used`"
    >
      <span class="budget-bar-fill" :style="{ width: `${barWidth}%` }"></span>
    </div>

    <footer class="budget-foot">
      <span class="budget-remaining">{{ remainingLabel }}</span>
      <span class="budget-pct">{{ Math.round(pct) }}%</span>
    </footer>
  </article>
</template>

<style scoped>
.budget-card {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 1.125rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.budget-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.budget-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.5rem;
  min-width: 0;
}

.budget-category {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.budget-period {
  padding: 0.0625rem 0.4375rem;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.budget-actions {
  display: flex;
  gap: 0.25rem;
  flex: 0 0 auto;
}

.budget-icon-button {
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

.budget-icon-button:hover {
  background: var(--color-surface-card-2);
  color: var(--color-typo-heading);
}

.budget-icon-button.is-danger:hover {
  color: var(--color-status-error);
}

.budget-icon-button:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

.budget-amounts {
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 0.375rem;
  flex-wrap: wrap;
}

.budget-spent {
  font-size: 1.25rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-typo-heading);
}

.budget-of {
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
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

.is-warning .budget-bar-fill {
  background: var(--color-status-warning);
}

.is-over .budget-bar-fill {
  background: var(--color-status-error);
}

.budget-foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.is-warning .budget-remaining {
  color: var(--color-status-warning);
  font-weight: 600;
}

.is-over .budget-remaining {
  color: var(--color-status-error);
  font-weight: 600;
}

.budget-pct {
  font-variant-numeric: tabular-nums;
}
</style>
