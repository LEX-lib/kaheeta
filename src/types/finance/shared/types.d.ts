/**
 * Minimal transaction shape used by the balance helpers.
 *
 * This mirrors the live `kaheeta_transactions` ledger rows; `amount` is always
 * positive and `type` determines the signed effect on an account.
 */
export interface BalanceEffect {
  /** `kaheeta_accounts` record id the transaction posts against. */
  account: string
  /** Destination account for transfers. */
  transfer_account?: string
  type: 'expense' | 'income' | 'transfer'
  /** Always positive, integer minor units. */
  amount: number
  /** Soft-delete marker; non-empty rows are excluded from balances. */
  deleted_at?: string
}
