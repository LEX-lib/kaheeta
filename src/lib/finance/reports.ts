import type { Dayjs } from 'dayjs'
import type { BudgetPeriod, FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Report math for the Transactions → Reports tab.
 *
 * Pure: no PocketBase, no refs, no side effects. Amounts are integer minor
 * units and every date comparison is done on `YYYY-MM-DD` strings so a UTC
 * offset can never shift a transaction across a period boundary.
 *
 * Callers must pass a single-currency set of transactions/budgets — reports
 * never convert or sum across currencies (finance domain invariant). The view
 * filters to its display currency before calling in here.
 */

/** Bucket used for expenses whose `category` is empty. */
export const UNCATEGORIZED = 'Uncategorized'

export interface ReportRange {
  from: Dayjs
  to: Dayjs
}

export interface ReportTotals {
  income: number
  expense: number
  /** income - expense; transfers never contribute. */
  net: number
}

export interface CategoryBreakdown {
  category: string
  amount: number
  /** Fraction of the period's total expense, 0–1. */
  share: number
}

export interface BudgetProgressEntry {
  category: string
  period: BudgetPeriod
  budget: number
  spent: number
  /** budget - spent; negative when over budget. */
  left: number
  over: boolean
}

export interface PreviousPeriodSummary extends ReportTotals {
  /**
   * Expense change versus the immediately preceding equal-length range, as a
   * percentage. `null` when the previous range had no spending (no baseline).
   */
  deltaPct: number | null
}

export interface FinanceReport {
  totals: ReportTotals
  byCategory: CategoryBreakdown[]
  budgetProgress: BudgetProgressEntry[]
  previous: PreviousPeriodSummary
}

function toMinor(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

/** `YYYY-MM-DD` key. PocketBase date fields read back with a time suffix. */
function dateKey(value: string | undefined | null): string {
  return (value ?? '').slice(0, 10)
}

function rangeKeys(range: ReportRange): { fromKey: string; toKey: string } {
  return {
    fromKey: range.from.format('YYYY-MM-DD'),
    toKey: range.to.format('YYYY-MM-DD'),
  }
}

function isActive(tx: FinanceTransaction): boolean {
  return !tx.deleted_at
}

function inRange(tx: FinanceTransaction, fromKey: string, toKey: string): boolean {
  const key = dateKey(tx.transaction_date)
  return key >= fromKey && key <= toKey
}

/**
 * The range immediately before `range`, with the same inclusive day count.
 * A single-day range therefore maps to the previous day.
 */
export function getPreviousRange(range: ReportRange): ReportRange {
  const start = range.from.startOf('day')
  const end = range.to.startOf('day')
  const days = Math.max(1, end.diff(start, 'day') + 1)

  const previousEnd = start.subtract(1, 'day').endOf('day')
  const previousStart = previousEnd.startOf('day').subtract(days - 1, 'day').startOf('day')

  return { from: previousStart, to: previousEnd }
}

function totalsInRange(
  transactions: FinanceTransaction[],
  fromKey: string,
  toKey: string,
): ReportTotals {
  let income = 0
  let expense = 0

  for (const tx of transactions) {
    if (!isActive(tx)) continue
    if (!inRange(tx, fromKey, toKey)) continue
    if (tx.type === 'income') income += toMinor(tx.amount)
    else if (tx.type === 'expense') expense += toMinor(tx.amount)
    // Transfers move money between own accounts — never income or expense.
  }

  return { income, expense, net: income - expense }
}

function categoryBreakdown(
  transactions: FinanceTransaction[],
  fromKey: string,
  toKey: string,
  totalExpense: number,
): CategoryBreakdown[] {
  const totals = new Map<string, number>()

  for (const tx of transactions) {
    if (!isActive(tx) || tx.type !== 'expense') continue
    if (!inRange(tx, fromKey, toKey)) continue
    const category = tx.category?.trim() || UNCATEGORIZED
    totals.set(category, (totals.get(category) ?? 0) + toMinor(tx.amount))
  }

  return [...totals.entries()]
    .map(([category, amount]) => ({
      category,
      amount,
      share: totalExpense > 0 ? amount / totalExpense : 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category))
}

/**
 * Budget vs actual.
 *
 * Budgets track the **current** calendar month / year (`now`), not the report
 * range — a report for last month should still show how today's budgets are
 * doing. Monthly budgets are measured against this month, yearly budgets
 * against this year.
 */
function budgetProgress(
  transactions: FinanceTransaction[],
  budgets: FinanceBudget[],
  now: Dayjs,
): BudgetProgressEntry[] {
  const monthFrom = now.startOf('month').format('YYYY-MM-DD')
  const monthTo = now.endOf('month').format('YYYY-MM-DD')
  const yearFrom = now.startOf('year').format('YYYY-MM-DD')
  const yearTo = now.endOf('year').format('YYYY-MM-DD')

  const entries: BudgetProgressEntry[] = budgets.map((budget) => {
    const fromKey = budget.period === 'yearly' ? yearFrom : monthFrom
    const toKey = budget.period === 'yearly' ? yearTo : monthTo

    let spent = 0
    for (const tx of transactions) {
      if (!isActive(tx) || tx.type !== 'expense') continue
      if ((tx.category ?? '') !== budget.category) continue
      if (!inRange(tx, fromKey, toKey)) continue
      spent += toMinor(tx.amount)
    }

    const amount = toMinor(budget.amount)
    return {
      category: budget.category,
      period: budget.period,
      budget: amount,
      spent,
      left: amount - spent,
      over: spent > amount,
    }
  })

  // Over-budget rows first so the categories that need attention surface at
  // the top; ties fall back to name/period for a stable order.
  return entries.sort((a, b) => {
    if (a.over !== b.over) return a.over ? -1 : 1
    return a.category.localeCompare(b.category) || a.period.localeCompare(b.period)
  })
}

/**
 * Build the whole reports payload for `range`.
 *
 * - `transactions` may cover a wider window than `range`; everything is
 *   filtered here, so passing the fetch window is safe.
 * - Soft-deleted rows and transfers are excluded from totals and breakdowns.
 * - `now` is injectable so month/year budget boundaries are deterministic.
 */
export function buildReport(
  transactions: FinanceTransaction[],
  budgets: FinanceBudget[],
  range: ReportRange,
  now: Dayjs,
): FinanceReport {
  const { fromKey, toKey } = rangeKeys(range)
  const totals = totalsInRange(transactions, fromKey, toKey)

  const previousRange = getPreviousRange(range)
  const previousKeys = rangeKeys(previousRange)
  const previousTotals = totalsInRange(transactions, previousKeys.fromKey, previousKeys.toKey)

  const deltaPct =
    previousTotals.expense === 0
      ? null
      : ((totals.expense - previousTotals.expense) / previousTotals.expense) * 100

  return {
    totals,
    byCategory: categoryBreakdown(transactions, fromKey, toKey, totals.expense),
    budgetProgress: budgetProgress(transactions, budgets, now),
    previous: { ...previousTotals, deltaPct },
  }
}
