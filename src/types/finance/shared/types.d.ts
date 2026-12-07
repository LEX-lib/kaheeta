/**
 * Minimal transaction shape shared by Phase 2 (accounts) and Phase 3 (ledger).
 *
 * Phase 2 has no transactions yet; balance selectors accept an empty array so
 * Phase 3 can pass ledger rows without changing any call sites.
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
