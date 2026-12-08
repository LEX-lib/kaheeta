import { toDateKey } from '@/lib/finance/recurring'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'

/**
 * Strip read-only fields before create/update on
 * `kaheeta_recurring_transactions`.
 *
 * `id`, `created`, `updated`, `user`, and `last_posted_date` are owned by the
 * posting flow, never by the editor form. Optional relations/text/dates are
 * written as `''` so PocketBase can clear a value that is no longer set.
 */
export function mapToUpdateFinanceRecurringRule(record: FinanceRecurringRule): {
  account: string
  transfer_account: string
  type: FinanceRecurringRule['type']
  amount: number
  currency: string
  category: string
  description: string
  notes: string
  frequency: FinanceRecurringRule['frequency']
  interval: number
  next_date: string
  end_date: string
  active: boolean
} {
  return {
    account: record.account,
    transfer_account:
      record.type === 'transfer' ? (record.transfer_account ?? '') : '',
    type: record.type,
    amount: record.amount,
    currency: record.currency,
    category: record.category?.trim() ?? '',
    description: record.description,
    notes: record.notes ?? '',
    frequency: record.frequency,
    interval: record.interval,
    next_date: toDateKey(record.next_date),
    end_date: record.end_date ? toDateKey(record.end_date) : '',
    active: record.active,
  }
}

/**
 * Patch applied after every due occurrence was created.
 *
 * Kept separate from the editor mapper so the auto-post flow can move
 * `next_date`/`active`/`last_posted_date` without rewriting (and racing) the
 * user-editable fields.
 */
export function mapToRecurringPostPatch(update: {
  next_date: string
  active: boolean
  last_posted_date: string
}): {
  next_date: string
  active: boolean
  last_posted_date: string
} {
  return {
    next_date: toDateKey(update.next_date),
    active: update.active,
    last_posted_date: toDateKey(update.last_posted_date),
  }
}
