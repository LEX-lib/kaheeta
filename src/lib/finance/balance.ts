import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { BalanceEffect } from '@/types/finance/shared/types'

/**
 * Ledger → balance math.
 *
 * Amounts are positive integer minor units; `type` determines the sign.
 * Amounts are never netted across currencies here — callers group by currency.
 */
export type BalanceTransaction = BalanceEffect

function toAmount(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

/** Signed balance effect of one transaction on one account. */
export function transactionEffect(tx: BalanceTransaction, accountId: string): number {
  if (tx.deleted_at) return 0
  const amount = toAmount(tx.amount)
  if (tx.type === 'expense') return tx.account === accountId ? -amount : 0
  if (tx.type === 'income') return tx.account === accountId ? amount : 0
  if (tx.account === accountId) return -amount
  if (tx.transfer_account === accountId) return amount
  return 0
}

/**
 * Current balance of an account: opening balance plus every non-deleted
 * transaction that touches it.
 */
export function accountBalance(
  account: FinanceAccount,
  transactions: BalanceTransaction[] = [],
): number {
  return transactions.reduce(
    (balance, tx) => balance + transactionEffect(tx, account.id),
    toAmount(account.opening_balance),
  )
}

/** Compute every account's balance in one pass. */
export function balancesByAccount(
  accounts: FinanceAccount[],
  transactions: BalanceTransaction[] = [],
): Record<string, number> {
  const balances: Record<string, number> = {}
  for (const account of accounts) {
    balances[account.id] = accountBalance(account, transactions)
  }
  return balances
}
