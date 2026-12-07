import dayjs, { type Dayjs } from 'dayjs'
import type { Expenses } from '@/types/wallecx/expenses/types'
import type { ExpenseBudget } from '@/types/wallecx/expense-budgets/types'

export interface TrendPoint {
  /** Calendar month key, `YYYY-MM`. */
  key: string
  /** Short label shown on the chart axis, e.g. "Jul". */
  label: string
  total: number
}

export interface BudgetSummary {
  hasBudgets: boolean
  total: number
  spent: number
  left: number
}

export interface OverviewSummary {
  monthSpend: number
  previousMonthSpend: number
  deltaPct: number | null
  budget: BudgetSummary
  trend: TrendPoint[]
  recent: Expenses[]
}

const TREND_MONTHS = 6
const RECENT_LIMIT = 5

function toAmount(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

function monthKey(date: string): string {
  // expense_date is a PocketBase date string (`YYYY-MM-DD…`). Slice instead of
  // parsing so a UTC offset never shifts an expense into the wrong month.
  return date.slice(0, 7)
}

function sumMonth(expenses: Expenses[], key: string): number {
  return expenses.reduce(
    (sum, expense) => (monthKey(expense.expense_date) === key ? sum + toAmount(expense.amount) : sum),
    0,
  )
}

/**
 * Build the Phase 1 overview contract from raw records.
 *
 * Pure: no PocketBase, no refs, no side effects. `now` is injectable so month
 * boundaries are deterministic in tests.
 */
export function buildOverview(
  expenses: Expenses[],
  budgets: ExpenseBudget[],
  now: Dayjs = dayjs(),
): OverviewSummary {
  const currentKey = now.format('YYYY-MM')
  const previousKey = now.subtract(1, 'month').format('YYYY-MM')

  const monthSpend = sumMonth(expenses, currentKey)
  const previousMonthSpend = sumMonth(expenses, previousKey)
  const deltaPct =
    previousMonthSpend === 0
      ? null
      : ((monthSpend - previousMonthSpend) / previousMonthSpend) * 100

  const monthlyBudgets = budgets.filter((budget) => budget.budget_type === 'monthly')
  const budgetedCategories = new Set(monthlyBudgets.map((budget) => budget.category))
  const budgetTotal = monthlyBudgets.reduce((sum, budget) => sum + toAmount(budget.amount), 0)
  const budgetSpent = expenses.reduce((sum, expense) => {
    if (monthKey(expense.expense_date) !== currentKey) return sum
    if (!budgetedCategories.has(expense.category)) return sum
    return sum + toAmount(expense.amount)
  }, 0)

  const trend: TrendPoint[] = []
  for (let offset = TREND_MONTHS - 1; offset >= 0; offset -= 1) {
    const month = now.subtract(offset, 'month')
    const key = month.format('YYYY-MM')
    trend.push({ key, label: month.format('MMM'), total: sumMonth(expenses, key) })
  }

  const recent = [...expenses]
    .sort((a, b) => {
      const byDate = b.expense_date.localeCompare(a.expense_date)
      return byDate !== 0 ? byDate : b.created.localeCompare(a.created)
    })
    .slice(0, RECENT_LIMIT)

  return {
    monthSpend,
    previousMonthSpend,
    deltaPct,
    budget: {
      hasBudgets: monthlyBudgets.length > 0,
      total: budgetTotal,
      spent: budgetSpent,
      left: budgetTotal - budgetSpent,
    },
    trend,
    recent,
  }
}
