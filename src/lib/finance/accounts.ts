import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { BalanceEffect } from '@/types/finance/shared/types'

const ASSET_TYPES: ReadonlySet<FinanceAccount['type']> = new Set([
  'cash',
  'bank',
  'ewallet',
  'investment',
])

function toAmount(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

/** Signed balance effect of one transaction on one account. */
export function transactionEffect(tx: BalanceEffect, accountId: string): number {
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
 * transaction that touches it. Phase 2 passes no transactions; the parameter
 * exists so Phase 3 can drop the ledger in unchanged.
 */
export function accountBalance(
  account: FinanceAccount,
  transactions: BalanceEffect[] = [],
): number {
  return transactions.reduce(
    (balance, tx) => balance + transactionEffect(tx, account.id),
    toAmount(account.opening_balance),
  )
}

/** Sum all signed balances for one currency, excluding archived accounts. */
export function netWorthByCurrency(
  accounts: FinanceAccount[],
  transactions: BalanceEffect[] = [],
  includeArchived = false,
): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const account of accounts) {
    if (!includeArchived && account.archived) continue
    const currency = account.currency || 'PHP'
    totals[currency] = (totals[currency] ?? 0) + accountBalance(account, transactions)
  }
  return totals
}

/** Sum asset-type balances for one currency. */
export function assetTotalByCurrency(
  accounts: FinanceAccount[],
  transactions: BalanceEffect[] = [],
  includeArchived = false,
): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const account of accounts) {
    if (!includeArchived && account.archived) continue
    if (!ASSET_TYPES.has(account.type)) continue
    const currency = account.currency || 'PHP'
    totals[currency] = (totals[currency] ?? 0) + accountBalance(account, transactions)
  }
  return totals
}

/**
 * Sum liability balances (credit cards) for one currency, returned as a
 * positive magnitude so callers can render "Owed ₱3,200".
 */
export function liabilityTotalByCurrency(
  accounts: FinanceAccount[],
  transactions: BalanceEffect[] = [],
  includeArchived = false,
): Record<string, number> {
  const signed: Record<string, number> = {}
  for (const account of accounts) {
    if (!includeArchived && account.archived) continue
    if (account.type !== 'credit') continue
    const currency = account.currency || 'PHP'
    signed[currency] = (signed[currency] ?? 0) + accountBalance(account, transactions)
  }

  // Plan contract: liabilities = abs(sum of signed credit balances). This keeps
  // assets - liabilities === net worth unless a credit bucket is net-positive
  // (an overpaid card), which is deliberately treated as a liability magnitude.
  const totals: Record<string, number> = {}
  for (const [currency, value] of Object.entries(signed)) {
    totals[currency] = Math.abs(value)
  }
  return totals
}

/** Available credit given an already-computed signed balance. */
export function creditAvailableFromBalance(
  account: FinanceAccount,
  balance: number,
): number | null {
  if (account.type !== 'credit') return null
  const limit = toAmount(account.credit_limit)
  // PocketBase number columns read back as 0, never null/undefined, so a
  // missing limit is indistinguishable from an explicit 0.
  if (limit <= 0) return null
  return limit + (Number.isFinite(balance) ? balance : 0)
}

/**
 * Available credit = limit + (negative) balance. Returns `null` when the
 * account is not a credit card or no positive limit is configured.
 */
export function creditAvailable(
  account: FinanceAccount,
  transactions: BalanceEffect[] = [],
): number | null {
  return creditAvailableFromBalance(account, accountBalance(account, transactions))
}
