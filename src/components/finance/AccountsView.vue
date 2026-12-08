<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useConfirm } from 'primevue/useconfirm'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { mapToUpdateFinanceAccount } from '@/lib/pocketbase/financeAccountMapper'
import { useToast } from '@/composables/useToast'
import { useWalletAction } from '@/composables/useWalletAction'
import {
  accountBalance,
  assetTotalByCurrency,
  isAccountReferenced,
  liabilityTotalByCurrency,
  netWorthByCurrency,
} from '@/lib/finance/accounts'
import { formatMinorUnits } from '@/lib/finance/money'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import AccountCard from './AccountCard.vue'
import ManageAccount from './ManageAccount.vue'

const PRIMARY_CURRENCY = 'PHP'

const toast = useToast()
const confirm = useConfirm()
const { pendingAction, clearPendingAction } = useWalletAction()

const accounts = ref<FinanceAccount[]>([])
const isLoading = ref(true)
const error = ref<string | null>(null)
const showArchived = ref(false)
const showManage = ref(false)
const manageRecord = ref<FinanceAccount | null>(null)

// Live balances come from the ledger. Transactions load independently of the
// account list: a ledger failure must never blank the page — cards fall back to
// opening balances with an inline notice.
const transactions = ref<FinanceTransaction[]>([])
const transactionsLoading = ref(true)
const transactionsError = ref<string | null>(null)

const activeAccounts = computed(() => accounts.value.filter((account) => !account.archived))
const visibleAccounts = computed(() =>
  showArchived.value ? accounts.value : activeAccounts.value,
)
const assetAccounts = computed(() =>
  visibleAccounts.value.filter((account) => account.type !== 'credit'),
)
const liabilityAccounts = computed(() =>
  visibleAccounts.value.filter((account) => account.type === 'credit'),
)
const archivedCount = computed(() => accounts.value.length - activeAccounts.value.length)

// Totals are always per-currency and exclude archived accounts (archived money
// is not part of net worth). Currencies are never added together.
const netWorth = computed(() => netWorthByCurrency(accounts.value, transactions.value))
const assets = computed(() => assetTotalByCurrency(accounts.value, transactions.value))
const liabilities = computed(() => liabilityTotalByCurrency(accounts.value, transactions.value))

function balanceFor(account: FinanceAccount): number {
  return accountBalance(account, transactions.value)
}

const netWorthPrimary = computed(() => netWorth.value[PRIMARY_CURRENCY] ?? 0)
const assetsPrimary = computed(() => assets.value[PRIMARY_CURRENCY] ?? 0)
const liabilitiesPrimary = computed(() => liabilities.value[PRIMARY_CURRENCY] ?? 0)
const otherCurrencies = computed(() =>
  Object.entries(netWorth.value)
    .filter(([code]) => code !== PRIMARY_CURRENCY)
    .map(([code, amount]) => ({ code, amount }))
    .sort((a, b) => a.code.localeCompare(b.code)),
)

const hasAccounts = computed(() => accounts.value.length > 0)
const showArchivedOnlyNotice = computed(
  () => hasAccounts.value && visibleAccounts.value.length === 0,
)

const nextSortOrder = computed(
  () =>
    accounts.value.reduce(
      (max, account) =>
        Math.max(max, Number.isFinite(account.sort_order) ? account.sort_order : 0),
      -1,
    ) + 1,
)

function sortAccounts(list: FinanceAccount[]): FinanceAccount[] {
  return [...list].sort((a, b) => {
    const order = a.sort_order - b.sort_order
    return order !== 0 ? order : a.name.localeCompare(b.name)
  })
}

async function load(): Promise<void> {
  isLoading.value = true
  error.value = null

  try {
    accounts.value = await instrumentedGetFullList<FinanceAccount>('kaheeta_accounts', {
      sort: 'sort_order,name',
      requestKey: 'accounts-getFullList',
    })
  } catch (e: unknown) {
    console.error('AccountsView: load failed', e)
    error.value = "Couldn't load your accounts."
  } finally {
    isLoading.value = false
  }
}

async function loadTransactions(): Promise<void> {
  transactionsLoading.value = true
  transactionsError.value = null

  try {
    transactions.value = await instrumentedGetFullList<FinanceTransaction>('kaheeta_transactions', {
      // Include soft-deleted rows: balances ignore them, but the delete guard
      // must see them because PocketBase refuses to delete a referenced relation.
      sort: '-transaction_date,-created',
      requestKey: 'accounts-transactions',
    })
  } catch (e: unknown) {
    console.error('AccountsView: transactions load failed', e)
    transactions.value = []
    transactionsError.value = "Couldn't load transactions — showing opening balances."
  } finally {
    transactionsLoading.value = false
  }
}

function openCreate(): void {
  manageRecord.value = null
  showManage.value = true
}

function openEdit(account: FinanceAccount): void {
  manageRecord.value = account
  showManage.value = true
}

function onCreated(record: FinanceAccount): void {
  error.value = null
  accounts.value = sortAccounts([...accounts.value, record])
}

function onUpdated(record: FinanceAccount): void {
  error.value = null
  accounts.value = sortAccounts(
    accounts.value.map((account) => (account.id === record.id ? record : account)),
  )
}

// Archive/restore stays the default. Delete is only offered once no ledger row
// references the account (including soft-deleted rows — PocketBase refuses to
// delete a referenced relation).
function hasReferences(accountId: string): boolean {
  return isAccountReferenced(accountId, transactions.value)
}

function deleteAccount(account: FinanceAccount): void {
  if (transactionsLoading.value) {
    toast.info('Still loading transactions. Try again in a moment.')
    return
  }

  if (transactionsError.value) {
    toast.error('Reload transactions before deleting an account.')
    return
  }

  if (hasReferences(account.id)) {
    toast.warning(
      `"${account.name}" has transactions. Archive it instead so your history stays intact.`,
    )
    return
  }

  confirm.require({
    header: 'Delete account?',
    message: `"${account.name}" will be permanently deleted. This can't be undone.`,
    icon: 'pi pi-trash',
    acceptProps: { label: 'Delete', severity: 'danger' },
    rejectProps: { label: 'Cancel', severity: 'secondary' },
    accept: async () => {
      try {
        await pb
          .collection('kaheeta_accounts')
          .delete(account.id, { requestKey: 'accounts-delete' })
        accounts.value = accounts.value.filter((record) => record.id !== account.id)
        toast.success('Account deleted.')
      } catch (e: unknown) {
        console.error('AccountsView: delete failed', e)
        toast.error('Failed to delete account.')
      }
    },
  })
}

// Archive/restore stays the default action on every account card.
function setArchived(account: FinanceAccount, archived: boolean): void {
  confirm.require({
    header: archived ? 'Archive account?' : 'Restore account?',
    message: archived
      ? `"${account.name}" will be hidden from your net worth. You can restore it anytime.`
      : `"${account.name}" will be added back to your active accounts.`,
    icon: archived ? 'pi pi-box' : 'pi pi-refresh',
    acceptProps: archived
      ? { label: 'Archive', severity: 'danger' }
      : { label: 'Restore' },
    rejectProps: { label: 'Cancel', severity: 'secondary' },
    accept: async () => {
      try {
        const updated = await pb
          .collection('kaheeta_accounts')
          .update<FinanceAccount>(account.id, mapToUpdateFinanceAccount({ ...account, archived }), {
            requestKey: 'accounts-update',
          })
        onUpdated(updated)
        toast.success(archived ? 'Account archived.' : 'Account restored.')
      } catch (e: unknown) {
        console.error('AccountsView: archive update failed', e)
        toast.error(
          archived ? 'Failed to archive account.' : 'Failed to restore account.',
        )
      }
    },
  })
}

// Deep-link action from the shared wallet shell (?action=add-account). Only
// consume the action this view owns.
watch(
  pendingAction,
  (action) => {
    if (action === 'add-account') {
      openCreate()
      clearPendingAction()
    }
  },
  { immediate: true },
)

onMounted(() => {
  void load()
  void loadTransactions()
})
</script>

<template>
  <div class="accounts">
    <header class="accounts-header">
      <div class="accounts-heading">
        <h1 class="accounts-title">Accounts</h1>
        <p class="accounts-subtitle">Every balance, in one place.</p>
      </div>
      <Button label="Add account" icon="pi pi-plus" @click="openCreate" />
    </header>

    <WallecxSkeleton v-if="isLoading" variant="accounts" :count="4" />

    <section v-else-if="error" class="accounts-error" role="alert">
      <iconify-icon icon="mdi:alert-circle-outline" width="28" height="28" aria-hidden="true"></iconify-icon>
      <p class="accounts-error-title">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" severity="secondary" outlined @click="load" />
    </section>

    <section v-else-if="!hasAccounts" class="accounts-empty">
      <iconify-icon icon="mdi:bank-plus" width="32" height="32" aria-hidden="true"></iconify-icon>
      <h2 class="accounts-empty-title">Add your first account</h2>
      <p class="accounts-empty-copy">
        Track cash, bank, e-wallet, credit card and investment balances in one place.
      </p>
      <Button label="Add account" icon="pi pi-plus" @click="openCreate" />
    </section>

    <template v-else>
      <!-- Net worth hero — primary currency only; other currencies stay separate -->
      <section class="networth" aria-label="Net worth">
        <p class="networth-label">Net worth · {{ PRIMARY_CURRENCY }}</p>
        <p class="networth-value">{{ formatMinorUnits(netWorthPrimary) }}</p>

        <div class="networth-split">
          <span class="networth-line">
            <span class="networth-dot is-asset" aria-hidden="true"></span>
            Assets {{ formatMinorUnits(assetsPrimary) }}
          </span>
          <span class="networth-line">
            <span class="networth-dot is-liability" aria-hidden="true"></span>
            Liabilities {{ formatMinorUnits(liabilitiesPrimary) }}
          </span>
        </div>

        <div v-if="otherCurrencies.length" class="networth-currencies">
          <span v-for="entry in otherCurrencies" :key="entry.code" class="currency-chip">
            {{ entry.code }} · {{ formatMinorUnits(entry.amount, entry.code) }}
          </span>
        </div>
      </section>

      <section
        v-if="transactionsError"
        class="accounts-note accounts-note-warning"
        role="status"
      >
        <iconify-icon
          icon="mdi:alert-circle-outline"
          width="22"
          height="22"
          aria-hidden="true"
        ></iconify-icon>
        <p>{{ transactionsError }}</p>
        <Button
          label="Retry"
          icon="pi pi-refresh"
          size="small"
          severity="secondary"
          outlined
          @click="loadTransactions"
        />
      </section>

      <section v-else-if="transactionsLoading" class="accounts-note" role="status">
        <iconify-icon icon="mdi:sync" width="22" height="22" aria-hidden="true"></iconify-icon>
        <p>Updating balances from your transactions…</p>
      </section>

      <div class="accounts-toolbar">
        <div class="archived-toggle">
          <ToggleSwitch v-model="showArchived" input-id="show-archived-accounts" />
          <label for="show-archived-accounts">Show archived</label>
          <span v-if="archivedCount > 0" class="archived-count">{{ archivedCount }}</span>
        </div>
      </div>

      <section v-if="showArchivedOnlyNotice" class="accounts-note">
        <iconify-icon icon="mdi:archive-outline" width="22" height="22" aria-hidden="true"></iconify-icon>
        <p>All your accounts are archived. Turn on “Show archived” to see them.</p>
      </section>

      <section v-if="assetAccounts.length" class="accounts-section">
        <h2 class="accounts-section-title">Assets</h2>
        <div class="accounts-grid">
          <AccountCard
            v-for="account in assetAccounts"
            :key="account.id"
            :account="account"
            :balance="balanceFor(account)"
            :is-archived="account.archived"
            @edit="openEdit"
            @archive="setArchived($event, true)"
            @restore="setArchived($event, false)"
            @delete="deleteAccount"
          />
        </div>
      </section>

      <section v-if="liabilityAccounts.length" class="accounts-section">
        <h2 class="accounts-section-title">Liabilities</h2>
        <div class="accounts-grid">
          <AccountCard
            v-for="account in liabilityAccounts"
            :key="account.id"
            :account="account"
            :balance="balanceFor(account)"
            :is-archived="account.archived"
            @edit="openEdit"
            @archive="setArchived($event, true)"
            @restore="setArchived($event, false)"
            @delete="deleteAccount"
          />
        </div>
      </section>
    </template>

    <ManageAccount
      v-model:visible="showManage"
      v-model:record="manageRecord"
      :next-sort-order="nextSortOrder"
      :has-transactions="manageRecord ? hasReferences(manageRecord.id) : false"
      @created="onCreated"
      @updated="onUpdated"
    />
  </div>
</template>

<style scoped>
.accounts {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  min-width: 0;
}

.accounts-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.accounts-heading {
  min-width: 0;
}

.accounts-title {
  margin: 0;
  font-size: clamp(1.375rem, 1.1rem + 1vw, 1.75rem);
  font-weight: 700;
  color: var(--color-typo-heading);
}

.accounts-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

.networth {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1.5rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.networth-label {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.networth-value {
  margin: 0;
  font-size: clamp(1.875rem, 1.4rem + 2vw, 2.75rem);
  font-weight: 700;
  line-height: 1.1;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.networth-split {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem 1rem;
}

.networth-line {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  font-size: 0.8125rem;
  color: var(--color-typo-body);
}

.networth-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.networth-dot.is-asset {
  background: var(--color-status-success);
}

.networth-dot.is-liability {
  background: var(--color-status-error);
}

.networth-currencies {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-top: 0.25rem;
}

.currency-chip {
  display: inline-flex;
  align-items: center;
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--color-typo-body);
  overflow-wrap: anywhere;
}

.accounts-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
}

.archived-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 44px;
  font-size: 0.875rem;
  color: var(--color-typo-body);
}

.archived-toggle label {
  cursor: pointer;
}

.archived-count {
  padding: 0 0.375rem;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--color-typo-muted);
}

.accounts-section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.accounts-section-title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.accounts-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.75rem;
  min-width: 0;
}

.accounts-empty,
.accounts-error,
.accounts-note {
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

.accounts-note {
  flex-direction: row;
  flex-wrap: wrap;
  justify-content: center;
  padding: 0.875rem 1rem;
  text-align: left;
}

.accounts-note p {
  flex: 1 1 14rem;
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-typo-body);
}

.accounts-note-warning {
  border-color: color-mix(
    in srgb,
    var(--color-status-warning) 45%,
    var(--color-surface-divider)
  );
}

.accounts-note-warning iconify-icon {
  color: var(--color-status-warning);
}

.accounts-empty-title,
.accounts-error-title {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.accounts-empty-copy {
  margin: 0 0 0.5rem;
  max-width: 32rem;
  font-size: 0.875rem;
  color: var(--color-typo-muted);
}

@media (min-width: 768px) {
  .accounts-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
