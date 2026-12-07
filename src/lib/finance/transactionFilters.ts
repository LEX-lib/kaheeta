import type { FinanceTransaction } from '@/types/finance/transactions/types'

export type TransactionTypeFilter = 'all' | 'expense' | 'income' | 'transfer'
export type TransactionSort = 'newest' | 'oldest' | 'amount-desc' | 'amount-asc'

export interface TransactionFilters {
  type: TransactionTypeFilter
  accountId: string | null
  category: string | null
  /** Case-insensitive match against description + notes. */
  search: string
  /** Inclusive `YYYY-MM-DD` bounds. */
  from: string | null
  to: string | null
}

export const EMPTY_TRANSACTION_FILTERS: TransactionFilters = {
  type: 'all',
  accountId: null,
  category: null,
  search: '',
  from: null,
  to: null,
}

function isActive(tx: FinanceTransaction): boolean {
  return !tx.deleted_at
}

/** Apply the list filters. Soft-deleted rows are always excluded. */
export function filterTransactions(
  transactions: FinanceTransaction[],
  filters: TransactionFilters,
): FinanceTransaction[] {
  const query = filters.search.trim().toLowerCase()

  return transactions.filter((tx) => {
    if (!isActive(tx)) return false
    if (filters.type !== 'all' && tx.type !== filters.type) return false
    if (filters.accountId && tx.account !== filters.accountId && tx.transfer_account !== filters.accountId) {
      return false
    }
    if (filters.category && tx.category !== filters.category) return false
    if (filters.from && tx.transaction_date < filters.from) return false
    if (filters.to && tx.transaction_date > filters.to) return false
    if (query) {
      const haystack = `${tx.description} ${tx.notes ?? ''}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    return true
  })
}

/** Sort a copy of the list; ties fall back to newest-created first. */
export function sortTransactions(
  transactions: FinanceTransaction[],
  sort: TransactionSort = 'newest',
): FinanceTransaction[] {
  const sorted = [...transactions]
  const newest = (a: FinanceTransaction, b: FinanceTransaction) =>
    b.transaction_date.localeCompare(a.transaction_date) || b.created.localeCompare(a.created)

  switch (sort) {
    case 'oldest':
      sorted.sort(
        (a, b) =>
          a.transaction_date.localeCompare(b.transaction_date) || a.created.localeCompare(b.created),
      )
      break
    case 'amount-desc':
      sorted.sort((a, b) => b.amount - a.amount || newest(a, b))
      break
    case 'amount-asc':
      sorted.sort((a, b) => a.amount - b.amount || newest(a, b))
      break
    default:
      sorted.sort(newest)
  }
  return sorted
}

export interface TransactionTotals {
  income: number
  expense: number
  /** income - expense; transfers never contribute. */
  net: number
}

/** Totals for the filtered set. Transfers are excluded from income/expense. */
export function summarizeTransactions(transactions: FinanceTransaction[]): TransactionTotals {
  let income = 0
  let expense = 0
  for (const tx of transactions) {
    if (!isActive(tx)) continue
    if (tx.type === 'income') income += tx.amount
    else if (tx.type === 'expense') expense += tx.amount
  }
  return { income, expense, net: income - expense }
}
