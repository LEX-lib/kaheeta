<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { ClientResponseError } from 'pocketbase'
import { pb } from '@/lib/pocketbase'
import { mapToUpdateFinanceTransaction } from '@/lib/pocketbase/financeTransactionMapper'
import { useToast } from '@/composables/useToast'
import { useMobileEnv } from '@/composables/useMobileEnv'
import { parseAmountToMinor } from '@/lib/finance/money'
import { transactionSchema } from '@/lib/finance/transactionSchema'
import { compressToWebP } from '@/lib/wallecx/compressToWebP'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type {
  FinanceTransaction,
  TransactionSource,
  TransactionType,
} from '@/types/finance/transactions/types'
import BaseMobileDialog from '@/components/wallecx/BaseMobileDialog.vue'

const props = defineProps<{
  accounts: FinanceAccount[]
  categories: FinanceCategory[]
}>()

const visible = defineModel('visible', { type: Boolean, default: false, required: true })
const record = defineModel<FinanceTransaction | null>('record', { default: null })

const emit = defineEmits<{
  created: [record: FinanceTransaction]
  updated: [record: FinanceTransaction]
  'category-created': [category: FinanceCategory]
}>()

const toast = useToast()
const { isMobile } = useMobileEnv()

const baseDialogRef = ref<InstanceType<typeof BaseMobileDialog> | null>(null)
const isSaving = ref(false)
const isCreatingCategory = ref(false)

const isEditMode = computed(() => record.value !== null)
const dialogHeader = computed(() => (isEditMode.value ? 'Edit transaction' : 'Add transaction'))

// --- Form state -------------------------------------------------------------

const type = ref<TransactionType>('expense')
const accountId = ref('')
const transferAccountId = ref('')
const amountInput = ref('')
const categoryName = ref('')
const transactionDate = ref<Date>(new Date())
const description = ref('')
const notes = ref('')

const pendingFile = ref<File | null>(null)
const receiptToken = ref('')

const showNewCategory = ref(false)
const newCategoryName = ref('')

const TYPE_OPTIONS: Array<{ value: TransactionType; label: string }> = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
]

const activeAccounts = computed(() => props.accounts.filter((account) => !account.archived))

const accountOptions = computed(() => {
  const options = activeAccounts.value.map((account) => ({
    value: account.id,
    label: `${account.name} · ${account.currency || 'PHP'}`,
  }))
  // Editing a transaction whose account was archived afterwards must still show
  // that account — otherwise the field looks empty on open.
  const current = record.value
  if (current) {
    const original = props.accounts.find((account) => account.id === current.account)
    if (original && !options.some((option) => option.value === original.id)) {
      options.unshift({
        value: original.id,
        label: `${original.name} · ${original.currency || 'PHP'} (archived)`,
      })
    }
  }
  return options
})

const selectedAccount = computed(
  () => props.accounts.find((account) => account.id === accountId.value) ?? null,
)

const currency = computed(() => selectedAccount.value?.currency || 'PHP')

const isTransfer = computed(() => type.value === 'transfer')

/** Transfers stay inside one currency and can never target the source account. */
const transferOptions = computed(() => {
  const options = activeAccounts.value
    .filter(
      (account) =>
        account.id !== accountId.value && (account.currency || 'PHP') === currency.value,
    )
    .map((account) => ({
      value: account.id,
      label: `${account.name} · ${account.currency || 'PHP'}`,
    }))

  // Keep an archived destination selectable when editing an old transfer.
  if (transferAccountId.value && !options.some((option) => option.value === transferAccountId.value)) {
    const original = props.accounts.find((account) => account.id === transferAccountId.value)
    if (original && (original.currency || 'PHP') === currency.value) {
      options.push({
        value: original.id,
        label: `${original.name} · ${original.currency || 'PHP'} (archived)`,
      })
    }
  }
  return options
})

const hasAccounts = computed(() => activeAccounts.value.length > 0)

const amountLabel = computed(() => {
  if (type.value === 'income') return 'Amount received'
  if (type.value === 'transfer') return 'Amount transferred'
  return 'Amount spent'
})

const categoryKind = computed<'expense' | 'income'>(() =>
  type.value === 'income' ? 'income' : 'expense',
)

const categoryOptions = computed(() => {
  const names = props.categories
    .filter((category) => category.kind === categoryKind.value)
    .map((category) => category.name)
  // Keep a legacy / archived value selectable so editing never silently drops it.
  if (categoryName.value && !names.includes(categoryName.value)) names.push(categoryName.value)
  return [...new Set(names)]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ value: name, label: name }))
})

// --- Errors -----------------------------------------------------------------

const typeError = ref('')
const accountError = ref('')
const transferAccountError = ref('')
const amountError = ref('')
const categoryError = ref('')
const dateError = ref('')
const descriptionError = ref('')
const notesError = ref('')

function clearErrors(): void {
  typeError.value = ''
  accountError.value = ''
  transferAccountError.value = ''
  amountError.value = ''
  categoryError.value = ''
  dateError.value = ''
  descriptionError.value = ''
  notesError.value = ''
}

/** Move focus to the first field with an inline error after a failed submit. */
function focusFirstInvalid(): void {
  const fields: Array<[string, string]> = [
    [typeError.value, 'tx-type'],
    [accountError.value, 'tx-account'],
    [transferAccountError.value, 'tx-transfer-account'],
    [amountError.value, 'tx-amount'],
    [categoryError.value, 'tx-category'],
    [dateError.value, 'tx-date'],
    [descriptionError.value, 'tx-description'],
    [notesError.value, 'tx-notes'],
  ]
  const first = fields.find(([message]) => message !== '')
  if (!first) return
  const id = first[1]
  void nextTick(() => {
    const target = document.getElementById(id)
    if (id === 'tx-type') {
      target?.querySelector<HTMLButtonElement>('button')?.focus()
    } else {
      target?.focus()
    }
  })
}

/** Surface PocketBase per-field 400s instead of one generic toast. */
function applyServerFieldErrors(err: unknown): boolean {
  if (!(err instanceof ClientResponseError) || err.status !== 400) return false
  const data = err.response?.data as Record<string, { message?: string }> | undefined
  if (!data) return false

  let applied = false
  const set = (key: string, assign: (message: string) => void): void => {
    const message = data[key]?.message
    if (!message) return
    assign(message)
    applied = true
  }

  set('type', (message) => (typeError.value = message))
  set('account', (message) => (accountError.value = message))
  set('transfer_account', (message) => (transferAccountError.value = message))
  set('amount', (message) => (amountError.value = message))
  set('category', (message) => (categoryError.value = message))
  set('transaction_date', (message) => (dateError.value = message))
  set('description', (message) => (descriptionError.value = message))
  set('notes', (message) => (notesError.value = message))

  if (applied) focusFirstInvalid()
  return applied
}

// --- Populate / dirty tracking ---------------------------------------------

interface TransactionSnapshot {
  type: TransactionType
  accountId: string
  transferAccountId: string
  amount: string
  category: string
  dateKey: string
  description: string
  notes: string
}

const snapshot = ref<TransactionSnapshot | null>(null)
// Generated once per create attempt so retries after a timeout/500 reuse the
// same idempotency key instead of creating duplicate rows.
const draftClientId = ref('')

function minorToInput(minor: number): string {
  const value = Number.isFinite(minor) ? minor : 0
  return (Math.abs(value) / 100).toFixed(2)
}

function populateForm(rec: FinanceTransaction | null): void {
  if (rec) {
    type.value = rec.type
    accountId.value = rec.account
    transferAccountId.value = rec.transfer_account ?? ''
    amountInput.value = minorToInput(rec.amount)
    categoryName.value = rec.category ?? ''
    const parsedDate = dayjs(rec.transaction_date)
    transactionDate.value = parsedDate.isValid() ? parsedDate.toDate() : new Date()
    description.value = rec.description
    notes.value = rec.notes ?? ''
  } else {
    type.value = 'expense'
    accountId.value = activeAccounts.value[0]?.id ?? ''
    transferAccountId.value = ''
    amountInput.value = ''
    categoryName.value = ''
    transactionDate.value = new Date()
    description.value = ''
    notes.value = ''
    draftClientId.value = crypto.randomUUID()
  }
  pendingFile.value = null
  showNewCategory.value = false
  newCategoryName.value = ''
}

watch(
  () => record.value,
  (rec) => {
    populateForm(rec)
    clearErrors()
  },
  { immediate: true },
)

watch(visible, async (isOpen) => {
  if (!isOpen) {
    pendingFile.value = null
    isSaving.value = false
    isCreatingCategory.value = false
    receiptToken.value = ''
    showNewCategory.value = false
    newCategoryName.value = ''
    return
  }

  populateForm(record.value)
  clearErrors()
  snapshot.value = {
    type: type.value,
    accountId: accountId.value,
    transferAccountId: transferAccountId.value,
    amount: amountInput.value,
    category: categoryName.value,
    dateKey: dayjs(transactionDate.value).format('YYYY-MM-DD'),
    description: description.value,
    notes: notes.value,
  }

  // Protected receipt files need a short-lived token to render a thumbnail.
  if (record.value?.receipt) {
    try {
      receiptToken.value = await pb.files.getToken()
    } catch (e: unknown) {
      receiptToken.value = ''
      console.error('ManageTransaction: getToken failed', e)
    }
  }
})

// Default to the first account once the parent's account list arrives.
watch(activeAccounts, (list) => {
  if (accountId.value || list.length === 0) return
  accountId.value = list[0]?.id ?? ''
  // The auto-selected default is not a user edit — keep the dirty snapshot in
  // sync so opening the dialog before accounts load doesn't look dirty.
  if (snapshot.value && snapshot.value.accountId === '') {
    snapshot.value.accountId = accountId.value
  }
})

const isDirty = computed<boolean>(() => {
  const initial = snapshot.value
  if (!initial) return false
  return (
    type.value !== initial.type ||
    accountId.value !== initial.accountId ||
    transferAccountId.value !== initial.transferAccountId ||
    amountInput.value !== initial.amount ||
    categoryName.value !== initial.category ||
    dayjs(transactionDate.value).format('YYYY-MM-DD') !== initial.dateKey ||
    description.value !== initial.description ||
    notes.value !== initial.notes ||
    pendingFile.value !== null
  )
})

// --- Field handlers ---------------------------------------------------------

function setType(value: TransactionType): void {
  if (value !== 'expense' && value !== 'income' && value !== 'transfer') return
  if (value === type.value) return
  type.value = value
  if (value === 'transfer') {
    categoryName.value = ''
    showNewCategory.value = false
    categoryError.value = ''
  } else {
    transferAccountId.value = ''
    transferAccountError.value = ''
  }
  // A category from the previous kind is no longer offered — clear it.
  const stillValid = props.categories.some(
    (category) => category.name === categoryName.value && category.kind === categoryKind.value,
  )
  if (value !== 'transfer' && categoryName.value && !stillValid) categoryName.value = ''
}

function setAccount(value: string | null): void {
  accountId.value = typeof value === 'string' ? value : ''
  accountError.value = ''
  // The destination must stay in the same currency as the new source account.
  if (transferAccountId.value) {
    const stillValid = transferOptions.value.some(
      (option) => option.value === transferAccountId.value,
    )
    if (!stillValid) transferAccountId.value = ''
  }
}

function setTransferAccount(value: string | null): void {
  transferAccountId.value = typeof value === 'string' ? value : ''
  transferAccountError.value = ''
}

function setCategory(value: string | null): void {
  categoryName.value = typeof value === 'string' ? value : ''
  categoryError.value = ''
}

function onCancel(): void {
  baseDialogRef.value?.closeWithoutGuard()
}

// --- Receipt ----------------------------------------------------------------

const receiptThumbnailUrl = computed(() => {
  const rec = record.value
  if (!rec?.receipt) return null
  if (rec.receipt.toLowerCase().endsWith('.pdf')) return null
  // `receipt` is a protected file: without a token the URL would 404.
  if (!receiptToken.value) return null
  return pb.files.getURL(rec, rec.receipt, { token: receiptToken.value })
})

const hasExistingPdf = computed(
  () =>
    isEditMode.value &&
    !!record.value?.receipt &&
    record.value.receipt.toLowerCase().endsWith('.pdf'),
)

async function onFileSelect(event: { files: File[] }): Promise<void> {
  const file = event.files[0]
  if (!file) return

  if (file.size > 10 * 1024 * 1024) {
    toast.fileTooLarge()
    return
  }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  if (!allowedTypes.includes(file.type)) {
    toast.fileTypeUnsupported('JPEG, PNG, WebP, or PDF')
    return
  }

  if (file.type === 'application/pdf') {
    pendingFile.value = file
    return
  }

  // Image: canvas EXIF strip, then WebP compression.
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D unavailable')
    const img = await createImageBitmap(file)
    canvas.width = img.width
    canvas.height = img.height
    ctx.drawImage(img, 0, 0)
    const strippedBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Canvas toBlob failed'))),
        file.type,
      ),
    )
    const strippedFile = new File([strippedBlob], file.name, { type: file.type })
    pendingFile.value = await compressToWebP(strippedFile)
    toast.locationDataRemoved()
  } catch {
    toast.imageProcessFailed()
    pendingFile.value = null
  }
}

async function onRawFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  await onFileSelect({ files: [file] })
}

// --- Inline category creation ----------------------------------------------

async function addCategory(): Promise<void> {
  categoryError.value = ''
  const name = newCategoryName.value.trim()
  if (!name) {
    categoryError.value = 'Enter a category name.'
    return
  }
  if (name.length > 60) {
    categoryError.value = 'Keep the category name under 60 characters.'
    return
  }
  if (type.value === 'transfer') return

  const userId = pb.authStore.record?.id
  if (!userId) {
    toast.sessionExpired()
    return
  }

  isCreatingCategory.value = true
  try {
    const created = await pb.collection('kaheeta_categories').create<FinanceCategory>(
      {
        user: userId,
        name,
        kind: categoryKind.value,
        archived: false,
      },
      { requestKey: 'categories-create' },
    )
    emit('category-created', created)
    categoryName.value = created.name
    newCategoryName.value = ''
    showNewCategory.value = false
    toast.success('Category added.')
  } catch (e: unknown) {
    if (e instanceof ClientResponseError && e.status === 400) {
      categoryError.value = 'That category already exists.'
    } else {
      toast.error('Failed to add category. Please try again.')
    }
    console.error('ManageTransaction: create category failed', e)
  } finally {
    isCreatingCategory.value = false
  }
}

// --- Save -------------------------------------------------------------------

function transactionFormData(
  writable: ReturnType<typeof mapToUpdateFinanceTransaction>,
): FormData {
  const formData = new FormData()
  formData.append('account', writable.account)
  formData.append('transfer_account', writable.transfer_account)
  formData.append('type', writable.type)
  formData.append('amount', String(writable.amount))
  formData.append('currency', writable.currency)
  formData.append('category', writable.category)
  formData.append('description', writable.description)
  formData.append('notes', writable.notes)
  formData.append('transaction_date', writable.transaction_date)
  formData.append('source', writable.source)
  formData.append('client_id', writable.client_id)
  formData.append('legacy_id', writable.legacy_id)
  formData.append('deleted_at', writable.deleted_at)
  return formData
}

async function onSubmit(): Promise<void> {
  if (isSaving.value) return
  clearErrors()

  const userId = pb.authStore.record?.id
  if (!userId) {
    toast.sessionExpired()
    return
  }

  const amountMinor = parseAmountToMinor(amountInput.value)
  if (amountMinor === null) amountError.value = 'Enter a valid amount.'

  const account = props.accounts.find((item) => item.id === accountId.value)
  if (!account || account.user !== userId) {
    accountError.value = 'Choose one of your accounts.'
  }

  if (isTransfer.value) {
    const destination = props.accounts.find((item) => item.id === transferAccountId.value)
    if (!transferAccountId.value) {
      transferAccountError.value = 'Choose a destination account.'
    } else if (transferAccountId.value === accountId.value) {
      transferAccountError.value = 'Choose a different destination account.'
    } else if (!destination || destination.user !== userId) {
      transferAccountError.value = 'Choose one of your accounts.'
    } else if ((destination.currency || 'PHP') !== (account?.currency || 'PHP')) {
      transferAccountError.value = `Transfers must stay in ${account?.currency || 'PHP'}.`
    }
  }

  if (amountError.value || accountError.value || transferAccountError.value) {
    focusFirstInvalid()
    return
  }

  const source: TransactionSource = record.value?.source ?? 'manual'
  const clientId = record.value?.client_id || draftClientId.value || crypto.randomUUID()

  const result = transactionSchema.safeParse({
    type: type.value,
    account: accountId.value,
    transfer_account: isTransfer.value ? transferAccountId.value || undefined : undefined,
    amount: amountMinor ?? 0,
    currency: account?.currency || 'PHP',
    category: isTransfer.value ? undefined : categoryName.value.trim() || undefined,
    description: description.value,
    notes: notes.value || undefined,
    transaction_date: dayjs(transactionDate.value).format('YYYY-MM-DD'),
    source,
    client_id: clientId,
  })

  if (!result.success) {
    const fieldErrors = result.error.flatten().fieldErrors
    typeError.value = fieldErrors.type?.[0] ?? ''
    accountError.value = accountError.value || fieldErrors.account?.[0] || ''
    transferAccountError.value =
      transferAccountError.value || fieldErrors.transfer_account?.[0] || ''
    amountError.value = amountError.value || fieldErrors.amount?.[0] || ''
    categoryError.value = fieldErrors.category?.[0] ?? ''
    dateError.value = fieldErrors.transaction_date?.[0] ?? ''
    descriptionError.value = fieldErrors.description?.[0] ?? ''
    notesError.value = fieldErrors.notes?.[0] ?? ''
  }

  if (!result.success || amountMinor === null) {
    focusFirstInvalid()
    return
  }

  // The mapper strips read-only PocketBase fields, so a placeholder record is
  // enough for the create path (only writable fields survive the mapping).
  const baseRecord: FinanceTransaction = record.value ?? {
    id: '',
    collectionId: 'kaheeta_transactions',
    collectionName: 'kaheeta_transactions',
    created: '',
    updated: '',
    user: userId,
    account: '',
    type: 'expense',
    amount: 0,
    currency: 'PHP',
    description: '',
    transaction_date: '',
    source: 'manual',
    client_id: '',
  }

  const writable = mapToUpdateFinanceTransaction({
    ...baseRecord,
    account: result.data.account,
    transfer_account: result.data.type === 'transfer' ? result.data.transfer_account : undefined,
    type: result.data.type,
    amount: result.data.amount,
    currency: result.data.currency,
    category: result.data.category,
    description: result.data.description,
    notes: result.data.notes,
    transaction_date: result.data.transaction_date,
    source: result.data.source,
    client_id: result.data.client_id,
  })

  isSaving.value = true
  try {
    if (record.value) {
      if (pendingFile.value) {
        const formData = transactionFormData(writable)
        formData.append('receipt', pendingFile.value)
        const updated = await pb.collection('kaheeta_transactions').update<FinanceTransaction>(
          record.value.id,
          formData,
          { requestKey: 'transactions-update' },
        )
        emit('updated', updated)
      } else {
        const updated = await pb.collection('kaheeta_transactions').update<FinanceTransaction>(
          record.value.id,
          writable,
          { requestKey: 'transactions-update' },
        )
        emit('updated', updated)
      }
      toast.success('Transaction updated.')
    } else if (pendingFile.value) {
      const formData = transactionFormData(writable)
      formData.append('user', userId)
      formData.append('receipt', pendingFile.value)
      const created = await pb.collection('kaheeta_transactions').create<FinanceTransaction>(
        formData,
        { requestKey: 'transactions-create' },
      )
      emit('created', created)
      toast.success('Transaction added.')
    } else {
      // No attachment: send JSON so PocketBase doesn't parse a multipart body.
      const created = await pb.collection('kaheeta_transactions').create<FinanceTransaction>(
        { ...writable, user: userId },
        { requestKey: 'transactions-create' },
      )
      emit('created', created)
      toast.success('Transaction added.')
    }

    pendingFile.value = null
    baseDialogRef.value?.closeWithoutGuard()
  } catch (e: unknown) {
    if (!applyServerFieldErrors(e)) {
      toast.error('Failed to save transaction. Please try again.')
    } else {
      toast.error('Please fix the highlighted fields.')
    }
    console.error('ManageTransaction: save failed', e)
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <BaseMobileDialog
    ref="baseDialogRef"
    v-model:visible="visible"
    :title="dialogHeader"
    :is-dirty="isDirty"
    :is-saving="isSaving"
  >
    <form id="manage-transaction-form" class="space-y-4" @submit.prevent="onSubmit">
      <Message v-if="!hasAccounts" severity="warn" size="small" variant="simple">
        Add an account before recording transactions.
      </Message>

      <!-- Type -->
      <div class="flex flex-col gap-1">
        <span class="text-sm" style="color: var(--color-typo-heading)">Type *</span>
        <SelectButton
          id="tx-type"
          :model-value="type"
          :options="TYPE_OPTIONS"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          :disabled="isSaving"
          aria-label="Transaction type"
          @update:model-value="setType"
        />
        <Message v-if="typeError" severity="error" size="small" variant="simple">
          {{ typeError }}
        </Message>
      </div>

      <!-- Account -->
      <div class="flex flex-col gap-1">
        <label for="tx-account" class="text-sm" style="color: var(--color-typo-heading)">
          {{ isTransfer ? 'From account' : 'Account' }} *
        </label>
        <Select
          input-id="tx-account"
          :model-value="accountId"
          :options="accountOptions"
          option-label="label"
          option-value="value"
          fluid
          :disabled="isSaving || !hasAccounts"
          placeholder="Select an account"
          :invalid="Boolean(accountError)"
          :pt="{
            label: { 'aria-describedby': accountError ? 'tx-account-error' : undefined },
          }"
          @update:model-value="setAccount"
        />
        <Message v-if="accountError" id="tx-account-error" severity="error" size="small" variant="simple">
          {{ accountError }}
        </Message>
      </div>

      <!-- Transfer destination -->
      <div v-if="isTransfer" class="flex flex-col gap-1">
        <label for="tx-transfer-account" class="text-sm" style="color: var(--color-typo-heading)">
          To account *
        </label>
        <Select
          input-id="tx-transfer-account"
          :model-value="transferAccountId"
          :options="transferOptions"
          option-label="label"
          option-value="value"
          fluid
          :disabled="isSaving || transferOptions.length === 0"
          :placeholder="
            transferOptions.length === 0 ? `No other ${currency} accounts` : 'Select a destination'
          "
          :invalid="Boolean(transferAccountError)"
          :pt="{
            label: {
              'aria-describedby': transferAccountError ? 'tx-transfer-account-error' : undefined,
            },
          }"
          @update:model-value="setTransferAccount"
        />
        <p v-if="transferOptions.length === 0" class="text-xs" style="color: var(--color-typo-muted)">
          Transfers only move money between accounts in the same currency ({{ currency }}). Add
          another {{ currency }} account to continue.
        </p>
        <Message
          v-if="transferAccountError"
          id="tx-transfer-account-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ transferAccountError }}
        </Message>
      </div>

      <!-- Amount -->
      <div class="flex flex-col gap-1">
        <label for="tx-amount" class="text-sm" style="color: var(--color-typo-heading)">
          {{ amountLabel }} *
        </label>
        <div class="flex items-center gap-2">
          <span class="text-sm font-medium" style="color: var(--color-typo-body)">
            {{ currency }}
          </span>
          <InputText
            id="tx-amount"
            v-model="amountInput"
            fluid
            inputmode="decimal"
            :disabled="isSaving"
            autocomplete="off"
            placeholder="0.00"
            enterkeyhint="next"
            :aria-invalid="amountError ? 'true' : undefined"
            :aria-describedby="amountError ? 'tx-amount-error' : undefined"
          />
        </div>
        <Message v-if="amountError" id="tx-amount-error" severity="error" size="small" variant="simple">
          {{ amountError }}
        </Message>
      </div>

      <!-- Category (expense / income only) -->
      <div v-if="!isTransfer" class="flex flex-col gap-1">
        <div class="flex items-center justify-between gap-2">
          <label for="tx-category" class="text-sm" style="color: var(--color-typo-heading)">
            Category
            <span class="text-xs" style="color: var(--color-typo-muted)">(optional)</span>
          </label>
          <Button
            v-if="!showNewCategory"
            label="New"
            icon="pi pi-plus"
            size="small"
            severity="secondary"
            text
            type="button"
            class="min-h-[44px]"
            :disabled="isSaving"
            @click="showNewCategory = true"
          />
        </div>

        <Select
          v-if="!showNewCategory"
          input-id="tx-category"
          :model-value="categoryName"
          :options="categoryOptions"
          option-label="label"
          option-value="value"
          fluid
          show-clear
          :disabled="isSaving"
          placeholder="Select a category"
          :invalid="Boolean(categoryError)"
          :pt="{
            label: { 'aria-describedby': categoryError ? 'tx-category-error' : undefined },
          }"
          @update:model-value="setCategory"
        />

        <div v-else class="flex flex-wrap items-center gap-2">
          <InputText
            id="tx-category"
            v-model="newCategoryName"
            class="flex-1 min-w-0 min-h-[44px]"
            :maxlength="60"
            :disabled="isSaving || isCreatingCategory"
            autocomplete="off"
            placeholder="New category name"
            enterkeyhint="done"
            @keydown.enter.prevent="addCategory"
          />
          <Button
            label="Add"
            icon="pi pi-check"
            size="small"
            type="button"
            class="min-h-[44px]"
            :loading="isCreatingCategory"
            :disabled="isSaving || isCreatingCategory"
            @click="addCategory"
          />
          <Button
            label="Cancel"
            severity="secondary"
            text
            size="small"
            type="button"
            class="min-h-[44px]"
            :disabled="isCreatingCategory"
            @click="showNewCategory = false; newCategoryName = ''; categoryError = ''"
          />
        </div>

        <Message v-if="categoryError" id="tx-category-error" severity="error" size="small" variant="simple">
          {{ categoryError }}
        </Message>
      </div>

      <!-- Date -->
      <div class="flex flex-col gap-1">
        <label for="tx-date" class="text-sm" style="color: var(--color-typo-heading)">
          Date *
        </label>
        <DatePicker
          input-id="tx-date"
          v-model="transactionDate"
          fluid
          date-format="dd M yy"
          :disabled="isSaving"
          :invalid="Boolean(dateError)"
        />
        <Message v-if="dateError" id="tx-date-error" severity="error" size="small" variant="simple">
          {{ dateError }}
        </Message>
      </div>

      <!-- Description -->
      <div class="flex flex-col gap-1">
        <label for="tx-description" class="text-sm" style="color: var(--color-typo-heading)">
          Description *
        </label>
        <InputText
          id="tx-description"
          v-model="description"
          fluid
          :maxlength="120"
          :disabled="isSaving"
          inputmode="text"
          enterkeyhint="next"
          autocomplete="off"
          :aria-invalid="descriptionError ? 'true' : undefined"
          :aria-describedby="descriptionError ? 'tx-description-error' : undefined"
        />
        <div class="flex justify-end">
          <span class="text-xs" aria-live="polite" style="color: var(--color-typo-muted)">
            {{ description.length }}/120
          </span>
        </div>
        <Message
          v-if="descriptionError"
          id="tx-description-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ descriptionError }}
        </Message>
      </div>

      <!-- Notes -->
      <div class="flex flex-col gap-1">
        <label for="tx-notes" class="text-sm" style="color: var(--color-typo-heading)">
          Notes
          <span class="text-xs" style="color: var(--color-typo-muted)">(optional)</span>
        </label>
        <Textarea
          id="tx-notes"
          v-model="notes"
          fluid
          :rows="3"
          :auto-resize="false"
          :disabled="isSaving"
          inputmode="text"
          enterkeyhint="done"
          autocomplete="off"
          :aria-invalid="notesError ? 'true' : undefined"
          :aria-describedby="notesError ? 'tx-notes-error' : undefined"
        />
        <Message v-if="notesError" id="tx-notes-error" severity="error" size="small" variant="simple">
          {{ notesError }}
        </Message>
      </div>

      <!-- Receipt -->
      <div class="flex flex-col gap-1">
        <span class="text-sm" style="color: var(--color-typo-heading)">Receipt</span>

        <template v-if="isEditMode && record?.receipt">
          <img
            v-if="receiptThumbnailUrl"
            :src="receiptThumbnailUrl"
            class="w-24 h-24 object-cover rounded"
            alt="Current receipt"
          />
          <div
            v-else-if="hasExistingPdf"
            class="w-24 h-24 flex items-center justify-center border rounded"
          >
            <i class="pi pi-file-pdf text-3xl" aria-label="Receipt (PDF)"></i>
          </div>
          <p class="text-sm" style="color: var(--color-typo-muted)">
            Current receipt — select a new file to replace it
          </p>
        </template>

        <template v-if="isMobile">
          <div class="flex gap-2">
            <label
              class="p-button p-button-outlined p-button-secondary p-button-sm min-h-[44px] cursor-pointer flex items-center gap-2 flex-1"
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                class="hidden"
                :disabled="isSaving"
                @change="onRawFileChange"
              />
              <i class="pi pi-camera" aria-hidden="true"></i>
              Take photo
            </label>
            <label
              class="p-button p-button-outlined p-button-secondary p-button-sm min-h-[44px] cursor-pointer flex items-center gap-2 flex-1"
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                class="hidden"
                :disabled="isSaving"
                @change="onRawFileChange"
              />
              <i class="pi pi-images" aria-hidden="true"></i>
              Choose file
            </label>
          </div>
        </template>

        <FileUpload
          v-else
          mode="basic"
          :auto="false"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          :choose-label="isEditMode && record?.receipt ? 'Replace file' : 'Choose File'"
          :disabled="isSaving"
          @select="onFileSelect"
        />

        <p v-if="pendingFile" class="text-sm" style="color: var(--color-typo-muted)">
          {{ pendingFile.name }} selected
        </p>
      </div>
    </form>

    <template #actions>
      <div class="flex gap-2">
        <Button
          type="button"
          label="Cancel"
          severity="secondary"
          fluid
          :disabled="isSaving"
          @click="onCancel"
        />
        <Button
          type="submit"
          form="manage-transaction-form"
          :label="isEditMode ? 'Save Changes' : 'Add Transaction'"
          fluid
          :loading="isSaving"
          :disabled="isSaving || !hasAccounts"
        />
      </div>
    </template>
  </BaseMobileDialog>
</template>
