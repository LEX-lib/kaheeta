import type { RecordModel } from 'pocketbase'

export type TransactionType = 'expense' | 'income' | 'transfer'
export type TransactionSource = 'manual' | 'import' | 'recurring'

/**
 * A ledger entry (collection: `kaheeta_transactions`).
 *
 * `amount` is always a positive integer in minor units; `type` determines the
 * sign. Soft-deleted rows keep `deleted_at` non-empty and are excluded from
 * balances, reports, and lists.
 */
export interface FinanceTransaction extends RecordModel {
  id: string
  created: string
  updated: string
  user: string
  account: string
  transfer_account?: string
  type: TransactionType
  amount: number
  currency: string
  category?: string
  description: string
  notes?: string
  /** ISO date `YYYY-MM-DD`. */
  transaction_date: string
  receipt?: string
  source: TransactionSource
  client_id: string
  legacy_id?: string
  deleted_at?: string
}

export type AddFinanceTransaction = Omit<
  FinanceTransaction,
  'id' | 'created' | 'updated' | 'user'
>

export type UpdateFinanceTransaction = AddFinanceTransaction
