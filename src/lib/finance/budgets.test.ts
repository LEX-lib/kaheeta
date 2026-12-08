import { describe, it, expect } from 'vitest'
import dayjs from 'dayjs'
import { budgetPeriodRange, budgetProgress } from './budgets'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

let seq = 0

function budget(
  partial: Partial<FinanceBudget> & Pick<FinanceBudget, 'category' | 'period' | 'amount'>,
): FinanceBudget {
  return {
    id: `b${(seq += 1)}`,
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'kaheeta_budgets',
    collectionName: 'kaheeta_budgets',
    user: 'u1',
    currency: 'PHP',
    ...partial,
  } as FinanceBudget
}

function tx(
  partial: Partial<FinanceTransaction> & Pick<FinanceTransaction, 'transaction_date'>,
): FinanceTransaction {
  return {
    id: `t${(seq += 1)}`,
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'kaheeta_transactions',
    collectionName: 'kaheeta_transactions',
    user: 'u1',
    account: 'a1',
    type: 'expense',
    amount: 0,
    currency: 'PHP',
    category: 'Food',
    description: 'Test transaction',
    source: 'manual',
    client_id: `c${seq}`,
    ...partial,
  } as FinanceTransaction
}

const AS_OF = dayjs('2026-03-15T12:00:00')

describe('budgetPeriodRange', () => {
  it('uses the calendar month for monthly budgets', () => {
    expect(budgetPeriodRange('monthly', AS_OF)).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
    })
  })

  it('uses the calendar year for yearly budgets', () => {
    expect(budgetPeriodRange('yearly', AS_OF)).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    })
  })
})

describe('budgetProgress', () => {
  it('counts only expenses inside the current month', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 100_000 }),
      [
        tx({ transaction_date: '2026-02-28', amount: 9_000 }),
        tx({ transaction_date: '2026-03-01', amount: 30_000 }),
        tx({ transaction_date: '2026-03-31', amount: 10_000 }),
        tx({ transaction_date: '2026-04-01', amount: 50_000 }),
      ],
      AS_OF,
    )

    expect(progress).toEqual({ spent: 40_000, remaining: 60_000, pct: 40, over: false })
  })

  it('counts the whole calendar year for yearly budgets', () => {
    const progress = budgetProgress(
      budget({ category: 'Travel', period: 'yearly', amount: 500_000 }),
      [
        tx({ transaction_date: '2025-12-31', amount: 1_000, category: 'Travel' }),
        tx({ transaction_date: '2026-01-05', amount: 100_000, category: 'Travel' }),
        tx({ transaction_date: '2026-12-31', amount: 50_000, category: 'Travel' }),
        tx({ transaction_date: '2027-01-01', amount: 2_000, category: 'Travel' }),
      ],
      AS_OF,
    )

    expect(progress.spent).toBe(150_000)
    expect(progress.remaining).toBe(350_000)
    expect(progress.pct).toBe(30)
  })

  it('reports an over-budget category without clamping the percentage', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 30_000 }),
      [tx({ transaction_date: '2026-03-02', amount: 40_000 })],
      AS_OF,
    )

    expect(progress).toEqual({
      spent: 40_000,
      remaining: -10_000,
      pct: 133.3,
      over: true,
    })
  })

  it('ignores income, transfers, deleted rows, other categories, and other currencies', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 100_000 }),
      [
        tx({ transaction_date: '2026-03-02', amount: 1_000 }),
        tx({ transaction_date: '2026-03-03', amount: 9_000, type: 'income' }),
        tx({
          transaction_date: '2026-03-04',
          amount: 8_000,
          type: 'transfer',
          transfer_account: 'a2',
        }),
        tx({ transaction_date: '2026-03-05', amount: 7_000, deleted_at: '2026-03-06 00:00:00.000Z' }),
        tx({ transaction_date: '2026-03-06', amount: 6_000, category: 'Rent' }),
        tx({ transaction_date: '2026-03-07', amount: 5_000, currency: 'USD' }),
        tx({ transaction_date: '2026-03-08', amount: 2_000, currency: 'usd' }),
      ],
      AS_OF,
    )

    expect(progress.spent).toBe(1_000)
    expect(progress.over).toBe(false)
  })

  it('matches the budget currency case-insensitively and defaults to PHP', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 10_000, currency: 'php' }),
      [
        tx({ transaction_date: '2026-03-02', amount: 3_000 }),
        tx({ transaction_date: '2026-03-03', amount: 4_000, currency: 'USD' }),
      ],
      AS_OF,
    )

    expect(progress.spent).toBe(3_000)
  })

  it('rounds the percentage to one decimal', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 3 }),
      [tx({ transaction_date: '2026-03-02', amount: 1 })],
      AS_OF,
    )

    expect(progress.pct).toBe(33.3)
  })

  it('treats a zero envelope as 0% instead of dividing by zero', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 0 }),
      [tx({ transaction_date: '2026-03-02', amount: 500 })],
      AS_OF,
    )

    expect(progress).toEqual({ spent: 500, remaining: -500, pct: 0, over: true })
  })

  it('ignores a transaction that only matches on a timestamp suffix', () => {
    const progress = budgetProgress(
      budget({ category: 'Food', period: 'monthly', amount: 100_000 }),
      [
        tx({ transaction_date: '2026-02-28 23:59:59.000Z', amount: 11_000 }),
        tx({ transaction_date: '2026-03-01 00:00:00.000Z', amount: 22_000 }),
      ],
      AS_OF,
    )

    expect(progress.spent).toBe(22_000)
  })
})
