<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ClientResponseError } from 'pocketbase'
import { pb } from '@/lib/pocketbase'
import { mapToUpdateFinanceAccount } from '@/lib/pocketbase/financeAccountMapper'
import { useToast } from '@/composables/useToast'
import { parseAmountToMinor, signedMinorForInput } from '@/lib/finance/money'
import {
  ACCOUNT_ICON_OPTIONS,
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  accountSchema,
} from '@/lib/finance/accountSchema'
import type { AccountType, FinanceAccount } from '@/types/finance/accounts/types'
import BaseMobileDialog from '@/components/wallecx/BaseMobileDialog.vue'

const props = withDefaults(
  defineProps<{
    /** Sort order assigned to a new account (max existing + 1). */
    nextSortOrder?: number
    /** Lock type/currency once transactions reference the account. */
    hasTransactions?: boolean
  }>(),
  { nextSortOrder: 0, hasTransactions: false },
)

const toast = useToast()

const visible = defineModel('visible', { type: Boolean, default: false, required: true })
const record = defineModel<FinanceAccount | null>('record', { default: null })

const emit = defineEmits<{
  created: [record: FinanceAccount]
  updated: [record: FinanceAccount]
}>()

const baseDialogRef = ref<InstanceType<typeof BaseMobileDialog> | null>(null)
const isSaving = ref(false)

const isEditMode = computed(() => record.value !== null)
const structuralLock = computed(() => isEditMode.value && props.hasTransactions)
const dialogHeader = computed(() => (isEditMode.value ? 'Edit account' : 'Add account'))

// Form state
const name = ref('')
const accountType = ref<AccountType>('cash')
const currency = ref('PHP')
const openingBalance = ref('')
const creditLimit = ref('')
const color = ref('')
const icon = ref('')

const typeOptions = ACCOUNT_TYPES.map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABELS[type],
}))
const iconOptions = [...ACCOUNT_ICON_OPTIONS]

const isCredit = computed(() => accountType.value === 'credit')
const openingBalanceLabel = computed(() => (isCredit.value ? 'Amount owed' : 'Opening balance'))

// Field errors
const nameError = ref('')
const typeError = ref('')
const currencyError = ref('')
const openingBalanceError = ref('')
const creditLimitError = ref('')
const colorError = ref('')
const iconError = ref('')

interface AccountSnapshot {
  name: string
  type: AccountType
  currency: string
  openingBalance: string
  creditLimit: string
  color: string
  icon: string
}

const snapshot = ref<AccountSnapshot | null>(null)

function clearErrors(): void {
  nameError.value = ''
  typeError.value = ''
  currencyError.value = ''
  openingBalanceError.value = ''
  creditLimitError.value = ''
  colorError.value = ''
  iconError.value = ''
}

function minorToInput(minor: number, type: AccountType): string {
  // Credit accounts display the amount owed as a positive input; every other
  // type keeps its sign so a negative asset balance round-trips unchanged.
  const value = type === 'credit' ? Math.abs(minor) : minor
  return (value / 100).toFixed(2)
}

/** Load the form from a record (or reset it for a new account). */
function populateForm(rec: FinanceAccount | null): void {
  if (rec) {
    name.value = rec.name
    accountType.value = rec.type
    currency.value = (rec.currency || 'PHP').toUpperCase()
    openingBalance.value = minorToInput(rec.opening_balance, rec.type)
    creditLimit.value =
      rec.credit_limit === undefined || rec.credit_limit === null || rec.credit_limit <= 0
        ? ''
        : minorToInput(rec.credit_limit, 'cash')
    color.value = rec.color ?? ''
    icon.value = rec.icon ?? ''
  } else {
    name.value = ''
    accountType.value = 'cash'
    currency.value = 'PHP'
    // Seeded at zero rather than left blank: the field is labelled required and
    // shows a "0.00" placeholder, so an empty value rejected the most common
    // path — saving a new account that starts at zero.
    openingBalance.value = minorToInput(0, accountType.value)
    creditLimit.value = ''
    color.value = ''
    icon.value = ''
  }
}

// Populate the form whenever the edited record changes (mirrors ManageTransaction).
watch(
  () => record.value,
  (rec) => {
    populateForm(rec)
    clearErrors()
  },
  { immediate: true },
)

// On open: always rebuild from the current record so a previously cancelled
// session never leaks stale input into the next one. Snapshot for dirty tracking.
// On close: reset transient save state.
watch(visible, (isOpen) => {
  if (!isOpen) {
    isSaving.value = false
    clearErrors()
    return
  }
  populateForm(record.value)
  clearErrors()
  snapshot.value = {
    name: name.value,
    type: accountType.value,
    currency: currency.value,
    openingBalance: openingBalance.value,
    creditLimit: creditLimit.value,
    color: color.value,
    icon: icon.value,
  }
})

const isDirty = computed<boolean>(() => {
  if (!snapshot.value) return false
  return (
    name.value !== snapshot.value.name ||
    accountType.value !== snapshot.value.type ||
    currency.value !== snapshot.value.currency ||
    openingBalance.value !== snapshot.value.openingBalance ||
    creditLimit.value !== snapshot.value.creditLimit ||
    color.value !== snapshot.value.color ||
    icon.value !== snapshot.value.icon
  )
})

// Keep the currency code uppercase while typing (schema requires `^[A-Z]{3}$`).
watch(currency, (value) => {
  const upper = value.toUpperCase()
  if (upper !== value) currency.value = upper
})

/**
 * Convert the opening-balance input when the user switches account type.
 *
 * - Entering `credit`: the input is "amount owed", so keep the magnitude.
 * - Leaving `credit`: a debt carries over as a negative asset balance.
 * - Asset → asset: keep the sign untouched.
 */
function onTypeChange(next: AccountType): void {
  const previous = accountType.value
  if (next === previous) return
  accountType.value = next

  const minor = parseAmountToMinor(openingBalance.value)
  if (minor === null) return

  const signed =
    next === 'credit' ? -Math.abs(minor) : previous === 'credit' ? -Math.abs(minor) : minor
  openingBalance.value = minorToInput(signed, next)
}

function onCancel(): void {
  baseDialogRef.value?.closeWithoutGuard()
}

/** Move focus to the first field with an inline error after a failed submit. */
function focusFirstInvalid(): void {
  const fields: Array<[string, string]> = [
    [nameError.value, 'account-name'],
    [typeError.value, 'account-type'],
    [currencyError.value, 'account-currency'],
    [openingBalanceError.value, 'account-opening-balance'],
    [creditLimitError.value, 'account-credit-limit'],
    [colorError.value, 'account-color'],
    [iconError.value, 'account-icon'],
  ]
  const first = fields.find(([message]) => message !== '')
  if (first) {
    const id = first[1]
    void nextTick(() => document.getElementById(id)?.focus())
  }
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

  set('name', (message) => (nameError.value = message))
  set('type', (message) => (typeError.value = message))
  set('currency', (message) => (currencyError.value = message))
  set('opening_balance', (message) => (openingBalanceError.value = message))
  set('credit_limit', (message) => (creditLimitError.value = message))
  set('color', (message) => (colorError.value = message))
  set('icon', (message) => (iconError.value = message))

  if (applied) focusFirstInvalid()
  return applied
}

async function onSubmit(): Promise<void> {
  clearErrors()

  // A blank opening balance means zero (the schema's own default). Only a
  // non-empty value that fails to parse is an error.
  const openingInput = openingBalance.value.trim()
  const openingMinor =
    openingInput === '' ? 0 : signedMinorForInput(openingInput, accountType.value)
  if (openingMinor === null) {
    openingBalanceError.value = 'Enter a valid amount.'
  }

  let creditLimitMinor: number | undefined
  if (isCredit.value && creditLimit.value.trim() !== '') {
    const parsed = parseAmountToMinor(creditLimit.value)
    if (parsed === null || parsed < 0) {
      creditLimitError.value = 'Enter a valid credit limit.'
    } else {
      creditLimitMinor = parsed
    }
  }

  const result = accountSchema.safeParse({
    name: name.value,
    type: accountType.value,
    currency: currency.value,
    opening_balance: openingMinor ?? 0,
    credit_limit: creditLimitMinor,
    color: color.value || undefined,
    icon: icon.value || undefined,
    archived: record.value?.archived ?? false,
    sort_order: record.value?.sort_order ?? props.nextSortOrder,
  })

  if (!result.success) {
    const fieldErrors = result.error.flatten().fieldErrors
    nameError.value = fieldErrors.name?.[0] ?? ''
    typeError.value = fieldErrors.type?.[0] ?? ''
    currencyError.value = fieldErrors.currency?.[0] ?? ''
    openingBalanceError.value = openingBalanceError.value || fieldErrors.opening_balance?.[0] || ''
    creditLimitError.value = creditLimitError.value || fieldErrors.credit_limit?.[0] || ''
    colorError.value = fieldErrors.color?.[0] ?? ''
    iconError.value = fieldErrors.icon?.[0] ?? ''
    focusFirstInvalid()
  }

  // `openingMinor === null` already produced an inline error even though the
  // schema fallback (`0`) would have passed.
  if (!result.success || openingMinor === null) {
    if (openingMinor === null) focusFirstInvalid()
    return
  }

  const userId = pb.authStore.record?.id
  if (!userId) {
    toast.sessionExpired()
    return
  }

  isSaving.value = true
  try {
    // The mapper strips read-only PocketBase fields, so a placeholder record is
    // enough for the create path (only writable fields survive the mapping).
    const baseRecord: FinanceAccount = record.value ?? {
      id: '',
      collectionId: 'kaheeta_accounts',
      collectionName: 'kaheeta_accounts',
      created: '',
      updated: '',
      user: userId,
      name: '',
      type: 'cash',
      currency: 'PHP',
      opening_balance: 0,
      archived: false,
      sort_order: 0,
    }
    const writable = mapToUpdateFinanceAccount({ ...baseRecord, ...result.data })

    if (record.value) {
      const updated = await pb.collection('kaheeta_accounts').update<FinanceAccount>(
        record.value.id,
        writable,
        { requestKey: 'accounts-update' },
      )
      emit('updated', updated)
      toast.success('Account updated.')
    } else {
      const created = await pb.collection('kaheeta_accounts').create<FinanceAccount>(
        { ...writable, user: userId },
        { requestKey: 'accounts-create' },
      )
      emit('created', created)
      toast.success('Account added.')
    }

    baseDialogRef.value?.closeWithoutGuard()
  } catch (e: unknown) {
    if (!applyServerFieldErrors(e)) {
      toast.error('Failed to save account. Please try again.')
    } else {
      toast.error('Please fix the highlighted fields.')
    }
    console.error('ManageAccount: save failed', e)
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
    <form id="manage-account-form" class="space-y-4" @submit.prevent="onSubmit">
      <!-- Name -->
      <div class="flex flex-col gap-1">
        <label for="account-name" class="text-sm" style="color: var(--color-typo-heading)">
          Name *
        </label>
        <InputText
          id="account-name"
          v-model="name"
          fluid
          :maxlength="60"
          :disabled="isSaving"
          autocomplete="off"
          enterkeyhint="next"
          :aria-invalid="nameError ? 'true' : undefined"
          :aria-describedby="nameError ? 'account-name-error' : undefined"
        />
        <Message v-if="nameError" id="account-name-error" severity="error" size="small" variant="simple">
          {{ nameError }}
        </Message>
      </div>

      <!-- Type -->
      <div class="flex flex-col gap-1">
        <label for="account-type" class="text-sm" style="color: var(--color-typo-heading)">
          Type *
        </label>
        <Select
          input-id="account-type"
          :model-value="accountType"
          :options="typeOptions"
          option-label="label"
          option-value="value"
          fluid
          :disabled="isSaving || structuralLock"
          :invalid="Boolean(typeError)"
          :pt="{ label: { 'aria-describedby': typeError ? 'account-type-error' : undefined } }"
          @update:model-value="onTypeChange"
        />
        <Message v-if="typeError" id="account-type-error" severity="error" size="small" variant="simple">
          {{ typeError }}
        </Message>
        <p v-if="structuralLock" class="text-xs" style="color: var(--color-typo-muted)">
          Type and currency are locked once transactions reference this account.
        </p>
      </div>

      <!-- Currency -->
      <div class="flex flex-col gap-1">
        <label for="account-currency" class="text-sm" style="color: var(--color-typo-heading)">
          Currency *
        </label>
        <InputText
          id="account-currency"
          v-model="currency"
          fluid
          maxlength="3"
          :disabled="isSaving || structuralLock"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          placeholder="PHP"
          enterkeyhint="next"
          :aria-invalid="currencyError ? 'true' : undefined"
          :aria-describedby="currencyError ? 'account-currency-error' : undefined"
        />
        <Message v-if="currencyError" id="account-currency-error" severity="error" size="small" variant="simple">
          {{ currencyError }}
        </Message>
      </div>

      <!-- Opening balance / amount owed -->
      <div class="flex flex-col gap-1">
        <label
          for="account-opening-balance"
          class="text-sm"
          style="color: var(--color-typo-heading)"
        >
          {{ openingBalanceLabel }} *
        </label>
        <InputText
          id="account-opening-balance"
          v-model="openingBalance"
          fluid
          inputmode="decimal"
          :disabled="isSaving"
          autocomplete="off"
          placeholder="0.00"
          enterkeyhint="next"
          :aria-invalid="openingBalanceError ? 'true' : undefined"
          :aria-describedby="openingBalanceError ? 'account-opening-balance-error' : undefined"
        />
        <p v-if="isCredit" class="text-xs" style="color: var(--color-typo-muted)">
          Enter the amount you currently owe.
        </p>
        <Message v-if="openingBalanceError" id="account-opening-balance-error" severity="error" size="small" variant="simple">
          {{ openingBalanceError }}
        </Message>
      </div>

      <!-- Credit limit (credit cards only) -->
      <div v-if="isCredit" class="flex flex-col gap-1">
        <label for="account-credit-limit" class="text-sm" style="color: var(--color-typo-heading)">
          Credit limit
          <span class="text-xs" style="color: var(--color-typo-muted)">(optional)</span>
        </label>
        <InputText
          id="account-credit-limit"
          v-model="creditLimit"
          fluid
          inputmode="decimal"
          :disabled="isSaving"
          autocomplete="off"
          placeholder="0.00"
          enterkeyhint="next"
          :aria-invalid="creditLimitError ? 'true' : undefined"
          :aria-describedby="creditLimitError ? 'account-credit-limit-error' : undefined"
        />
        <Message v-if="creditLimitError" id="account-credit-limit-error" severity="error" size="small" variant="simple">
          {{ creditLimitError }}
        </Message>
      </div>

      <!-- Color + icon (optional) -->
      <div class="flex flex-col gap-1">
        <label for="account-color" class="text-sm" style="color: var(--color-typo-heading)">
          Accent color
          <span class="text-xs" style="color: var(--color-typo-muted)">(optional)</span>
        </label>
        <div class="flex items-center gap-2">
          <InputText
            id="account-color"
            v-model="color"
            fluid
            :maxlength="20"
            :disabled="isSaving"
            autocomplete="off"
            placeholder="#4F46E5"
            enterkeyhint="next"
            :aria-invalid="colorError ? 'true' : undefined"
            :aria-describedby="colorError ? 'account-color-error' : undefined"
          />
          <span
            v-if="color"
            class="account-color-swatch"
            :style="{ background: color }"
            aria-hidden="true"
          ></span>
        </div>
        <Message v-if="colorError" id="account-color-error" severity="error" size="small" variant="simple">
          {{ colorError }}
        </Message>
      </div>

      <div class="flex flex-col gap-1">
        <label for="account-icon" class="text-sm" style="color: var(--color-typo-heading)">
          Icon
          <span class="text-xs" style="color: var(--color-typo-muted)">(optional)</span>
        </label>
        <Select
          input-id="account-icon"
          v-model="icon"
          :options="iconOptions"
          option-label="label"
          option-value="value"
          fluid
          show-clear
          :disabled="isSaving"
          placeholder="Use the type default"
          :invalid="Boolean(iconError)"
          :pt="{ label: { 'aria-describedby': iconError ? 'account-icon-error' : undefined } }"
        />
        <Message v-if="iconError" id="account-icon-error" severity="error" size="small" variant="simple">
          {{ iconError }}
        </Message>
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
          form="manage-account-form"
          :label="isEditMode ? 'Save Changes' : 'Add Account'"
          fluid
          :loading="isSaving"
          :disabled="isSaving"
        />
      </div>
    </template>
  </BaseMobileDialog>
</template>

<style scoped>
.account-color-swatch {
  flex: 0 0 auto;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 0.5rem;
  border: 1px solid var(--color-surface-divider);
}
</style>
