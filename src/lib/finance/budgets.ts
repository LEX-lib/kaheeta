import type { Dayjs } from 'dayjs'
import type { BudgetPeriod, FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Budget progress math.
 *
 * Pure: no PocketBase, no refs, no clocks. Budgets are measured against the
 * **current** calendar window of `asOf`, matching `reports.ts`: a monthly
 * budget resets on the 1st, a yearly budget on Jan 1.
 *
 * Amounts are integer minor units and nothing is ever summed across
 * currencies: a budget only counts expenses in its own currency.
 */

export interface BudgetProgress {
  /** Matching expenses inside the period, integer minor units. */
  spent: number
  /** `amount - spent`; negative once the budget is exceeded. */
  remaining: number
  /** Percent of the envelope used, rounded to 1 decimal; may exceed 100. */
  pct: number
  over: boolean
}

function toMinor(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

function currencyCode(value: string | undefined): string {
  return (value ?? '').toUpperCase()
}

/** Inclusive `YYYY-MM-DD` bounds of the budget's calendar window at `asOf`. */
export function budgetPeriodRange(
  period: BudgetPeriod,
  asOf: Dayjs,
): { from: string; to: string } {
  const yearly = period === 'yearly'
  const start = yearly ? asOf.startOf('year') : asOf.startOf('month')
  const end = yearly ? asOf.endOf('year') : asOf.endOf('month')
  return {
    from: start.format('YYYY-MM-DD'),
    to: end.format('YYYY-MM-DD'),
  }
}

/**
 * Spent / remaining / percent for one budget.
 *
 * Only non-deleted `expense` rows count — income and transfers never consume a
 * category envelope. Category and currency must both match; the currency
 * comparison is case-insensitive and defaults to `PHP` for legacy rows.
 *
 * `pct` is deliberately not clamped: the UI uses values above 100 to show how
 * far over budget a category is. A zero/negative envelope yields `0` rather
 * than `Infinity`.
 */
export function budgetProgress(
  budget: FinanceBudget,
  transactions: FinanceTransaction[],
  asOf: Dayjs,
): BudgetProgress {
  const { from, to } = budgetPeriodRange(budget.period, asOf)
  const category = (budget.category ?? '').trim()
  const currency = currencyCode(budget.currency) || 'PHP'

  let spent = 0
  for (const tx of transactions) {
    if (tx.deleted_at) continue
    if (tx.type !== 'expense') continue
    if ((tx.category ?? '').trim() !== category) continue
    if ((currencyCode(tx.currency) || 'PHP') !== currency) continue

    const date = (tx.transaction_date ?? '').slice(0, 10)
    if (date < from || date > to) continue

    spent += toMinor(tx.amount)
  }

  const amount = toMinor(budget.amount)

  return {
    spent,
    remaining: amount - spent,
    pct: amount > 0 ? Math.round((spent / amount) * 1000) / 10 : 0,
    over: spent > amount,
  }
}
