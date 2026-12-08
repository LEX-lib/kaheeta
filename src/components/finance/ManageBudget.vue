<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ClientResponseError } from 'pocketbase'
import { useConfirm } from 'primevue/useconfirm'
import { pb } from '@/lib/pocketbase'
import { mapToUpdateFinanceBudget } from '@/lib/pocketbase/financeBudgetMapper'
import { useToast } from '@/composables/useToast'
import { parseAmountToMinor } from '@/lib/finance/money'
import type { BudgetPeriod, FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import BaseMobileDialog from '@/components/wallecx/BaseMobileDialog.vue'

const props = withDefaults(
  defineProps<{
    /** Expense categories suggested in the category picker. */
    categories: FinanceCategory[]
    /** Default currency for a new budget (the report's primary currency). */
    currency?: string
  }>(),
  { currency: 'PHP' },
)

const visible = defineModel('visible', { type: Boolean, default: false, required: true })
const record = defineModel<FinanceBudget | null>('record', { default: null })

const emit = defineEmits<{
  saved: [record: FinanceBudget]
  deleted: [record: FinanceBudget]
}>()

const toast = useToast()
const confirm = useConfirm()

const baseDialogRef = ref<InstanceType<typeof BaseMobileDialog> | null>(null)
const isSaving = ref(false)

const isEditMode = computed(() => record.value !== null)
const dialogHeader = computed(() => (isEditMode.value ? 'Edit budget' : 'Add budget'))

// Form state
const category = ref('')
const period = ref<BudgetPeriod>('monthly')
const amount = ref('')
const budgetCurrency = ref('PHP')

// Field errors
const categoryError = ref('')
const periodError = ref('')
const amountError = ref('')
const currencyError = ref('')

interface BudgetSnapshot {
  category: string
  period: BudgetPeriod
  amount: string
  currency: string
}

const snapshot = ref<BudgetSnapshot | null>(null)

const periodOptions = [
  { label: 'Monthly', value: 'monthly' as const },
  { label: 'Yearly', value: 'yearly' as const },
]

// Editable Select options: live category suggestions plus the values already on
// the record so an archived/renamed category still round-trips unchanged.
const categoryOptions = computed<string[]>(() => {
  const names = new Set<string>()
  for (const option of props.categories) {
    if (option.name) names.add(option.name)
  }
  if (record.value?.category) names.add(record.value.category)
  return [...names].sort((a, b) => a.localeCompare(b))
})

function clearErrors(): void {
  categoryError.value = ''
  periodError.value = ''
  amountError.value = ''
  currencyError.value = ''
}

function populateForm(rec: FinanceBudget | null): void {
  if (rec) {
    category.value = rec.category
    period.value = rec.period === 'yearly' ? 'yearly' : 'monthly'
    amount.value = (rec.amount / 100).toFixed(2)
    budgetCurrency.value = (rec.currency || 'PHP').toUpperCase()
  } else {
    category.value = ''
    period.value = 'monthly'
    amount.value = ''
    budgetCurrency.value = (props.currency || 'PHP').toUpperCase()
  }
}

// Keep the form in sync with the record being edited (add ↔ edit switches).
watch(
  () => record.value,
  (rec) => {
    populateForm(rec)
    clearErrors()
  },
  { immediate: true },
)

// On open: rebuild from the current record so a cancelled session never leaks
// stale input. On close: drop transient save state.
watch(visible, (isOpen) => {
  if (!isOpen) {
    isSaving.value = false
    clearErrors()
    return
  }
  populateForm(record.value)
  clearErrors()
  snapshot.value = {
    category: category.value,
    period: period.value,
    amount: amount.value,
    currency: budgetCurrency.value,
  }
})

const isDirty = computed<boolean>(() => {
  if (!snapshot.value) return false
  return (
    category.value !== snapshot.value.category ||
    period.value !== snapshot.value.period ||
    amount.value !== snapshot.value.amount ||
    budgetCurrency.value !== snapshot.value.currency
  )
})

// Schema requires an uppercase 3-letter ISO code.
watch(budgetCurrency, (value) => {
  const upper = value.toUpperCase()
  if (upper !== value) budgetCurrency.value = upper
})

function onCancel(): void {
  baseDialogRef.value?.closeWithoutGuard()
}

function focusFirstInvalid(): void {
  const fields: Array<[string, string]> = [
    [categoryError.value, 'budget-category'],
    [periodError.value, 'budget-period'],
    [amountError.value, 'budget-amount'],
    [currencyError.value, 'budget-currency'],
  ]
  const first = fields.find(([message]) => message !== '')
  if (first) {
    const id = first[1]
    void nextTick(() => {
      const target = document.getElementById(id)
      if (id === 'budget-period') {
        target?.querySelector<HTMLButtonElement>('button')?.focus()
      } else {
        target?.focus()
      }
    })
  }
}

function isDuplicateBudgetError(err: unknown): boolean {
  if (!(err instanceof ClientResponseError) || err.status !== 400) return false
  const data = err.response?.data as
    | Record<string, { code?: string; message?: string }>
    | undefined
  return Object.values(data ?? {}).some(
    (field) => field?.code === 'validation_not_unique' || /unique/i.test(field?.message ?? ''),
  )
}

/** Surface PocketBase per-field 400s (unique category+period, bad currency…). */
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

  set('category', (message) => (categoryError.value = message))
  set('period', (message) => (periodError.value = message))
  set('amount', (message) => (amountError.value = message))
  set('currency', (message) => (currencyError.value = message))

  if (applied) focusFirstInvalid()
  return applied
}

async function onSubmit(): Promise<void> {
  clearErrors()

  const trimmedCategory = category.value.trim()
  const currencyCode = budgetCurrency.value.trim().toUpperCase()
  const parsedAmount = parseAmountToMinor(amount.value)
  const amountValid = parsedAmount !== null && parsedAmount > 0
  const periodValid = period.value === 'monthly' || period.value === 'yearly'
  const currencyValid = /^[A-Z]{3}$/.test(currencyCode)

  if (!trimmedCategory) categoryError.value = 'Choose or type a category.'
  if (!periodValid) periodError.value = 'Choose monthly or yearly.'
  if (!amountValid) amountError.value = 'Enter an amount greater than zero.'
  if (!currencyValid) currencyError.value = 'Use a 3-letter currency code.'

  if (
    !trimmedCategory ||
    !periodValid ||
    parsedAmount === null ||
    parsedAmount <= 0 ||
    !currencyValid
  ) {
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
    // The mapper strips read-only PocketBase fields, so a placeholder record is
    // enough for the create path.
    const baseRecord: FinanceBudget = record.value ?? {
      id: '',
      collectionId: 'kaheeta_budgets',
      collectionName: 'kaheeta_budgets',
      created: '',
      updated: '',
      user: userId,
      category: '',
      period: 'monthly',
      amount: 0,
      currency: 'PHP',
    }

    const writable = mapToUpdateFinanceBudget({
      ...baseRecord,
      category: trimmedCategory,
      period: period.value,
      amount: parsedAmount,
      currency: currencyCode,
    })

    let saved: FinanceBudget
    if (record.value) {
      saved = await pb.collection('kaheeta_budgets').update<FinanceBudget>(
        record.value.id,
        writable,
        { requestKey: 'budgets-update' },
      )
      toast.success('Budget updated.')
    } else {
      saved = await pb.collection('kaheeta_budgets').create<FinanceBudget>(
        { ...writable, user: userId },
        { requestKey: 'budgets-create' },
      )
      toast.success('Budget added.')
    }

    emit('saved', saved)
    baseDialogRef.value?.closeWithoutGuard()
  } catch (e: unknown) {
    if (isDuplicateBudgetError(e)) {
      categoryError.value = 'A budget for this category and period already exists.'
      toast.error('A budget for this category and period already exists.')
    } else if (applyServerFieldErrors(e)) {
      toast.error('Please fix the highlighted fields.')
    } else {
      toast.error('Failed to save budget. Please try again.')
    }
    console.error('ManageBudget: save failed', e)
  } finally {
    isSaving.value = false
  }
}

function onDelete(): void {
  const current = record.value
  if (!current) return

  confirm.require({
    header: 'Delete budget?',
    message: `The ${current.period} budget for "${current.category}" will be removed.`,
    icon: 'pi pi-trash',
    acceptProps: { label: 'Delete', severity: 'danger' },
    rejectProps: { label: 'Cancel', severity: 'secondary' },
    accept: async () => {
      isSaving.value = true
      try {
        await pb.collection('kaheeta_budgets').delete(current.id, {
          requestKey: 'budgets-delete',
        })
        toast.success('Budget deleted.')
        emit('deleted', current)
        baseDialogRef.value?.closeWithoutGuard()
      } catch (e: unknown) {
        toast.error('Failed to delete budget. Please try again.')
        console.error('ManageBudget: delete failed', e)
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
    <form id="manage-budget-form" class="space-y-4" @submit.prevent="onSubmit">
      <!-- Category -->
      <div class="flex flex-col gap-1">
        <label for="budget-category" class="text-sm" style="color: var(--color-typo-heading)">
          Category *
        </label>
        <Select
          v-model="category"
          input-id="budget-category"
          :options="categoryOptions"
          editable
          fluid
          placeholder="Choose or type a category"
          :disabled="isSaving"
          :invalid="Boolean(categoryError)"
          :pt="{
            label: { 'aria-describedby': categoryError ? 'budget-category-error' : undefined },
          }"
        />
        <Message
          v-if="categoryError"
          id="budget-category-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ categoryError }}
        </Message>
      </div>

      <!-- Period -->
      <div class="flex flex-col gap-1">
        <span id="budget-period-label" class="text-sm" style="color: var(--color-typo-heading)">
          Period *
        </span>
        <SelectButton
          id="budget-period"
          v-model="period"
          :options="periodOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          :disabled="isSaving"
          class="min-h-[44px]"
          role="group"
          aria-labelledby="budget-period-label"
          :aria-describedby="periodError ? 'budget-period-error' : undefined"
        />
        <Message
          v-if="periodError"
          id="budget-period-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ periodError }}
        </Message>
        <p class="text-xs" style="color: var(--color-typo-muted)">
          Monthly budgets track the current month; yearly budgets track the current year.
        </p>
      </div>

      <!-- Amount -->
      <div class="flex flex-col gap-1">
        <label for="budget-amount" class="text-sm" style="color: var(--color-typo-heading)">
          Budget amount *
        </label>
        <InputText
          id="budget-amount"
          v-model="amount"
          fluid
          inputmode="decimal"
          :disabled="isSaving"
          autocomplete="off"
          placeholder="0.00"
          enterkeyhint="done"
          :aria-invalid="amountError ? 'true' : undefined"
          :aria-describedby="amountError ? 'budget-amount-error' : undefined"
        />
        <Message
          v-if="amountError"
          id="budget-amount-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ amountError }}
        </Message>
      </div>

      <!-- Currency -->
      <div class="flex flex-col gap-1">
        <label for="budget-currency" class="text-sm" style="color: var(--color-typo-heading)">
          Currency *
        </label>
        <InputText
          id="budget-currency"
          v-model="budgetCurrency"
          fluid
          maxlength="3"
          :disabled="isSaving"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          placeholder="PHP"
          enterkeyhint="done"
          :aria-invalid="currencyError ? 'true' : undefined"
          :aria-describedby="currencyError ? 'budget-currency-error' : undefined"
        />
        <Message
          v-if="currencyError"
          id="budget-currency-error"
          severity="error"
          size="small"
          variant="simple"
        >
          {{ currencyError }}
        </Message>
      </div>

      <!-- Delete (edit only) -->
      <Button
        v-if="isEditMode"
        type="button"
        label="Delete budget"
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
          form="manage-budget-form"
          :label="isEditMode ? 'Save changes' : 'Add budget'"
          fluid
          :loading="isSaving"
          :disabled="isSaving"
        />
      </div>
    </template>
  </BaseMobileDialog>
</template>
