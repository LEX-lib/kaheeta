import { describe, it, expect } from 'vitest'
import dayjs from 'dayjs'
import { buildFinanceOverview, pickOverviewCurrency } from './overview'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import type { FinanceBudget } from '@/types/finance/budgets/types'

let seq = 0

function tx(
  partial: Partial<FinanceTransaction> & Pick<FinanceTransaction, 'transaction_date'>,
): FinanceTransaction {
  seq += 1
  return {
    id: `t${seq}`,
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

function budget(
  partial: Partial<FinanceBudget> & Pick<FinanceBudget, 'category' | 'period' | 'amount'>,
): FinanceBudget {
  seq += 1
  return {
    id: `b${seq}`,
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'kaheeta_budgets',
    collectionName: 'kaheeta_budgets',
    user: 'u1',
    currency: 'PHP',
    ...partial,
  } as FinanceBudget
}

const NOW = dayjs('2026-03-15T12:00:00')

describe('buildFinanceOverview', () => {
  it('sums only the current calendar month for spend, including month boundaries', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-02-28', amount: 40 }),
        tx({ transaction_date: '2026-03-01', amount: 10 }),
        tx({ transaction_date: '2026-03-31', amount: 5 }),
        tx({ transaction_date: '2026-04-01', amount: 99 }),
      ],
      [],
      NOW,
    )

    expect(overview.monthSpend).toBe(15)
    expect(overview.previousMonthSpend).toBe(40)
  })

  it('keeps a date-only value stable even when PocketBase appends a time part', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-03-01 00:00:00.000Z', amount: 25 }),
        tx({ transaction_date: '2026-02-28 23:59:59.000Z', amount: 10 }),
      ],
      [],
      NOW,
    )

    expect(overview.monthSpend).toBe(25)
    expect(overview.previousMonthSpend).toBe(10)
  })

  it('returns a null delta when the previous month had no spend', () => {
    const overview = buildFinanceOverview(
      [tx({ transaction_date: '2026-03-02', amount: 25 })],
      [],
      NOW,
    )

    expect(overview.previousMonthSpend).toBe(0)
    expect(overview.deltaPct).toBeNull()
  })

  it('computes the percentage delta against the previous month', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-02-10', amount: 100 }),
        tx({ transaction_date: '2026-03-10', amount: 150 }),
      ],
      [],
      NOW,
    )

    expect(overview.deltaPct).toBeCloseTo(50)
  })

  it('reports current-month income and net cash flow', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-03-02', type: 'income', amount: 1000 }),
        tx({ transaction_date: '2026-03-03', type: 'expense', amount: 250 }),
        tx({ transaction_date: '2026-02-03', type: 'income', amount: 999 }),
      ],
      [],
      NOW,
    )

    expect(overview.monthIncome).toBe(1000)
    expect(overview.netCashFlow).toBe(750)
  })

  it('counts monthly budgets only and excludes yearly categories from spent', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-03-02', amount: 30, category: 'Food' }),
        tx({ transaction_date: '2026-03-03', amount: 70, category: 'Transport' }),
        tx({ transaction_date: '2026-02-03', amount: 500, category: 'Food' }),
      ],
      [
        budget({ category: 'Food', period: 'monthly', amount: 200 }),
        budget({ category: 'Transport', period: 'yearly', amount: 900 }),
      ],
      NOW,
    )

    expect(overview.budget.hasBudgets).toBe(true)
    expect(overview.budget.total).toBe(200)
    // The yearly Transport budget does not budget Transport spend this month.
    expect(overview.budget.spent).toBe(30)
    expect(overview.budget.left).toBe(170)
  })

  it('excludes spending in categories without a monthly budget', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-03-02', amount: 30, category: 'Food' }),
        tx({ transaction_date: '2026-03-03', amount: 70, category: 'Travel' }),
        tx({ transaction_date: '2026-03-04', amount: 15, category: undefined }),
      ],
      [budget({ category: 'Food', period: 'monthly', amount: 200 })],
      NOW,
    )

    expect(overview.budget.spent).toBe(30)
  })

  it('reports no budgets when only yearly budgets exist', () => {
    const overview = buildFinanceOverview(
      [tx({ transaction_date: '2026-03-02', amount: 10, category: 'Food' })],
      [budget({ category: 'Food', period: 'yearly', amount: 500 })],
      NOW,
    )

    expect(overview.budget).toEqual({
      hasBudgets: false,
      total: 0,
      spent: 0,
      left: 0,
    })
  })

  it('reports a negative budget left when spending exceeds the monthly total', () => {
    const overview = buildFinanceOverview(
      [tx({ transaction_date: '2026-03-04', amount: 150, category: 'Food' })],
      [budget({ category: 'Food', period: 'monthly', amount: 100 })],
      NOW,
    )

    expect(overview.budget.left).toBe(-50)
  })

  it('produces six contiguous monthly buckets, oldest first, including zero months', () => {
    const overview = buildFinanceOverview(
      [tx({ transaction_date: '2025-11-05', amount: 42 })],
      [],
      dayjs('2026-01-15T12:00:00'),
    )

    expect(overview.trend.map((point) => point.key)).toEqual([
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
    ])
    expect(overview.trend.map((point) => point.label)).toEqual([
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
      'Jan',
    ])
    expect(overview.trend[3]?.total).toBe(42)
    expect(overview.trend.filter((point) => point.total === 0)).toHaveLength(5)
  })

  it('sorts recent by date desc then created desc and caps at five', () => {
    const records = [
      tx({ transaction_date: '2026-03-01', amount: 1, description: 'a' }),
      tx({ transaction_date: '2026-03-10', amount: 2, description: 'b' }),
      tx({
        transaction_date: '2026-03-10',
        created: '2026-03-11 00:00:00.000Z',
        amount: 3,
        description: 'c',
      }),
      tx({ transaction_date: '2026-02-20', amount: 4, description: 'd' }),
      tx({ transaction_date: '2026-01-15', amount: 5, description: 'e' }),
      tx({ transaction_date: '2025-12-25', amount: 6, description: 'f' }),
    ]

    const overview = buildFinanceOverview(records, [], NOW)

    expect(overview.recent.map((record) => record.description)).toEqual([
      'c',
      'b',
      'a',
      'd',
      'e',
    ])
  })

  it('excludes transfers from spend, income, trend, budget spent and recent', () => {
    const overview = buildFinanceOverview(
      [
        tx({ transaction_date: '2026-03-02', type: 'transfer', amount: 5000 }),
        tx({ transaction_date: '2026-03-02', type: 'transfer', amount: 5000 }),
        tx({ transaction_date: '2026-03-03', type: 'expense', amount: 25, category: 'Food' }),
      ],
      [budget({ category: 'Food', period: 'monthly', amount: 100 })],
      NOW,
    )

    expect(overview.monthSpend).toBe(25)
    expect(overview.previousMonthSpend).toBe(0)
    expect(overview.monthIncome).toBe(0)
    expect(overview.netCashFlow).toBe(-25)
    expect(overview.budget.spent).toBe(25)
    expect(overview.trend.at(-1)?.total).toBe(25)
    expect(overview.recent.map((record) => record.type)).toEqual(['expense'])
  })

  it('excludes soft-deleted rows everywhere', () => {
    const overview = buildFinanceOverview(
      [
        tx({
          transaction_date: '2026-03-02',
          type: 'expense',
          amount: 30,
          category: 'Food',
          deleted_at: '2026-03-05 00:00:00.000Z',
        }),
        tx({
          transaction_date: '2026-02-02',
          type: 'expense',
          amount: 40,
          deleted_at: '2026-02-05 00:00:00.000Z',
        }),
        tx({
          transaction_date: '2026-03-04',
          type: 'income',
          amount: 900,
          deleted_at: '2026-03-05 00:00:00.000Z',
        }),
        tx({ transaction_date: '2026-03-06', type: 'expense', amount: 10, category: 'Food' }),
      ],
      [budget({ category: 'Food', period: 'monthly', amount: 100 })],
      NOW,
    )

    expect(overview.monthSpend).toBe(10)
    expect(overview.previousMonthSpend).toBe(0)
    expect(overview.monthIncome).toBe(0)
    expect(overview.budget.spent).toBe(10)
    expect(overview.trend.at(-1)?.total).toBe(10)
    expect(overview.recent).toHaveLength(1)
    expect(overview.recent[0]?.amount).toBe(10)
  })

  it('handles empty inputs', () => {
    const overview = buildFinanceOverview([], [], NOW)

    expect(overview).toMatchObject({
      monthSpend: 0,
      previousMonthSpend: 0,
      deltaPct: null,
      monthIncome: 0,
      netCashFlow: 0,
      budget: { hasBudgets: false, total: 0, spent: 0, left: 0 },
      recent: [],
    })
    expect(overview.trend).toHaveLength(6)
    expect(overview.trend.every((point) => point.total === 0)).toBe(true)
  })

  it('never sums across currencies and picks the active display currency', () => {
    const transactions = [
      tx({ transaction_date: '2026-03-10', amount: 10_000, currency: 'PHP' }),
      tx({ transaction_date: '2026-03-11', amount: 50_000, currency: 'USD' }),
    ]
    const budgets = [
      budget({ category: 'Food', period: 'monthly', amount: 20_000, currency: 'PHP' }),
      budget({ category: 'Food', period: 'monthly', amount: 100_000, currency: 'USD' }),
    ]

    expect(pickOverviewCurrency(transactions, budgets)).toBe('USD')

    const usd = buildFinanceOverview(transactions, budgets, NOW, 'USD')
    expect(usd.monthSpend).toBe(50_000)
    expect(usd.budget.total).toBe(100_000)

    const php = buildFinanceOverview(transactions, budgets, NOW, 'PHP')
    expect(php.monthSpend).toBe(10_000)
    expect(php.budget.total).toBe(20_000)
  })
})
