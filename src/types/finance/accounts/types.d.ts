import type { RecordModel } from 'pocketbase'

export type AccountType = 'cash' | 'bank' | 'ewallet' | 'credit' | 'investment'

/** A wallet account (collection: `kaheeta_accounts`). */
export interface FinanceAccount extends RecordModel {
  id: string
  created: string
  updated: string
  user: string
  name: string
  type: AccountType
  /** ISO-4217 code, uppercase 3 chars. */
  currency: string
  /**
   * Signed integer minor units (cents). Assets are positive; a credit card
   * stores the amount owed as a negative value (e.g. -320000 = ₱3,200 owed).
   */
  opening_balance: number
  /** Positive integer minor units; only meaningful for `credit`. */
  credit_limit?: number
  color?: string
  icon?: string
  archived: boolean
  sort_order: number
}

export type AddFinanceAccount = Omit<FinanceAccount, 'id' | 'created' | 'updated' | 'user'>

export type UpdateFinanceAccount = AddFinanceAccount
