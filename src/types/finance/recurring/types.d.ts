import type { RecordModel } from 'pocketbase'
import type { TransactionType } from '../transactions/types'

export type RecurringFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly'

/**
 * A recurring transaction template (collection:
 * `kaheeta_recurring_transactions`).
 *
 * `amount` is always a positive integer in minor units; `type` determines the
 * signed effect. Rules never touch balances until an occurrence is posted, so
 * `next_date` is the first *upcoming* occurrence, not the last one applied.
 */
export interface FinanceRecurringRule extends RecordModel {
  id: string
  created: string
  updated: string
  user: string
  /** `kaheeta_accounts` record id the occurrence posts against. */
  account: string
  /** Destination account for transfers, empty for everything else. */
  transfer_account?: string
  type: TransactionType
  /** Always positive, integer minor units. */
  amount: number
  /** ISO-4217 code, uppercase 3 chars; must match the account. */
  currency: string
  category?: string
  description: string
  notes?: string
  frequency: RecurringFrequency
  /** Every N frequency units; integer >= 1. */
  interval: number
  /** Next occurrence, `YYYY-MM-DD`. */
  next_date: string
  /** Optional stop date, `YYYY-MM-DD`; the series ends after it. */
  end_date?: string
  active: boolean
  /** Last auto-posted occurrence, `YYYY-MM-DD`. */
  last_posted_date?: string
}

export type AddFinanceRecurringRule = Omit<
  FinanceRecurringRule,
  'id' | 'created' | 'updated' | 'user'
>

export type UpdateFinanceRecurringRule = AddFinanceRecurringRule
