import type { FinanceBudget } from '@/types/finance/budgets/types'

/** Strip read-only fields before create/update on `kaheeta_budgets`. */
export function mapToUpdateFinanceBudget(record: FinanceBudget): {
  category: string
  period: FinanceBudget['period']
  amount: number
  currency: string
  legacy_id: string
} {
  return {
    category: record.category,
    period: record.period,
    amount: record.amount,
    currency: record.currency,
    legacy_id: record.legacy_id ?? '',
  }
}
