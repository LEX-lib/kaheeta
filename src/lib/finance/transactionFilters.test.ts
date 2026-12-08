import { describe, expect, it } from 'vitest'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import {
  EMPTY_TRANSACTION_FILTERS,
  filterTransactions,
  sortTransactions,
  summarizeTransactions,
} from '@/lib/finance/transactionFilters'

function makeTx(overrides: Partial<FinanceTransaction>): FinanceTransaction {
  return {
    id: 'tx',
    collectionId: 'pbc_test',
    collectionName: 'kaheeta_transactions',
    created: '2026-01-01 00:00:00Z',
    updated: '2026-01-01 00:00:00Z',
    user: 'user-1',
    account: 'cash',
    type: 'expense',
    amount: 10_000,
    currency: 'PHP',
    description: 'Coffee',
    transaction_date: '2026-01-15',
    source: 'manual',
    client_id: 'client-1',
    ...overrides,
  }
}

const fixtures: FinanceTransaction[] = [
  makeTx({ id: 'a', type: 'expense', amount: 10_000, description: 'Coffee', transaction_date: '2026-01-15', category: 'Food', account: 'cash' }),
  makeTx({ id: 'b', type: 'income', amount: 250_000, description: 'Salary', transaction_date: '2026-01-31', account: 'bank' }),
  makeTx({
    id: 'c',
    type: 'transfer',
    amount: 50_000,
    description: 'Pay card',
    transaction_date: '2026-02-02',
    account: 'bank',
    transfer_account: 'card',
  }),
  makeTx({ id: 'd', type: 'expense', amount: 3_000, description: 'Snack', notes: 'office', transaction_date: '2026-02-03', category: 'Food' }),
  makeTx({ id: 'e', type: 'expense', amount: 9_000, description: 'Deleted', transaction_date: '2026-02-04', deleted_at: '2026-02-05' }),
]

describe('filterTransactions', () => {
  it('excludes soft-deleted rows by default', () => {
    const result = filterTransactions(fixtures, EMPTY_TRANSACTION_FILTERS)
    expect(result.map((tx) => tx.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('filters by type', () => {
    const result = filterTransactions(fixtures, { ...EMPTY_TRANSACTION_FILTERS, type: 'transfer' })
    expect(result.map((tx) => tx.id)).toEqual(['c'])
  })

  it('matches either side of a transfer for an account', () => {
    const result = filterTransactions(fixtures, { ...EMPTY_TRANSACTION_FILTERS, accountId: 'card' })
    expect(result.map((tx) => tx.id)).toEqual(['c'])
  })

  it('filters by category and date range', () => {
    const result = filterTransactions(fixtures, {
      ...EMPTY_TRANSACTION_FILTERS,
      category: 'Food',
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(result.map((tx) => tx.id)).toEqual(['d'])
  })

  it('searches description and notes case-insensitively', () => {
    expect(
      filterTransactions(fixtures, { ...EMPTY_TRANSACTION_FILTERS, search: 'OFFICE' }).map((tx) => tx.id),
    ).toEqual(['d'])
    expect(
      filterTransactions(fixtures, { ...EMPTY_TRANSACTION_FILTERS, search: 'sal' }).map((tx) => tx.id),
    ).toEqual(['b'])
  })
})

describe('sortTransactions', () => {
  it('sorts newest and oldest by date', () => {
    const newest = sortTransactions(fixtures, 'newest').map((tx) => tx.id)
    expect(newest).toEqual(['e', 'd', 'c', 'b', 'a'])
    const oldest = sortTransactions(fixtures, 'oldest').map((tx) => tx.id)
    expect(oldest).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('sorts by amount', () => {
    expect(sortTransactions(fixtures, 'amount-desc').map((tx) => tx.amount)).toEqual([
      250_000, 50_000, 10_000, 9_000, 3_000,
    ])
    expect(sortTransactions(fixtures, 'amount-asc').map((tx) => tx.amount)).toEqual([
      3_000, 9_000, 10_000, 50_000, 250_000,
    ])
  })
})

describe('summarizeTransactions', () => {
  it('totals income and expense and excludes transfers and deleted rows', () => {
    expect(summarizeTransactions(fixtures)).toEqual({
      income: 250_000,
      expense: 13_000,
      net: 237_000,
    })
  })

  it('handles an empty list', () => {
    expect(summarizeTransactions([])).toEqual({ income: 0, expense: 0, net: 0 })
  })
})
