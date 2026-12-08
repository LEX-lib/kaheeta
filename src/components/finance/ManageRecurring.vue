<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { ClientResponseError } from 'pocketbase'
import { useConfirm } from 'primevue/useconfirm'
import { pb } from '@/lib/pocketbase'
import { mapToUpdateFinanceRecurringRule } from '@/lib/pocketbase/financeRecurringMapper'
import { useToast } from '@/composables/useToast'
import { parseAmountToMinor } from '@/lib/finance/money'
import { toDateKey } from '@/lib/finance/recurring'
import { recurringSchema } from '@/lib/finance/recurringSchema'
import type {
  FinanceRecurringRule,
  RecurringFrequency,
} from '@/types/finance/recurring/types'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type { TransactionType } from '@/types/finance/transactions/types'
import BaseMobileDialog from '@/components/wallecx/BaseMobileDialog.vue'

/**
 * Create/edit/pause a recurring rule.
 *
 * A rule never moves money by itself — it is a template. Auto-post turns due
 * occurrences into `kaheeta_transactions` rows (`source: 'recurring'`) and then
 * advances `next_date`; see `composables/useRecurringAutoPost.ts`.
 */
const props = withDefaults(
  defineProps<{
    accounts: FinanceAccount[]
    categories: FinanceCategory[]
    currency?: string
  }>(),
  { currency: 'PHP' },
)

const visible = defineModel('visible', { type: Boolean, default: false, required: true })
const record = defineModel<FinanceRecurringRule | null>('record', { default: null })

const emit = defineEmits<{
  saved: [record: FinanceRecurringRule]
  deleted: [record: FinanceRecurringRule]
}>()

const toast = useToast()
const confirm = useConfirm()

const baseDialogRef = ref<InstanceType<typeof BaseMobileDialog> | null>(null)
const isSaving = ref(false)

const isEditMode = computed(() => record.value !== null)
const dialogHeader = computed(() =>
  isEditMode.value ? 'Edit recurring item' : 'Add recurring item',
)

const typeOptions = [
  { label: 'Expense', value: 'expense' as const },
  { label: 'Income', value: 'income' as const },
  { label: 'Transfer', value: 'transfer' as const },
]

const periodOptions = [
  { label: 'Daily', value: 'daily' as const },
  { label: 'Weekly', value: 'weekly' as const },
  { label: 'Monthly', value: 'monthly' as const },
  { label: 'Yearly', value: 'yearly' as const },
]

// Form state
const type = ref<TransactionType>('expense')
const account = ref('')
const transferAccount = ref('')
const amount = ref('')
const currency = ref(props.currency || 'PHP')
const category = ref('')
const description = ref('')
const notes = ref('')
const frequency = ref<RecurringFrequency>('monthly')
const interval = ref('1')
const nextDate = ref<Date | null>(new Date())
const endDate = ref<Date | null>(null)
const active = ref(true)

// Field errors keyed by the schema path.
const errors = ref<Record<string, string>>({})

const accountOptions = computed(() =>
  props.accounts
    .filter((item) => !item.archived)
    .map((item) => ({
      label: `${item.name} · ${item.type}`,
      value: item.id,
      currency: item.currency,
    })),
)

const transferAccountOptions = computed(() =>
  accountOptions.value.filter(
    (option) => option.value !== account.value && option.currency === currency.value,
  ),
)

const categoryOptions = computed<string[]>(() => {
  const names = new Set<string>()
  for (const option of props.categories) {
    if (option.kind === 'expense' && option.name) names.add(option.name)
  }
  if (record.value?.category) names.add(record.value.category)
  return [...names].sort((a, b) => a.localeCompare(b))
})

interface RecurringSnapshot {
  type: TransactionType
  account: string
  transferAccount: string
  amount: string
  currency: string
  category: string
  description: string
  notes: string
  frequency: RecurringFrequency
  interval: string
  nextDate: string
  endDate: string
  active: boolean
}

const snapshot = ref<RecurringSnapshot | null>(null)

function dateKey(value: Date | null): string {
  return value ? dayjs(value).format('YYYY-MM-DD') : ''
}

function clearErrors(): void {
  errors.value = {}
}

function populateForm(rec: FinanceRecurringRule | null): void {
  if (rec) {
    type.value = rec.type
    account.value = rec.account
    transferAccount.value = rec.transfer_account || ''
    amount.value = (rec.amount / 100).toFixed(2)
    currency.value = (rec.currency || props.currency || 'PHP').toUpperCase()
    category.value = rec.category || ''
    description.value = rec.description
    notes.value = rec.notes || ''
    frequency.value = rec.frequency
    interval.value = String(rec.interval)
    nextDate.value = rec.next_date ? dayjs(toDateKey(rec.next_date)).toDate() : new Date()
    endDate.value = rec.end_date ? dayjs(toDateKey(rec.end_date)).toDate() : null
    active.value = rec.active !== false
  } else {
    type.value = 'expense'
    account.value = accountOptions.value[0]?.value ?? ''
    transferAccount.value = ''
    amount.value = ''
    currency.value = (props.currency || 'PHP').toUpperCase()
    category.value = ''
    description.value = ''
    notes.value = ''
    frequency.value = 'monthly'
    interval.value = '1'
    nextDate.value = new Date()
    endDate.value = null
    active.value = true
  }
}

watch(
  () => record.value,
  (rec) => {
    populateForm(rec)
    clearErrors()
  },
  { immediate: true },
)

watch(visible, (isOpen) => {
  if (!isOpen) {
    isSaving.value = false
    clearErrors()
    return
  }
  populateForm(record.value)
  clearErrors()
  snapshot.value = {
    type: type.value,
    account: account.value,
    transferAccount: transferAccount.value,
    amount: amount.value,
    currency: currency.value,
    category: category.value,
    description: description.value,
    notes: notes.value,
    frequency: frequency.value,
    interval: interval.value,
    nextDate: dateKey(nextDate.value),
    endDate: dateKey(endDate.value),
    active: active.value,
  }
})

// A transfer must never target the source account, and it must stay inside one
// currency — cross-currency transfers are out of scope for the core phases.
watch(account, (value) => {
  if (transferAccount.value === value) transferAccount.value = ''
  const destination = transferAccountOptions.value.find(
    (option) => option.value === transferAccount.value,
  )
  if (transferAccount.value && !destination) transferAccount.value = ''
})

// The currency always follows the selected account (money never changes
// currency inside a rule), matching the transaction editor's invariant.
watch(
  account,
  (value) => {
    const option = accountOptions.value.find((item) => item.value === value)
    if (option) currency.value = (option.currency || currency.value).toUpperCase()
  },
  { immediate: true },
)

const isDirty = computed<boolean>(() => {
  if (!snapshot.value) return false
  return (
    type.value !== snapshot.value.type ||
    account.value !== snapshot.value.account ||
    transferAccount.value !== snapshot.value.transferAccount ||
    amount.value !== snapshot.value.amount ||
    currency.value !== snapshot.value.currency ||
    category.value !== snapshot.value.category ||
    description.value !== snapshot.value.description ||
    notes.value !== snapshot.value.notes ||
    frequency.value !== snapshot.value.frequency ||
    interval.value !== snapshot.value.interval ||
    dateKey(nextDate.value) !== snapshot.value.nextDate ||
    dateKey(endDate.value) !== snapshot.value.endDate ||
    active.value !== snapshot.value.active
  )
})

function onCancel(): void {
  baseDialogRef.value?.closeWithoutGuard()
}

function focusFirstInvalid(): void {
  const order = [
    'account',
    'transfer_account',
    'amount',
    'currency',
    'description',
    'interval',
    'next_date',
    'end_date',
  ]
  const first = order.find((key) => Boolean(errors.value[key]))
  if (!first) return
  const id = `recurring-${first.replace(/_/g, '-')}`
  void nextTick(() => {
    document.getElementById(id)?.focus()
  })
}

function applyServerFieldErrors(err: unknown): boolean {
  if (!(err instanceof ClientResponseError) || err.status !== 400) return false
  const data = err.response?.data as Record<string, { message?: string }> | undefined
  if (!data) return false

  let applied = false
  for (const [key, value] of Object.entries(data)) {
    if (!value?.message) continue
    errors.value[key] = value.message
    applied = true
  }
  if (applied) focusFirstInvalid()
  return applied
}

function emptyRule(userId: string): FinanceRecurringRule {
  return {
    id: '',
    collectionId: 'kaheeta_recurring_transactions',
    collectionName: 'kaheeta_recurring_transactions',
    created: '',
    updated: '',
    user: userId,
    account: '',
    transfer_account: '',
    type: 'expense',
    amount: 0,
    currency: 'PHP',
    category: '',
    description: '',
    notes: '',
    frequency: 'monthly',
    interval: 1,
    next_date: '',
    end_date: '',
    active: true,
    last_posted_date: '',
  }
}

async function onSubmit(): Promise<void> {
  clearErrors()

  const parsedAmount = parseAmountToMinor(amount.value)
  const parsedInterval = Number.parseInt(interval.value, 10)

  const candidate = {
    type: type.value,
    account: account.value,
    transfer_account: type.value === 'transfer' ? transferAccount.value : '',
    amount: parsedAmount ?? 0,
    currency: currency.value.trim().toUpperCase(),
    category: category.value.trim() || undefined,
    description: description.value.trim(),
    notes: notes.value.trim() || undefined,
    frequency: frequency.value,
    interval: Number.isFinite(parsedInterval) ? parsedInterval : 0,
    next_date: dateKey(nextDate.value),
    end_date: endDate.value ? dateKey(endDate.value) : undefined,
    active: active.value,
  }

  const result = recurringSchema.safeParse(candidate)
  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = String(issue.path[0] ?? '')
      if (key && !errors.value[key]) errors.value[key] = issue.message
    }
    focusFirstInvalid()
    return
  }

  const userId = pb.authStore.record?.id
  if (!userId) {
    toast.sessionExpired()
    return
  }

  isSaving.value = true
  try {
    const baseRecord: FinanceRecurringRule = record.value ?? {
      ...emptyRule(userId),
      ...result.data,
    }

    const writable = mapToUpdateFinanceRecurringRule({
      ...baseRecord,
      ...result.data,
      transfer_account: result.data.transfer_account ?? '',
      category: result.data.category ?? '',
      notes: result.data.notes ?? '',
      end_date: result.data.end_date ?? '',
    })

    let saved: FinanceRecurringRule
    if (record.value) {
      saved = await pb.collection('kaheeta_recurring_transactions').update<FinanceRecurringRule>(
        record.value.id,
        writable,
        { requestKey: 'recurring-update' },
      )
      toast.success('Recurring item updated.')
    } else {
      saved = await pb.collection('kaheeta_recurring_transactions').create<FinanceRecurringRule>(
        { ...writable, user: userId },
        { requestKey: 'recurring-create' },
      )
      toast.success('Recurring item added.')
    }

    emit('saved', saved)
    baseDialogRef.value?.closeWithoutGuard()
  } catch (e: unknown) {
    if (!applyServerFieldErrors(e)) {
      toast.error('Failed to save recurring item. Please try again.')
    } else {
      toast.error('Please fix the highlighted fields.')
    }
    console.error('ManageRecurring: save failed', e)
  } finally {
    isSaving.value = false
  }
}

function onDelete(): void {
  const current = record.value
  if (!current) return

  confirm.require({
    header: 'Delete recurring item?',
    message: `"${current.description}" will stop appearing in your forecast. Already-posted transactions stay in your ledger.`,
    icon: 'pi pi-trash',
    acceptProps: { label: 'Delete', severity: 'danger' },
    rejectProps: { label: 'Cancel', severity: 'secondary' },
    accept: async () => {
      isSaving.value = true
      try {
        await pb.collection('kaheeta_recurring_transactions').delete(current.id, {
          requestKey: 'recurring-delete',
        })
        toast.success('Recurring item deleted.')
        emit('deleted', current)
        baseDialogRef.value?.closeWithoutGuard()
      } catch (e: unknown) {
        toast.error('Failed to delete recurring item. Please try again.')
        console.error('ManageRecurring: delete failed', e)
      } finally {
        isSaving.value = false
      }
    },
  })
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
    <form id="manage-recurring-form" class="space-y-4" @submit.prevent="onSubmit">
      <div class="flex flex-col gap-1">
        <span class="text-sm" style="color: var(--color-typo-heading)">Type *</span>
        <SelectButton
          id="recurring-type"
          v-model="type"
          :options="typeOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          :disabled="isSaving"
          class="min-h-[44px]"
          aria-label="Recurring type"
        />
      </div>

      <div class="flex flex-col gap-1">
        <label for="recurring-account" class="text-sm" style="color: var(--color-typo-heading)">
          Account *
        </label>
        <Select
          id="recurring-account"
          v-model="account"
          :options="accountOptions"
          option-label="label"
          option-value="value"
          :disabled="isSaving"
          fluid
          placeholder="Choose an account"
          :invalid="Boolean(errors.account)"
          :aria-describedby="errors.account ? 'recurring-account-error' : undefined"
        />
        <Message v-if="errors.account" id="recurring-account-error" severity="error" size="small" variant="simple">
          {{ errors.account }}
        </Message>
      </div>

      <div v-if="type === 'transfer'" class="flex flex-col gap-1">
        <label
          for="recurring-transfer-account"
          class="text-sm"
          style="color: var(--color-typo-heading)"
        >
          To account *
        </label>
        <Select
          id="recurring-transfer-account"
          v-model="transferAccount"
          :options="transferAccountOptions"
          option-label="label"
          option-value="value"
          :disabled="isSaving"
          fluid
          placeholder="Choose a destination"
          :invalid="Boolean(errors.transfer_account)"
          :aria-describedby="
            errors.transfer_account ? 'recurring-transfer-account-error' : undefined
          "
        />
        <Message
          v-if="errors.transfer_account"
          id="recurring-transfer-account-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ errors.transfer_account }}
        </Message>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div class="flex flex-col gap-1">
          <label for="recurring-amount" class="text-sm" style="color: var(--color-typo-heading)">
            Amount *
          </label>
          <InputText
            id="recurring-amount"
            v-model="amount"
            fluid
            inputmode="decimal"
            :disabled="isSaving"
            autocomplete="off"
            placeholder="0.00"
            :aria-invalid="errors.amount ? 'true' : undefined"
          />
          <Message v-if="errors.amount" severity="error" size="small" variant="simple">
            {{ errors.amount }}
          </Message>
        </div>
        <div class="flex flex-col gap-1">
          <label for="recurring-currency" class="text-sm" style="color: var(--color-typo-heading)">
            Currency
          </label>
          <InputText
            id="recurring-currency"
            v-model="currency"
            fluid
            maxlength="3"
            readonly
            :disabled="isSaving"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            aria-describedby="recurring-currency-hint"
          />
          <p id="recurring-currency-hint" class="text-xs" style="color: var(--color-typo-muted)">
            Follows the selected account.
          </p>
          <Message v-if="errors.currency" severity="error" size="small" variant="simple">
            {{ errors.currency }}
          </Message>
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <label
          for="recurring-description"
          class="text-sm"
          style="color: var(--color-typo-heading)"
        >
          Description *
        </label>
        <InputText
          id="recurring-description"
          v-model="description"
          fluid
          maxlength="120"
          :disabled="isSaving"
          autocomplete="off"
          placeholder="Rent, salary, subscription…"
          :aria-invalid="errors.description ? 'true' : undefined"
        />
        <Message v-if="errors.description" severity="error" size="small" variant="simple">
          {{ errors.description }}
        </Message>
      </div>

      <div v-if="type !== 'transfer'" class="flex flex-col gap-1">
        <label for="recurring-category" class="text-sm" style="color: var(--color-typo-heading)">
          Category
        </label>
        <Select
          id="recurring-category"
          v-model="category"
          :options="categoryOptions"
          editable
          fluid
          :disabled="isSaving"
          placeholder="Choose or type a category"
        />
        <Message v-if="errors.category" severity="error" size="small" variant="simple">
          {{ errors.category }}
        </Message>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div class="flex flex-col gap-1">
          <span class="text-sm" style="color: var(--color-typo-heading)">Frequency *</span>
          <Select
            id="recurring-frequency"
            v-model="frequency"
            :options="periodOptions"
            option-label="label"
            option-value="value"
            :disabled="isSaving"
            fluid
            aria-label="Frequency"
          />
        </div>
        <div class="flex flex-col gap-1">
          <label for="recurring-interval" class="text-sm" style="color: var(--color-typo-heading)">
            Every *
          </label>
          <InputText
            id="recurring-interval"
            v-model="interval"
            fluid
            inputmode="numeric"
            :disabled="isSaving"
            autocomplete="off"
            placeholder="1"
            :aria-invalid="errors.interval ? 'true' : undefined"
          />
          <Message v-if="errors.interval" severity="error" size="small" variant="simple">
            {{ errors.interval }}
          </Message>
        </div>
      </div>

      <p class="-mt-2 text-xs" style="color: var(--color-typo-muted)">
        "Every 2 months" means once every two months. The interval applies to the frequency.
      </p>

      <div class="grid grid-cols-2 gap-3">
        <div class="flex flex-col gap-1">
          <label for="recurring-next-date" class="text-sm" style="color: var(--color-typo-heading)">
            Next date *
          </label>
          <DatePicker
            id="recurring-next-date"
            v-model="nextDate"
            date-format="dd M yy"
            :disabled="isSaving"
            fluid
            show-icon
            :aria-invalid="errors.next_date ? 'true' : undefined"
          />
          <Message v-if="errors.next_date" severity="error" size="small" variant="simple">
            {{ errors.next_date }}
          </Message>
        </div>
        <div class="flex flex-col gap-1">
          <label for="recurring-end-date" class="text-sm" style="color: var(--color-typo-heading)">
            End date
          </label>
          <DatePicker
            id="recurring-end-date"
            v-model="endDate"
            date-format="dd M yy"
            :disabled="isSaving"
            fluid
            show-icon
            :manual-input="false"
            :aria-invalid="errors.end_date ? 'true' : undefined"
          />
          <Message v-if="errors.end_date" severity="error" size="small" variant="simple">
            {{ errors.end_date }}
          </Message>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <ToggleSwitch v-model="active" input-id="recurring-active" :disabled="isSaving" />
        <label for="recurring-active" class="text-sm" style="color: var(--color-typo-heading)">
          Active — include this in the forecast and auto-post when due
        </label>
      </div>

      <div class="flex flex-col gap-1">
        <label for="recurring-notes" class="text-sm" style="color: var(--color-typo-heading)">
          Notes
        </label>
        <Textarea
          id="recurring-notes"
          v-model="notes"
          fluid
          rows="3"
          maxlength="2000"
          :disabled="isSaving"
          auto-resize
        />
        <Message v-if="errors.notes" severity="error" size="small" variant="simple">
          {{ errors.notes }}
        </Message>
      </div>

      <Button
        v-if="isEditMode"
        type="button"
        label="Delete recurring item"
        icon="pi pi-trash"
        severity="danger"
        text
        class="min-h-[44px]"
        :disabled="isSaving"
        @click="onDelete"
      />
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
          form="manage-recurring-form"
          :label="isEditMode ? 'Save changes' : 'Add recurring item'"
          fluid
          :loading="isSaving"
          :disabled="isSaving"
        />
      </div>
    </template>
  </BaseMobileDialog>
</template>
