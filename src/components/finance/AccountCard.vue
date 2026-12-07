<script setup lang="ts">
import { computed } from 'vue'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import { creditAvailableFromBalance } from '@/lib/finance/accounts'
import { formatMinorUnits } from '@/lib/finance/money'
import { ACCOUNT_TYPE_ICONS, ACCOUNT_TYPE_LABELS } from '@/lib/finance/accountSchema'

const props = withDefaults(
  defineProps<{
    account: FinanceAccount
    /** Current balance in integer minor units (negative for credit debt). */
    balance: number
    isArchived?: boolean
  }>(),
  { isArchived: false },
)

const emit = defineEmits<{
  edit: [account: FinanceAccount]
  archive: [account: FinanceAccount]
  restore: [account: FinanceAccount]
  delete: [account: FinanceAccount]
}>()

const icon = computed(() => props.account.icon || ACCOUNT_TYPE_ICONS[props.account.type])
const typeLabel = computed(() => ACCOUNT_TYPE_LABELS[props.account.type] ?? 'Account')
const isCredit = computed(() => props.account.type === 'credit')
const currency = computed(() => props.account.currency || 'PHP')

const accentStyle = computed(() => ({
  '--account-accent': props.account.color || 'var(--color-brand-accent)',
}))

const signedBalanceLabel = computed(() => formatMinorUnits(props.balance, currency.value))

const creditLabel = computed(() =>
  props.balance > 0
    ? `In credit ${formatMinorUnits(props.balance, currency.value)}`
    : `Owed ${formatMinorUnits(Math.abs(props.balance), currency.value)}`,
)

/** Credit cards show the owed/credit amount as the primary line, matching the plan copy. */
const balanceLabel = computed(() =>
  isCredit.value ? creditLabel.value : signedBalanceLabel.value,
)

/** "Available ₱6,800.00 of ₱10,000.00" — null when no positive limit is configured. */
const availableLabel = computed(() => {
  const available = creditAvailableFromBalance(props.account, props.balance)
  if (available === null) return null
  const limit = Number(props.account.credit_limit ?? 0)
  return `Available ${formatMinorUnits(available, currency.value)} of ${formatMinorUnits(limit, currency.value)}`
})
</script>

<template>
  <article class="account-card" :class="{ 'is-archived': isArchived }" :style="accentStyle">
    <div class="account-icon" aria-hidden="true">
      <iconify-icon :icon="icon" width="22" height="22"></iconify-icon>
    </div>

    <div class="account-body">
      <div class="account-title-row">
        <h3 class="account-name">{{ account.name }}</h3>
        <span v-if="isArchived" class="account-badge">Archived</span>
      </div>
      <p class="account-type">{{ typeLabel }}</p>
      <p class="account-balance">{{ balanceLabel }}</p>
      <p v-if="isCredit && availableLabel" class="account-credit">{{ availableLabel }}</p>
    </div>

    <div class="account-actions">
      <button
        type="button"
        class="account-action"
        :aria-label="`Edit ${account.name}`"
        :title="`Edit ${account.name}`"
        @click="emit('edit', account)"
      >
        <iconify-icon icon="mdi:pencil-outline" width="20" height="20" aria-hidden="true"></iconify-icon>
      </button>

      <button
        v-if="!isArchived"
        type="button"
        class="account-action"
        :aria-label="`Archive ${account.name}`"
        :title="`Archive ${account.name}`"
        @click="emit('archive', account)"
      >
        <iconify-icon
          icon="mdi:archive-arrow-down-outline"
          width="20"
          height="20"
          aria-hidden="true"
        ></iconify-icon>
      </button>

      <button
        v-else
        type="button"
        class="account-action"
        :aria-label="`Restore ${account.name}`"
        :title="`Restore ${account.name}`"
        @click="emit('restore', account)"
      >
        <iconify-icon
          icon="mdi:archive-arrow-up-outline"
          width="20"
          height="20"
          aria-hidden="true"
        ></iconify-icon>
      </button>

      <button
        type="button"
        class="account-action is-danger"
        :aria-label="`Delete ${account.name}`"
        :title="`Delete ${account.name}`"
        @click="emit('delete', account)"
      >
        <iconify-icon icon="mdi:trash-can-outline" width="20" height="20" aria-hidden="true"></iconify-icon>
      </button>
    </div>
  </article>
</template>

<style scoped>
.account-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 0.75rem;
  padding: 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.account-card.is-archived {
  opacity: 0.72;
}

.account-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 0.75rem;
  background: color-mix(in srgb, var(--account-accent) 16%, transparent);
  color: var(--account-accent);
  flex: 0 0 auto;
}

.account-body {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.account-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem;
}

.account-name {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.account-badge {
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.account-type {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.account-balance {
  margin: 0.125rem 0 0;
  font-size: clamp(1.0625rem, 1rem + 0.35vw, 1.25rem);
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.account-credit {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-typo-body);
  overflow-wrap: anywhere;
}

.account-actions {
  display: flex;
  gap: 0.25rem;
  flex: 0 0 auto;
}

.account-action {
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
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.account-action:hover {
  background: var(--color-surface-card-2);
  color: var(--color-typo-heading);
}

.account-action:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

.account-action.is-danger:hover {
  background: color-mix(in srgb, var(--color-status-error) 12%, transparent);
  color: var(--color-status-error);
}

/* Narrow phones: drop the action row below the copy so a long balance never
   competes with three 44px targets inside the 360px budget. */
@media (max-width: 480px) {
  .account-card {
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-areas:
      'icon body'
      'actions actions';
  }

  .account-icon {
    grid-area: icon;
  }

  .account-body {
    grid-area: body;
  }

  .account-actions {
    grid-area: actions;
    justify-content: flex-end;
  }
}
</style>
