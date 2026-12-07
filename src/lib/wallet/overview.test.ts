import { describe, it, expect } from 'vitest'
import dayjs from 'dayjs'
import { buildOverview } from './overview'
import type { Expenses } from '@/types/wallecx/expenses/types'
import type { ExpenseBudget } from '@/types/wallecx/expense-budgets/types'

let seq = 0

function expense(
  partial: Partial<Expenses> & Pick<Expenses, 'expense_date'>,
): Expenses {
  seq += 1
  return {
    id: `e${seq}`,
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'wallecx_expenses',
    collectionName: 'wallecx_expenses',
    user: 'u1',
    amount: 0,
    category: 'Food',
    description: 'Test expense',
    ...partial,
  } as Expenses
}

function budget(
  partial: Partial<ExpenseBudget> & Pick<ExpenseBudget, 'category' | 'budget_type' | 'amount'>,
): ExpenseBudget {
  seq += 1
  return {
    id: `b${seq}`,
    created: '',
    updated: '',
    collectionId: 'wallecx_expense_budgets',
    collectionName: 'wallecx_expense_budgets',
    user: 'u1',
    ...partial,
  } as ExpenseBudget
}

const NOW = dayjs('2026-03-15T12:00:00')

describe('buildOverview', () => {
  it('sums only the current calendar month', () => {
    const summary = buildOverview(
      [
        expense({ expense_date: '2026-02-28', amount: 40 }),
        expense({ expense_date: '2026-03-01', amount: 10 }),
        expense({ expense_date: '2026-03-31', amount: 5 }),
        expense({ expense_date: '2026-04-01', amount: 99 }),
      ],
      [],
      NOW,
    )

    expect(summary.monthSpend).toBe(15)
    expect(summary.previousMonthSpend).toBe(40)
  })

  it('returns null delta when the previous month had no spend', () => {
    const summary = buildOverview(
      [expense({ expense_date: '2026-03-02', amount: 25 })],
      [],
      NOW,
    )

    expect(summary.previousMonthSpend).toBe(0)
    expect(summary.deltaPct).toBeNull()
  })

  it('computes the percentage delta against the previous month', () => {
    const summary = buildOverview(
      [
        expense({ expense_date: '2026-02-10', amount: 100 }),
        expense({ expense_date: '2026-03-10', amount: 150 }),
      ],
      [],
      NOW,
    )

    expect(summary.deltaPct).toBeCloseTo(50)
  })

  it('counts monthly budgets only and excludes unbudgeted categories from spent', () => {
    const summary = buildOverview(
      [
        expense({ expense_date: '2026-03-02', amount: 30, category: 'Food' }),
        expense({ expense_date: '2026-03-03', amount: 70, category: 'Transport' }),
        expense({ expense_date: '2026-02-03', amount: 500, category: 'Food' }),
      ],
      [
        budget({ category: 'Food', budget_type: 'monthly', amount: 200 }),
        budget({ category: 'Transport', budget_type: 'yearly', amount: 900 }),
      ],
      NOW,
    )

    expect(summary.budget.hasBudgets).toBe(true)
    expect(summary.budget.total).toBe(200)
    // Yearly Transport budget does not include Transport spend in "this month".
    expect(summary.budget.spent).toBe(30)
    expect(summary.budget.left).toBe(170)
  })

  it('reports no budgets when only yearly budgets exist', () => {
    const summary = buildOverview(
      [expense({ expense_date: '2026-03-02', amount: 10, category: 'Food' })],
      [budget({ category: 'Food', budget_type: 'yearly', amount: 500 })],
      NOW,
    )

    expect(summary.budget.hasBudgets).toBe(false)
    expect(summary.budget.total).toBe(0)
    expect(summary.budget.spent).toBe(0)
    expect(summary.budget.left).toBe(0)
  })

  it('produces six contiguous monthly buckets, oldest first, including zero months', () => {
    const summary = buildOverview(
      [expense({ expense_date: '2025-11-05', amount: 42 })],
      [],
      dayjs('2026-01-15T12:00:00'),
    )

    expect(summary.trend.map((point) => point.key)).toEqual([
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
    ])
    expect(summary.trend.map((point) => point.label)).toEqual([
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
      'Jan',
    ])
    expect(summary.trend[3]?.total).toBe(42)
    expect(summary.trend.filter((point) => point.total === 0)).toHaveLength(5)
  })

  it('sorts recent by date desc then created desc and caps at five', () => {
    const records = [
      expense({ expense_date: '2026-03-01', amount: 1, description: 'a' }),
      expense({ expense_date: '2026-03-10', amount: 2, description: 'b' }),
      expense({
        expense_date: '2026-03-10',
        created: '2026-03-11 00:00:00.000Z',
        amount: 3,
        description: 'c',
      }),
      expense({ expense_date: '2026-02-20', amount: 4, description: 'd' }),
      expense({ expense_date: '2026-01-15', amount: 5, description: 'e' }),
      expense({ expense_date: '2025-12-25', amount: 6, description: 'f' }),
    ]

    const summary = buildOverview(records, [], NOW)

    expect(summary.recent).toHaveLength(5)
    expect(summary.recent.map((record) => record.description)).toEqual([
      'c',
      'b',
      'a',
      'd',
      'e',
    ])
  })

  it('reports a negative budget left when spending exceeds the monthly total', () => {
    const summary = buildOverview(
      [expense({ expense_date: '2026-03-04', amount: 150, category: 'Food' })],
      [budget({ category: 'Food', budget_type: 'monthly', amount: 100 })],
      NOW,
    )

    expect(summary.budget).toEqual({
      hasBudgets: true,
      total: 100,
      spent: 150,
      left: -50,
    })
  })

  it('handles empty inputs', () => {
    const summary = buildOverview([], [], NOW)

    expect(summary).toMatchObject({
      monthSpend: 0,
      previousMonthSpend: 0,
      deltaPct: null,
      budget: { hasBudgets: false, total: 0, spent: 0, left: 0 },
      recent: [],
    })
    expect(summary.trend).toHaveLength(6)
    expect(summary.trend.every((point) => point.total === 0)).toBe(true)
  })
})
