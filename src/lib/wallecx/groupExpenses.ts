import dayjs from 'dayjs'
import type { SplitExpense } from '@/types/wallecx/splits/types'

export interface ExpenseMonthBucket {
  /** `YYYY-MM`, or `undated` for rows with an invalid/missing date. */
  key: string
  /** Uppercase month name, e.g. `NOVEMBER`, or `UNDATED`. */
  label: string
  items: SplitExpense[]
}

/**
 * Group expenses into month buckets while preserving input order.
 *
 * Input arrives already sorted newest-first from PocketBase, so the first time a
 * month key appears fixes its position in the feed. Pure — safe to unit test and
 * to call with a sliced subset (feed chunking).
 */
export function groupExpensesByMonth(expenses: SplitExpense[]): ExpenseMonthBucket[] {
  const buckets: ExpenseMonthBucket[] = []
  const byKey = new Map<string, ExpenseMonthBucket>()

  for (const expense of expenses) {
    const date = expense.expense_date ? dayjs(expense.expense_date) : null
    const valid = !!date && date.isValid()
    const key = valid ? date.format('YYYY-MM') : 'undated'

    let bucket = byKey.get(key)
    if (!bucket) {
      bucket = {
        key,
        label: valid ? date.format('MMMM').toUpperCase() : 'UNDATED',
        items: [],
      }
      byKey.set(key, bucket)
      buckets.push(bucket)
    }
    bucket.items.push(expense)
  }

  return buckets
}
