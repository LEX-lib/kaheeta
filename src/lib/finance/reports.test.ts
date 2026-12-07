import { describe, expect, it } from 'vitest'
import dayjs from 'dayjs'
import { buildReport, getPreviousRange, UNCATEGORIZED } from '@/lib/finance/reports'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

function makeTx(overrides: Partial<FinanceTransaction> = {}): FinanceTransaction {
  return {
    id: 'tx',
    collectionId: 'pbc_test',
    collectionName: 'kaheeta_transactions',
    created: '2026-03-01 00:00:00Z',
    updated: '2026-03-01 00:00:00Z',
    user: 'user-1',
    account: 'acc-1',
    type: 'expense',
    amount: 10_000,
    currency: 'PHP',
    category: 'Food',
    description: 'Lunch',
    transaction_date: '2026-03-10',
    source: 'manual',
    client_id: 'client-1',
    ...overrides,
  }
}

function makeBudget(overrides: Partial<FinanceBudget> = {}): FinanceBudget {
  return {
    id: 'budget-1',
    collectionId: 'pbc_test',
    collectionName: 'kaheeta_budgets',
    created: '2026-03-01 00:00:00Z',
    updated: '2026-03-01 00:00:00Z',
    user: 'user-1',
    category: 'Food',
    period: 'monthly',
    amount: 50_000,
    currency: 'PHP',
    ...overrides,
  }
}

function range(from: string, to: string) {
  return { from: dayjs(from).startOf('day'), to: dayjs(to).endOf('day') }
}

const NOW = dayjs('2026-03-15')

describe('buildReport totals', () => {
  it('excludes transfers and soft-deleted rows from totals and categories', () => {
    const report = buildReport(
      [
        makeTx({ id: 'expense', type: 'expense', amount: 10_000 }),
        makeTx({ id: 'income', type: 'income', amount: 50_000, category: undefined }),
        makeTx({ id: 'transfer', type: 'transfer', amount: 20_000, category: undefined }),
        makeTx({
          id: 'deleted',
          type: 'expense',
          amount: 3_000,
          deleted_at: '2026-03-02 00:00:00Z',
        }),
      ],
      [],
      range('2026-03-01', '2026-03-31'),
      NOW,
    )

    expect(report.totals).toEqual({ income: 50_000, expense: 10_000, net: 40_000 })
    expect(report.byCategory).toEqual([{ category: 'Food', amount: 10_000, share: 1 }])
  })

  it('treats an empty deleted_at as an active row', () => {
    const report = buildReport(
      [makeTx({ id: 'active', amount: 4_000, deleted_at: '' })],
      [],
      range('2026-03-01', '2026-03-31'),
      NOW,
    )

    expect(report.totals.expense).toBe(4_000)
  })

  it('returns zeros and no categories for an empty input', () => {
    const report = buildReport([], [], range('2026-03-01', '2026-03-31'), NOW)

    expect(report.totals).toEqual({ income: 0, expense: 0, net: 0 })
    expect(report.byCategory).toEqual([])
    expect(report.budgetProgress).toEqual([])
    expect(report.previous).toEqual({ income: 0, expense: 0, net: 0, deltaPct: null })
  })

  it('still emits budget rows with zero spend for an empty input', () => {
    const report = buildReport(
      [],
      [makeBudget({ period: 'yearly', amount: 400_000 })],
      range('2026-03-01', '2026-03-31'),
      NOW,
    )

    expect(report.budgetProgress).toEqual([
      { category: 'Food', period: 'yearly', budget: 400_000, spent: 0, left: 400_000, over: false },
    ])
  })
})

describe('buildReport category breakdown', () => {
  it('groups by category, sorts by amount desc, and computes shares', () => {
    const report = buildReport(
      [
        makeTx({ id: 'a', amount: 6_000, category: 'Food' }),
        makeTx({ id: 'b', amount: 3_000, category: 'Food' }),
        makeTx({ id: 'c', amount: 2_000, category: 'Transport' }),
        makeTx({ id: 'd', amount: 1_000, category: '' }),
        makeTx({ id: 'e', amount: 9_000, type: 'income', category: 'Food' }),
      ],
      [],
      range('2026-03-01', '2026-03-31'),
      NOW,
    )

    expect(report.byCategory.map((entry) => [entry.category, entry.amount])).toEqual([
      ['Food', 9_000],
      ['Transport', 2_000],
      [UNCATEGORIZED, 1_000],
    ])
    expect(report.byCategory[0]?.share).toBeCloseTo(0.75)
    expect(report.byCategory[1]?.share).toBeCloseTo(0.1667, 3)
    expect(report.byCategory[2]?.share).toBeCloseTo(0.0833, 3)
  })

  it('only includes expenses that fall inside the inclusive range', () => {
    const report = buildReport(
      [
        makeTx({ id: 'before', transaction_date: '2026-02-28', amount: 1_000 }),
        makeTx({ id: 'from', transaction_date: '2026-03-01', amount: 1_000 }),
        makeTx({
          id: 'to',
          transaction_date: '2026-03-31 00:00:00.000Z',
          amount: 1_000,
        }),
        makeTx({ id: 'after', transaction_date: '2026-04-01', amount: 1_000 }),
      ],
      [],
      range('2026-03-01', '2026-03-31'),
      NOW,
    )

    expect(report.totals.expense).toBe(2_000)
    expect(report.byCategory).toEqual([{ category: 'Food', amount: 2_000, share: 1 }])
  })
})

describe('buildReport budget progress', () => {
  it('measures monthly budgets against the current month and yearly budgets against the current year', () => {
    const report = buildReport(
      [
        makeTx({ id: 'mar', transaction_date: '2026-03-05', amount: 30_000 }),
        makeTx({ id: 'jan', transaction_date: '2026-01-20', amount: 60_000 }),
        makeTx({ id: 'feb', transaction_date: '2026-02-10', amount: 15_000 }),
        makeTx({ id: 'last-year', transaction_date: '2025-02-11', amount: 20_000 }),
        makeTx({
          id: 'refund',
          type: 'income',
          transaction_date: '2026-03-06',
          amount: 99_999,
        }),
      ],
      [
        makeBudget({ id: 'monthly', period: 'monthly', amount: 50_000 }),
        makeBudget({ id: 'yearly', period: 'yearly', amount: 400_000 }),
      ],
      // Deliberately an old report range: budgets still track today's month/year.
      range('2025-01-01', '2025-01-31'),
      NOW,
    )

    const monthly = report.budgetProgress.find((entry) => entry.period === 'monthly')
    const yearly = report.budgetProgress.find((entry) => entry.period === 'yearly')

    expect(monthly).toEqual({
      category: 'Food',
      period: 'monthly',
      budget: 50_000,
      spent: 30_000,
      left: 20_000,
      over: false,
    })
    expect(yearly).toEqual({
      category: 'Food',
      period: 'yearly',
      budget: 400_000,
      spent: 105_000,
      left: 295_000,
      over: false,
    })
  })

  it('flags over-budget rows and lists them first', () => {
    const report = buildReport(
      [
        makeTx({ id: 'food', amount: 30_000, category: 'Food' }),
        makeTx({ id: 'transport', amount: 9_000, category: 'Transport' }),
      ],
      [
        makeBudget({ id: 'food', category: 'Food', amount: 50_000 }),
        makeBudget({ id: 'transport', category: 'Transport', amount: 5_000 }),
      ],
      range('2026-03-01', '2026-03-31'),
      NOW,
    )

    expect(report.budgetProgress[0]).toEqual({
      category: 'Transport',
      period: 'monthly',
      budget: 5_000,
      spent: 9_000,
      left: -4_000,
      over: true,
    })
    expect(report.budgetProgress[1]?.over).toBe(false)
  })
})

describe('buildReport previous period', () => {
  it('compares against the immediately preceding equal-length range', () => {
    const report = buildReport(
      [
        makeTx({ id: 'current', transaction_date: '2026-03-12', amount: 30_000 }),
        // Previous window for Mar 10–Mar 13 is Mar 6–Mar 9.
        makeTx({ id: 'previous-expense', transaction_date: '2026-03-08', amount: 20_000 }),
        makeTx({
          id: 'previous-income',
          type: 'income',
          transaction_date: '2026-03-09',
          amount: 50_000,
        }),
        makeTx({ id: 'too-old', transaction_date: '2026-03-05', amount: 99_000 }),
      ],
      [],
      range('2026-03-10', '2026-03-13'),
      NOW,
    )

    expect(report.totals).toEqual({ income: 0, expense: 30_000, net: -30_000 })
    expect(report.previous).toEqual({
      income: 50_000,
      expense: 20_000,
      net: 30_000,
      deltaPct: 50,
    })
  })

  it('returns a null delta when the previous period had no spending', () => {
    const report = buildReport(
      [makeTx({ id: 'current', transaction_date: '2026-03-12', amount: 10_000 })],
      [],
      range('2026-03-10', '2026-03-13'),
      NOW,
    )

    expect(report.previous.deltaPct).toBeNull()
    expect(report.previous.expense).toBe(0)
  })
})

describe('getPreviousRange', () => {
  it('keeps the same inclusive day count', () => {
    const previous = getPreviousRange(range('2026-03-01', '2026-03-31'))

    expect(previous.from.format('YYYY-MM-DD')).toBe('2026-01-29')
    expect(previous.to.format('YYYY-MM-DD')).toBe('2026-02-28')
  })

  it('maps a single day to the day before', () => {
    const previous = getPreviousRange(range('2026-03-15', '2026-03-15'))

    expect(previous.from.format('YYYY-MM-DD')).toBe('2026-03-14')
    expect(previous.to.format('YYYY-MM-DD')).toBe('2026-03-14')
  })
})
