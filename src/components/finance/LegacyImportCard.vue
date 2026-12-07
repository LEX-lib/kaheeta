<script lang="ts">
import { ref } from 'vue'
import { pb } from '@/lib/pocketbase'

// Module scope on purpose: dismissing the card for the session must survive the
// component unmounting (route change / tab switch) without persisting anything.
// The import flags themselves are the lib's job — this ref never touches them.
const dismissed = ref(false)

// Logout clears the in-memory dismissal, so the next user on the same SPA
// session still gets their own import card.
pb.authStore.onChange((_token, record) => {
  if (!record) dismissed.value = false
})
</script>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import dayjs from 'dayjs'
import { ClientResponseError } from 'pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { formatMinorUnits } from '@/lib/finance/money'
import {
  IMPORT_CURRENCY,
  legacyClientId,
  runLegacyImport,
  toMinorUnits,
  type ImportProgress,
  type ImportResult,
  type ImportedTransactionRow,
  type LegacyImportPorts,
  type MappedBudget,
  type MappedCategory,
  type MappedTransaction,
} from '@/lib/finance/legacyImport'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type { ExpenseBudget } from '@/types/wallecx/expense-budgets/types'
import type { ExpenseCategories } from '@/types/wallecx/expense-categories/types'
import type { Expenses } from '@/types/wallecx/expenses/types'
import type { UserSettings } from '@/types/wallecx/notes/types'

const props = defineProps<{
  accounts: FinanceAccount[]
}>()

const emit = defineEmits<{
  imported: []
  /** A new account was created from the card; the parent must reload lookups. */
  'accounts-changed': []
}>()

const LEGACY_HISTORY_ACCOUNT = 'Legacy history'

const PHASE_LABELS: Record<ImportProgress['phase'], string> = {
  categories: 'Importing categories…',
  budgets: 'Importing budgets…',
  transactions: 'Importing transactions…',
  verify: 'Verifying…',
}

// --- Visibility -------------------------------------------------------------

const isVisible = ref(false)
const isRunning = ref(false)
const legacyExpenses = ref<Expenses[]>([])
const progress = ref<ImportProgress | null>(null)
const result = ref<ImportResult | null>(null)
const runError = ref<string | null>(null)

// Bridge the module-scoped ref into the template (plain <script> bindings are
// not exposed to the render function, so alias it in setup scope).
const sessionDismissed = dismissed

const showCard = computed(() => isVisible.value && !sessionDismissed.value)

const totalMinor = computed(() =>
  legacyExpenses.value.reduce((sum, expense) => {
    const amount = Number(expense.amount)
    return sum + (Number.isFinite(amount) ? toMinorUnits(amount) : 0)
  }, 0),
)

function formatShortDate(value: string): string {
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed.format('MMM D') : value
}

const dateRange = computed(() => {
  const dates = legacyExpenses.value
    .map((expense) => expense.expense_date)
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => a.localeCompare(b))
  const first = dates[0]
  const last = dates[dates.length - 1]
  if (!first || !last) return ''
  return `${formatShortDate(first)} – ${formatShortDate(last)}`
})

const receiptCount = computed(
  () => legacyExpenses.value.filter((expense) => Boolean(expense.receipt)).length,
)

const summaryCopy = computed(() => {
  const count = legacyExpenses.value.length
  const total = formatMinorUnits(totalMinor.value, IMPORT_CURRENCY)
  const receipts = receiptCount.value
  const range = dateRange.value ? `, ${dateRange.value}` : ''
  return `You have ${count} old expenses (${total}${range}, ${receipts} receipts). Import them into Transactions?`
})

// --- Accounts ---------------------------------------------------------------

// Legacy amounts are PHP, so only active PHP accounts can receive them —
// importing into a USD account would post a peso amount against a dollar
// balance and corrupt both the account and the currency-grouped net worth.
const activeAccounts = computed(() =>
  props.accounts.filter(
    (account) => !account.archived && account.currency === IMPORT_CURRENCY,
  ),
)

const selectedAccountId = ref('')

watch(
  activeAccounts,
  (list) => {
    if (selectedAccountId.value && list.some((account) => account.id === selectedAccountId.value)) {
      return
    }
    const preferred = list.find((account) => account.name === LEGACY_HISTORY_ACCOUNT)
    selectedAccountId.value = (preferred ?? list[0])?.id ?? ''
  },
  { immediate: true },
)

const legacyHistoryAccount = computed(
  () => activeAccounts.value.find((account) => account.name === LEGACY_HISTORY_ACCOUNT) ?? null,
)

const hasLegacyHistoryAccount = computed(() => legacyHistoryAccount.value !== null)

const selectedAccount = computed(
  () => activeAccounts.value.find((account) => account.id === selectedAccountId.value) ?? null,
)

const isImportingIntoLegacyHistory = computed(
  () => selectedAccount.value !== null && selectedAccount.value.id === legacyHistoryAccount.value?.id,
)

// --- Create the dedicated import account ------------------------------------

const isCreatingAccount = ref(false)

/**
 * Opening balance for a fresh "Legacy history" account: only the rows still
 * pending, so a resumed import doesn't fund rows a previous run already posted
 * (which would leave the account with a positive balance). Falls back to the
 * full legacy total when the ledger read fails.
 */
async function pendingOpeningBalance(): Promise<number> {
  try {
    const rows = await pb.collection('kaheeta_transactions').getFullList<{ client_id: string }>({
      filter: pb.filter('legacy_id != {:empty}', { empty: '' }),
      fields: 'client_id',
      requestKey: 'legacy-import-pending',
    })
    const imported = new Set<string>()
    for (const row of rows) {
      if (row.client_id) imported.add(row.client_id)
    }
    return legacyExpenses.value.reduce((sum, expense) => {
      if (imported.has(legacyClientId(expense.id))) return sum
      const amount = Number(expense.amount)
      return sum + (Number.isFinite(amount) ? toMinorUnits(amount) : 0)
    }, 0)
  } catch (e: unknown) {
    console.error('LegacyImportCard: pending import lookup failed', e)
    return totalMinor.value
  }
}

/**
 * Create the "Legacy history" account the import is designed around: a PHP cash
 * account whose opening balance equals the legacy total. Importing every
 * expense then lands it on ₱0.00 and leaves net worth unchanged.
 */
async function createLegacyHistoryAccount(): Promise<void> {
  if (isCreatingAccount.value) return
  isCreatingAccount.value = true
  runError.value = null

  try {
    const openingBalance = await pendingOpeningBalance()
    const sortOrder =
      props.accounts.reduce((max, account) => Math.max(max, account.sort_order ?? 0), 0) + 1
    const created = await pb.collection('kaheeta_accounts').create<FinanceAccount>({
      user: currentUserId(),
      name: LEGACY_HISTORY_ACCOUNT,
      type: 'cash',
      currency: IMPORT_CURRENCY,
      opening_balance: openingBalance,
      credit_limit: 0,
      color: '',
      icon: '',
      archived: false,
      sort_order: sortOrder,
    })
    // The selection watcher keeps a still-valid account, so select the new one
    // explicitly; the parent reload is what makes it visible in the Select.
    selectedAccountId.value = created.id
    emit('accounts-changed')
  } catch (e: unknown) {
    console.error('LegacyImportCard: create Legacy history account failed', e)
    runError.value = 'Could not create the "Legacy history" account. Please try again.'
  } finally {
    isCreatingAccount.value = false
  }
}

// --- PocketBase helpers -----------------------------------------------------

function currentUserId(): string {
  const id = pb.authStore.record?.id
  if (!id) throw new Error('Not authenticated')
  return id
}

/**
 * Read the caller's `kaheeta_user_settings` record, treating the 404 thrown by
 * `getFirstListItem` as "no record yet" (the expected first-write path, same
 * style as `useNotesCrypto`). Anything else is a real failure.
 */
async function fetchSettingsRecord(): Promise<UserSettings | null> {
  try {
    return await pb
      .collection('kaheeta_user_settings')
      .getFirstListItem<UserSettings>(
        pb.filter('user = {:user}', { user: currentUserId() }),
        { requestKey: 'legacy-import-settings' },
      )
  } catch (err) {
    if (err instanceof ClientResponseError && err.status === 404) return null
    throw err
  }
}

// Legacy expenses already fetched at mount are reused so the lib never refetches
// a collection the visibility check just read.
let mountedExpenses: Expenses[] | null = null

async function loadLegacyPorts(): Promise<{
  expenses: Expenses[]
  categories: ExpenseCategories[]
  budgets: ExpenseBudget[]
}> {
  const [expenses, categories, budgets] = await Promise.all([
    mountedExpenses
      ? Promise.resolve(mountedExpenses)
      : instrumentedGetFullList<Expenses>('wallecx_expenses', {
          sort: 'expense_date',
          requestKey: 'legacy-import-expenses',
        }),
    instrumentedGetFullList<ExpenseCategories>('wallecx_expense_categories', {
      requestKey: 'legacy-import-legacy-categories',
    }),
    instrumentedGetFullList<ExpenseBudget>('wallecx_expense_budgets', {
      requestKey: 'legacy-import-legacy-budgets',
    }),
  ])
  return { expenses, categories, budgets }
}

/** Receipts above this size are rejected before the upload even starts. */
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024

const SUPPORTED_RECEIPT_TYPES = new Set([
  'image/webp',
  'image/png',
  'image/jpeg',
  'application/pdf',
])

const RECEIPT_EXTENSION_MIME: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
}

/** MIME type implied by a filename's extension, or `null` when unknown. */
function mimeFromExtension(filename: string): string | null {
  const match = /\.([a-z0-9]+)$/i.exec(filename)
  if (!match?.[1]) return null
  return RECEIPT_EXTENSION_MIME[`.${match[1].toLowerCase()}`] ?? null
}

function receiptExtension(blob: Blob): string {
  switch (blob.type) {
    case 'image/webp':
      return '.webp'
    case 'image/png':
      return '.png'
    case 'image/jpeg':
      return '.jpg'
    case 'application/pdf':
      return '.pdf'
    default:
      return '.bin'
  }
}

function transactionFormData(input: MappedTransaction, userId: string): FormData {
  const formData = new FormData()
  formData.append('user', userId)
  formData.append('type', input.type)
  formData.append('account', input.account)
  formData.append('amount', String(input.amount))
  formData.append('currency', input.currency)
  formData.append('category', input.category)
  formData.append('description', input.description)
  formData.append('notes', input.notes)
  formData.append('transaction_date', input.transaction_date)
  formData.append('source', input.source)
  formData.append('client_id', input.client_id)
  formData.append('legacy_id', input.legacy_id)
  return formData
}

/**
 * PocketBase rejects a duplicate `client_id` with 400/409 whose field errors sit
 * under `response.data` (the SDK's `data` getter is an alias for the whole
 * response body, so `data.client_id` is always undefined). That error is the
 * unique index proving the row already exists, so it is a skip, not a failure.
 */
function isDuplicateClientId(error: unknown): boolean {
  if (!(error instanceof ClientResponseError)) return false
  if (error.status !== 400 && error.status !== 409) return false
  const body = error.response as { data?: Record<string, unknown> } | undefined
  return Boolean(body?.data?.client_id)
}

/**
 * Adapter that binds the pure import orchestration to PocketBase. Every write
 * carries `user` in the body because the collection rules require it.
 */
function buildPorts(): LegacyImportPorts {
  return {
    loadLegacy: () => loadLegacyPorts(),

    loadExisting: async () => {
      const [categories, budgets, transactions] = await Promise.all([
        instrumentedGetFullList<FinanceCategory>('kaheeta_categories', {
          requestKey: 'legacy-import-existing-categories',
        }),
        instrumentedGetFullList<FinanceBudget>('kaheeta_budgets', {
          requestKey: 'legacy-import-existing-budgets',
        }),
        instrumentedGetFullList<{ client_id?: string }>('kaheeta_transactions', {
          filter: pb.filter('legacy_id != {:empty}', { empty: '' }),
          fields: 'client_id',
          requestKey: 'legacy-import-existing',
        }),
      ])

      const clientIds = new Set<string>()
      for (const row of transactions) {
        if (row.client_id) clientIds.add(row.client_id)
      }

      return { categories, budgets, clientIds }
    },

    loadImportedTransactions: async () => {
      const rows = await instrumentedGetFullList<ImportedTransactionRow>('kaheeta_transactions', {
        filter: pb.filter('legacy_id != {:empty} && deleted_at = {:empty}', { empty: '' }),
        fields: 'legacy_id,amount,receipt,account',
        requestKey: 'legacy-import-verify',
      })
      return rows.map((row) => ({
        legacy_id: row.legacy_id,
        amount: row.amount,
        receipt: row.receipt,
        account: row.account,
      }))
    },

    // Post-run presence check for categories/budgets only. Re-reading the
    // ledger here would be a redundant `client_id` query.
    loadTargetRows: async () => {
      const [categories, budgets] = await Promise.all([
        instrumentedGetFullList<FinanceCategory>('kaheeta_categories', {
          requestKey: 'legacy-import-target-categories',
        }),
        instrumentedGetFullList<FinanceBudget>('kaheeta_budgets', {
          requestKey: 'legacy-import-target-budgets',
        }),
      ])
      return { categories, budgets }
    },

    createCategory: async (input: MappedCategory) => {
      await pb.collection('kaheeta_categories').create({
        ...input,
        user: currentUserId(),
        archived: false,
      })
    },

    createBudget: async (input: MappedBudget) => {
      await pb.collection('kaheeta_budgets').create({
        user: currentUserId(),
        currency: IMPORT_CURRENCY,
        amount: input.amount,
        period: input.period,
        category: input.category,
        legacy_id: input.legacy_id,
      })
    },

    createTransaction: async (input: MappedTransaction, receipt?: Blob) => {
      const userId = currentUserId()
      try {
        if (receipt) {
          const formData = transactionFormData(input, userId)
          formData.append(
            'receipt',
            receipt,
            `receipt-${input.legacy_id}${receiptExtension(receipt)}`,
          )
          await pb.collection('kaheeta_transactions').create(formData)
          return
        }
        // No attachment: send JSON so PocketBase doesn't parse a multipart body.
        // `deleted_at`/`transfer_account` mirror `mapToUpdateFinanceTransaction`.
        await pb.collection('kaheeta_transactions').create({
          ...input,
          user: userId,
          deleted_at: '',
          transfer_account: '',
        })
      } catch (e: unknown) {
        // The unique `client_id` index already holds this row (double click,
        // concurrent tab): treat it as imported and let the run continue.
        if (isDuplicateClientId(e)) return
        throw e
      }
    },

    readReceipt: async (record: Expenses) => {
      if (!record.receipt) throw new Error(`Expense ${record.id} has no receipt file.`)
      const token = await pb.files.getToken()
      const url = pb.files.getURL(record, record.receipt, { token })
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error(`Receipt download failed (${response.status}).`)
      }
      const blob = await response.blob()
      if (blob.size > MAX_RECEIPT_BYTES) {
        throw new Error(
          `Receipt for "${record.description ?? ''}" is larger than 10 MB and cannot be imported.`,
        )
      }
      // Browsers sometimes serve an octet-stream; the legacy filename is the
      // reliable signal, and PocketBase only accepts image/* + PDF uploads.
      if (SUPPORTED_RECEIPT_TYPES.has(blob.type)) return blob
      const mime = mimeFromExtension(record.receipt)
      if (!mime) {
        throw new Error(
          `Receipt for "${record.description ?? ''}" is not a supported image or PDF.`,
        )
      }
      return new File([blob], record.receipt, { type: mime })
    },

    setImportedFlags: async (at: string) => {
      const userId = currentUserId()
      const existing = await fetchSettingsRecord()
      if (existing) {
        // Never touch `note_encryption_salt` — only the import stamps.
        await pb.collection('kaheeta_user_settings').update(existing.id, {
          legacy_expenses_imported_at: at,
          legacy_budgets_imported_at: at,
        })
        return
      }
      try {
        await pb.collection('kaheeta_user_settings').create({
          user: userId,
          legacy_expenses_imported_at: at,
          legacy_budgets_imported_at: at,
        })
      } catch (e: unknown) {
        // A concurrent tab may have created the record between our read and
        // write (there is no unique index on `user` yet): re-read and update.
        if (
          !(e instanceof ClientResponseError) ||
          (e.status !== 400 && e.status !== 409)
        ) {
          throw e
        }
        const raced = await fetchSettingsRecord()
        if (!raced) throw e
        await pb.collection('kaheeta_user_settings').update(raced.id, {
          legacy_expenses_imported_at: at,
          legacy_budgets_imported_at: at,
        })
      }
    },

    onProgress: (event: ImportProgress) => {
      progress.value = event
    },
  }
}

// --- Run --------------------------------------------------------------------

const phaseLabel = computed(() =>
  progress.value ? PHASE_LABELS[progress.value.phase] : PHASE_LABELS.categories,
)

const progressDone = computed(() => progress.value?.done ?? 0)
const progressTotal = computed(() => progress.value?.total ?? 0)

const progressPct = computed(() => {
  const total = progressTotal.value
  if (total <= 0) return 0
  return Math.min(100, Math.round((progressDone.value / total) * 100))
})

const hasFailedRun = computed(
  () => Boolean(runError.value) || (result.value !== null && !result.value.ok),
)

// Once a failed run has written rows, retrying into a different account would
// split the imported ledger across two balances, so the choice is pinned.
const isAccountPinned = computed(
  () => result.value !== null && !result.value.ok && result.value.summary.imported > 0,
)

const isAccountLocked = computed(() => isRunning.value || isAccountPinned.value)

/** At most three failures are listed; the rest stay in the count. */
const listedFailures = computed(() => (result.value?.summary.failures ?? []).slice(0, 3))

// Keeps the Retry button on screen while a retry is in flight, so the label
// doesn't flip back to "Start import" for the duration of the run.
const isRetrying = ref(false)
const showRetry = computed(() => hasFailedRun.value || isRetrying.value)

const firstFailure = computed(() => {
  const failures = result.value?.summary.failures ?? []
  return failures[0] ?? null
})

const errorMessage = computed(() => {
  if (firstFailure.value) return firstFailure.value.message
  const failedCheck = result.value?.verification?.checks.find((check) => !check.ok)
  if (failedCheck) {
    return `${failedCheck.label}: expected ${failedCheck.expected}, found ${failedCheck.actual}.`
  }
  return runError.value ?? 'The import could not be completed.'
})

const errorRecordLabel = computed(() => {
  const failure = firstFailure.value
  if (!failure) return ''
  const description = failure.description?.trim()
  return description ? `"${description}" (${failure.legacyId})` : failure.legacyId
})

async function startImport(): Promise<void> {
  if (isRunning.value) return

  const account = selectedAccount.value
  if (!account) {
    runError.value = 'Choose an account before importing.'
    return
  }
  if (account.currency !== IMPORT_CURRENCY) {
    runError.value = `Old expenses are in ${IMPORT_CURRENCY}. Choose a ${IMPORT_CURRENCY} account.`
    return
  }

  isRunning.value = true
  isRetrying.value = hasFailedRun.value
  result.value = null
  runError.value = null
  // Seed the bar with the real row count so it never sits at "0 / 0".
  progress.value = {
    phase: 'transactions',
    done: 0,
    total: legacyExpenses.value.length,
  }

  try {
    const outcome = await runLegacyImport(buildPorts(), account.id)
    result.value = outcome
    // Categories/budgets alone still need the parent to reload its lookups,
    // and partial transaction rows may exist even on failure.
    if (
      outcome.summary.imported + outcome.summary.categoriesCreated + outcome.summary.budgetsCreated >
      0
    ) {
      emit('imported')
    }
  } catch (e: unknown) {
    console.error('LegacyImportCard: import failed', e)
    runError.value = e instanceof Error ? e.message : 'The import could not be completed.'
  } finally {
    isRunning.value = false
    isRetrying.value = false
  }
}

function dismiss(): void {
  sessionDismissed.value = true
}

// --- Mount ------------------------------------------------------------------

/**
 * Whether the ledger already holds imported legacy rows.
 *
 * Self-heal: an import flag can be set while the ledger is empty (a run that
 * reported "done" but wrote nothing). Treating that as "pending" makes the card
 * reappear instead of hiding the problem forever.
 */
async function hasImportedLedgerRows(): Promise<boolean> {
  const result = await pb.collection('kaheeta_transactions').getList(1, 1, {
    filter: pb.filter('legacy_id != {:empty}', { empty: '' }),
    fields: 'id',
    requestKey: 'legacy-import-heal',
  })
  return result.totalItems > 0
}

async function checkVisibility(): Promise<void> {
  if (!pb.authStore.record?.id) {
    isVisible.value = false
    return
  }

  // Settings first: the (potentially large) legacy expense read only happens
  // when the import is still pending. Any unexpected failure hides the card —
  // the import must never get in the way of the normal Transactions view.
  let settings: UserSettings | null = null
  try {
    settings = await fetchSettingsRecord()
  } catch (e: unknown) {
    console.error('LegacyImportCard: settings lookup failed', e)
    isVisible.value = false
    return
  }

  // Only the expense flag gates this card: a stray budgets flag must not hide
  // an expense import that never ran.
  if (settings?.legacy_expenses_imported_at) {
    let alreadyImported = true
    try {
      alreadyImported = await hasImportedLedgerRows()
    } catch (e: unknown) {
      console.error('LegacyImportCard: imported-row lookup failed', e)
    }
    if (alreadyImported) {
      isVisible.value = false
      return
    }
  }

  let expenses: Expenses[]
  try {
    expenses = await instrumentedGetFullList<Expenses>('wallecx_expenses', {
      sort: 'expense_date',
      requestKey: 'legacy-import-expenses',
    })
  } catch (e: unknown) {
    console.error('LegacyImportCard: legacy expense lookup failed', e)
    isVisible.value = false
    return
  }

  if (expenses.length === 0) {
    isVisible.value = false
    return
  }

  mountedExpenses = expenses
  legacyExpenses.value = expenses
  isVisible.value = true
}

onMounted(() => {
  void checkVisibility()
})
</script>

<template>
  <div
    v-if="showCard"
    class="legacy-import"
    role="region"
    aria-label="Import old expenses"
    data-testid="legacy-import-card"
  >
    <div class="li-head">
      <span class="li-icon" aria-hidden="true">
        <iconify-icon icon="mdi:history" width="20" height="20"></iconify-icon>
      </span>
      <div class="li-heading">
        <h2 class="li-title">Import old expenses</h2>
        <p class="li-copy">{{ summaryCopy }}</p>
      </div>
    </div>

    <template v-if="!result?.ok">
      <div class="li-field">
        <label class="li-label" for="legacy-import-account">Import into</label>
        <Select
          v-model="selectedAccountId"
          data-testid="legacy-import-account"
          input-id="legacy-import-account"
          :options="activeAccounts"
          option-label="name"
          option-value="id"
          placeholder="Choose an account"
          :disabled="isAccountLocked || activeAccounts.length === 0"
          class="li-select"
        />
      </div>

      <div v-if="activeAccounts.length === 0" class="li-note">
        <p class="li-hint">
          Create a PHP account first — the import needs somewhere to post the old expenses.
        </p>
      </div>
      <div v-else-if="!hasLegacyHistoryAccount" class="li-note">
        <p class="li-hint">
          A dedicated <strong>Legacy history</strong> account keeps your net worth unchanged: its
          opening balance equals the total you are importing, so it ends at ₱0.00.
        </p>
        <Button
          label="Create “Legacy history” account"
          icon="pi pi-plus"
          severity="secondary"
          outlined
          data-testid="legacy-import-create-account"
          :loading="isCreatingAccount"
          :disabled="isRunning || isCreatingAccount"
          @click="createLegacyHistoryAccount"
        />
      </div>
      <p v-else-if="isImportingIntoLegacyHistory" class="li-hint">
        <strong>Legacy history</strong> already carries an opening balance for this total, so
        importing into it leaves your net worth unchanged.
      </p>
      <p v-else class="li-hint li-hint-warning">
        Importing into <strong>{{ selectedAccount?.name }}</strong> will reduce its balance by
        {{ formatMinorUnits(totalMinor, IMPORT_CURRENCY) }} and change your net worth.
      </p>

      <div
        v-if="isRunning"
        class="li-progress"
        data-testid="legacy-import-progress"
        role="status"
        aria-live="polite"
      >
        <div class="li-progress-head">
          <span>{{ phaseLabel }}</span>
          <span>{{ progressDone }} / {{ progressTotal }}</span>
        </div>
        <ProgressBar :value="progressPct" :show-value="false" class="li-progress-bar" />
      </div>

      <div v-if="hasFailedRun" class="li-error" data-testid="legacy-import-error" role="alert">
        <p class="li-error-title">The import stopped before finishing.</p>
        <p v-if="result" class="li-error-counts">
          {{ result.summary.imported }} imported, {{ result.summary.skipped }} skipped
        </p>
        <p v-if="errorRecordLabel" class="li-error-record">{{ errorRecordLabel }}</p>
        <p class="li-error-message">{{ errorMessage }}</p>
        <p class="li-error-note">
          Nothing was flagged — earlier rows stayed in the ledger and a retry resumes from there.
        </p>
        <p v-if="isAccountPinned" class="li-error-note">
          Retry with the same account; rows already imported stay there.
        </p>
      </div>

      <div class="li-actions">
        <Button
          v-if="!showRetry"
          label="Start import"
          icon="pi pi-download"
          data-testid="legacy-import-start"
          :loading="isRunning"
          :disabled="isRunning || activeAccounts.length === 0"
          @click="startImport"
        />
        <Button
          v-else
          label="Retry"
          icon="pi pi-refresh"
          data-testid="legacy-import-retry"
          :loading="isRunning"
          :disabled="isRunning"
          @click="startImport"
        />
        <Button
          label="Not now"
          severity="secondary"
          text
          data-testid="legacy-import-dismiss"
          :disabled="isRunning"
          @click="dismiss"
        />
      </div>
    </template>

    <template v-else-if="result">
      <div class="li-summary" data-testid="legacy-import-summary">
        <dl class="li-summary-cells">
          <div class="li-summary-cell">
            <dt>Imported</dt>
            <dd>{{ result.summary.imported }}</dd>
          </div>
          <div class="li-summary-cell">
            <dt>Skipped</dt>
            <dd>{{ result.summary.skipped }}</dd>
          </div>
          <div class="li-summary-cell">
            <dt>Categories created</dt>
            <dd>{{ result.summary.categoriesCreated }}</dd>
          </div>
          <div class="li-summary-cell">
            <dt>Budgets created</dt>
            <dd>{{ result.summary.budgetsCreated }}</dd>
          </div>
          <div class="li-summary-cell">
            <dt>Failures</dt>
            <dd>{{ result.summary.failures.length }}</dd>
          </div>
        </dl>
        <p class="li-summary-note">
          <template v-if="result.summary.failures.length > 0">
            {{ result.summary.failures.length }} old row(s) could not be imported — they are
            listed below.
          </template>
          <template v-else>
            Your old expenses are now part of your ledger. This import runs once.
          </template>
        </p>
        <ul
          v-if="result.summary.failures.length > 0"
          class="li-failures"
          data-testid="legacy-import-failures"
        >
          <li v-for="failure in listedFailures" :key="failure.legacyId" class="li-failure">
            <span class="li-failure-desc">{{ failure.description || failure.legacyId }}</span>
            <span class="li-failure-message">{{ failure.message }}</span>
          </li>
        </ul>
      </div>

      <div class="li-actions">
        <Button label="Done" data-testid="legacy-import-done" @click="dismiss" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.legacy-import {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: 1rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.li-head {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  min-width: 0;
}

.li-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 0.625rem;
  color: var(--p-primary-color, #e89820);
  background: color-mix(in srgb, var(--p-primary-color, #e89820) 14%, transparent);
}

.li-heading {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.li-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.li-copy {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.5;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.li-field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}

.li-label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.li-select {
  width: 100%;
  min-width: 0;
}

.li-hint {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.li-hint strong {
  color: var(--color-typo-heading);
  font-weight: 700;
}

.li-note {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  min-width: 0;
}

.li-hint-warning {
  color: var(--color-status-warning, #b45309);
}

.li-progress {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}

.li-progress-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.li-progress-bar {
  height: 8px;
}

.li-error {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid color-mix(in srgb, var(--color-status-error) 40%, transparent);
  border-radius: 0.625rem;
  background: color-mix(in srgb, var(--color-status-error) 8%, transparent);
  min-width: 0;
}

.li-error-title {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 700;
  color: var(--color-typo-heading);
}

.li-error-record {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-body);
  overflow-wrap: anywhere;
}

.li-error-counts {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-body);
}

.li-error-message,
.li-error-note {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.li-error-note {
  font-style: italic;
}

.li-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
}

.li-actions :deep(.p-button) {
  min-height: 44px;
  flex: 1 1 auto;
}

.li-summary {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}

.li-summary-cells {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem 0.75rem;
  margin: 0;
}

.li-summary-cell {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.li-summary-cell dt {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.li-summary-cell dd {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.li-summary-note {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--color-typo-muted);
}

.li-failures {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  margin: 0;
  padding: 0;
  list-style: none;
  min-width: 0;
}

.li-failure {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.5rem;
  font-size: 0.8125rem;
  line-height: 1.5;
  min-width: 0;
}

.li-failure-desc {
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.li-failure-message {
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

@media (min-width: 640px) {
  .li-actions :deep(.p-button) {
    flex: 0 0 auto;
  }

  .li-summary-cells {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
