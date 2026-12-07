<script setup lang="ts">
import { computed } from 'vue'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import TransactionRow from './TransactionRow.vue'

const props = defineProps<{
  items: FinanceTransaction[]
  accounts: FinanceAccount[]
  isLoading: boolean
}>()

const emit = defineEmits<{
  edit: [transaction: FinanceTransaction]
  delete: [transaction: FinanceTransaction]
}>()

const accountsById = computed(() => new Map(props.accounts.map((account) => [account.id, account])))

function accountFor(id: string | undefined): FinanceAccount | null {
  if (!id) return null
  return accountsById.value.get(id) ?? null
}
</script>

<template>
  <WallecxSkeleton v-if="isLoading" variant="expense-row" :count="6" />

  <div v-else-if="items.length > 0" class="tx-list">
    <TransactionRow
      v-for="transaction in items"
      :key="transaction.id"
      :transaction="transaction"
      :account="accountFor(transaction.account)"
      :transfer-account="accountFor(transaction.transfer_account)"
      @edit="emit('edit', $event)"
      @delete="emit('delete', $event)"
    />
  </div>
</template>

<style scoped>
.tx-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  padding: 0 0.75rem;
  min-width: 0;
  overflow: hidden;
}
</style>
