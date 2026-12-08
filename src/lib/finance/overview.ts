import dayjs, { type Dayjs } from 'dayjs'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import type { FinanceBudget } from '@/types/finance/budgets/types'

export interface TrendPoint {
  /** Calendar month key, `YYYY-MM`. */
  key: string
  /** Short label shown on the chart axis, e.g. "Jul". */
  label: string
  /** Expense total for the month, integer minor units. */
  total: number
}

export interface BudgetSummary {
  hasBudgets: boolean
  total: number
  spent: number
  left: number
}

export interface FinanceOverview {
  /** Current-month expenses, integer minor units. */
  monthSpend: number
  /** Previous-month expenses, integer minor units. */
  previousMonthSpend: number
  /** Percent change vs the previous month, or `null` when there was no prior spend. */
  deltaPct: number | null
  /** Current-month income, integer minor units. */
  monthIncome: number
  /** `monthIncome - monthSpend`, integer minor units. */
  netCashFlow: number
  budget: BudgetSummary
  /** Six monthly expense buckets, oldest first, ending with the current month. */
  trend: TrendPoint[]
  /** Most recent non-deleted, non-transfer transactions. */
  recent: FinanceTransaction[]
}

const TREND_MONTHS = 6
const RECENT_LIMIT = 5

interface MonthRange {
  /** Inclusive `YYYY-MM-DD`. */
  start: string
  /** Exclusive `YYYY-MM-DD`. */
  end: string
}

function toAmount(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

/**
 * Take the calendar day from a PocketBase date value.
 *
 * Transactions store `YYYY-MM-DD`, but PocketBase may round-trip a date-only
 * field as `YYYY-MM-DD 00:00:00.000Z`. Slicing avoids parsing, so a UTC offset
 * can never shift a transaction into the neighbouring month.
 */
function dateOnly(value: string | undefined): string {
  return (value ?? '').slice(0, 10)
}

function monthRange(now: Dayjs, offset = 0): MonthRange {
  const month = now.subtract(offset, 'month')
  return {
    start: month.startOf('month').format('YYYY-MM-DD'),
    end: month.add(1, 'month').startOf('month').format('YYYY-MM-DD'),
  }
}

/** Inclusive start / exclusive end comparison on `YYYY-MM-DD` strings. */
function isWithin(date: string | undefined, range: MonthRange): boolean {
  const day = dateOnly(date)
  return day !== '' && day >= range.start && day < range.end
}

function isActive(transaction: FinanceTransaction): boolean {
  return !transaction.deleted_at
}

/**
 * Build the Phase 3 overview contract from ledger rows and budgets.
 *
 * Every amount is an integer in minor units (centavos) — never a float and
 * never a major-unit string. Soft-deleted rows and transfers are excluded from
 * spend, income, budgets, the trend, and recent activity; transfers only move
 * money between accounts and would otherwise double-count.
 *
 * Pure: no PocketBase, no refs, no side effects. `now` is injectable so month
 * boundaries are deterministic in tests.
 */
/** Pick the currency with the most activity for the Overview display. */
export function pickOverviewCurrency(
  transactions: FinanceTransaction[],
  budgets: FinanceBudget[],
): string {
  const weights = new Map<string, number>()
  for (const transaction of transactions) {
    if (!isActive(transaction) || transaction.type === 'transfer') continue
    const code = (transaction.currency || 'PHP').toUpperCase()
    weights.set(code, (weights.get(code) ?? 0) + Math.abs(toAmount(transaction.amount)))
  }
  if (weights.size > 0) {
    const [code] = [...weights.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0] ?? []
    if (code) return code
  }

  const budgetCurrencies = new Set(
    budgets.map((budget) => (budget.currency || 'PHP').toUpperCase()),
  )
  if (budgetCurrencies.size === 1) {
    const [code] = [...budgetCurrencies]
    if (code) return code
  }
  return 'PHP'
}

export function buildFinanceOverview(
  transactions: FinanceTransaction[],
  budgets: FinanceBudget[],
  now: Dayjs = dayjs(),
  currency = 'PHP',
): FinanceOverview {
  // Never sum across currencies: the dashboard shows one display currency.
  const code = (currency || 'PHP').toUpperCase()
  const scopedTransactions = transactions.filter(
    (transaction) => (transaction.currency || 'PHP').toUpperCase() === code,
  )
  const scopedBudgets = budgets.filter(
    (budget) => (budget.currency || 'PHP').toUpperCase() === code,
  )

  const currentRange = monthRange(now)
  const previousRange = monthRange(now, 1)

  let monthSpend = 0
  let previousMonthSpend = 0
  let monthIncome = 0

  for (const transaction of scopedTransactions) {
    if (!isActive(transaction) || transaction.type === 'transfer') continue

    const amount = toAmount(transaction.amount)
    if (transaction.type === 'expense') {
      if (isWithin(transaction.transaction_date, currentRange)) monthSpend += amount
      if (isWithin(transaction.transaction_date, previousRange)) previousMonthSpend += amount
    } else if (transaction.type === 'income') {
      if (isWithin(transaction.transaction_date, currentRange)) monthIncome += amount
    }
  }

  const deltaPct =
    previousMonthSpend === 0
      ? null
      : ((monthSpend - previousMonthSpend) / previousMonthSpend) * 100

  // Only monthly budgets define "this month's" envelope; yearly budgets are a
  // separate view and must not dilute the monthly spent total.
  const monthlyBudgets = scopedBudgets.filter((budget) => budget.period === 'monthly')
  const budgetedCategories = new Set(monthlyBudgets.map((budget) => budget.category))
  const budgetTotal = monthlyBudgets.reduce((sum, budget) => sum + toAmount(budget.amount), 0)

  let budgetSpent = 0
  if (budgetedCategories.size > 0) {
    for (const transaction of scopedTransactions) {
      if (!isActive(transaction) || transaction.type !== 'expense') continue
      if (!isWithin(transaction.transaction_date, currentRange)) continue
      if (!transaction.category || !budgetedCategories.has(transaction.category)) continue
      budgetSpent += toAmount(transaction.amount)
    }
  }

  const trend: TrendPoint[] = []
  for (let offset = TREND_MONTHS - 1; offset >= 0; offset -= 1) {
    const month = now.subtract(offset, 'month')
    const range = monthRange(now, offset)
    let total = 0
    for (const transaction of scopedTransactions) {
      if (!isActive(transaction) || transaction.type !== 'expense') continue
      if (isWithin(transaction.transaction_date, range)) total += toAmount(transaction.amount)
    }
    trend.push({
      key: month.format('YYYY-MM'),
      label: month.format('MMM'),
      total,
    })
  }

  const recent = scopedTransactions
    .filter((transaction) => isActive(transaction) && transaction.type !== 'transfer')
    .sort((a, b) => {
      const byDate = dateOnly(b.transaction_date).localeCompare(dateOnly(a.transaction_date))
      return byDate !== 0 ? byDate : b.created.localeCompare(a.created)
    })
    .slice(0, RECENT_LIMIT)

  return {
    monthSpend,
    previousMonthSpend,
    deltaPct,
    monthIncome,
    netCashFlow: monthIncome - monthSpend,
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
