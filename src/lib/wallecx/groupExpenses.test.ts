import { describe, it, expect } from 'vitest'
import { groupExpensesByMonth } from './groupExpenses'
import type { SplitExpense } from '@/types/wallecx/splits/types'

let seq = 0

function expense(partial: Partial<SplitExpense> & Pick<SplitExpense, 'expense_date'>): SplitExpense {
  seq += 1
  return {
    id: `e${seq}`,
    created: '',
    updated: '',
    group: 'g1',
    added_by: 'u1',
    paid_by: 'u1',
    name: `Expense ${seq}`,
    amount: 1000,
    currency: 'PHP',
    split_type: 'equal',
    ...partial,
  } as SplitExpense
}

describe('groupExpensesByMonth', () => {
  it('buckets rows by calendar month, preserving input order', () => {
    const buckets = groupExpensesByMonth([
      expense({ expense_date: '2026-11-29' }),
      expense({ expense_date: '2026-11-23' }),
      expense({ expense_date: '2026-10-30' }),
      expense({ expense_date: '2026-11-02' }),
    ])

    expect(buckets.map((bucket) => bucket.key)).toEqual(['2026-11', '2026-10'])
    expect(buckets.map((bucket) => bucket.label)).toEqual(['NOVEMBER', 'OCTOBER'])
    expect(buckets[0]?.items).toHaveLength(3)
    expect(buckets[1]?.items).toHaveLength(1)
  })

  it('keeps rows with invalid or missing dates in an UNDATED bucket', () => {
    const buckets = groupExpensesByMonth([
      expense({ expense_date: 'not-a-date' }),
      expense({ expense_date: '' }),
      expense({ expense_date: '2026-06-01' }),
    ])

    expect(buckets.map((bucket) => bucket.key)).toEqual(['undated', '2026-06'])
    expect(buckets[0]?.label).toBe('UNDATED')
    expect(buckets[0]?.items).toHaveLength(2)
  })

  it('returns an empty array for an empty feed', () => {
    expect(groupExpensesByMonth([])).toEqual([])
  })

  it('does not mutate the input list', () => {
    const input = [expense({ expense_date: '2026-06-01' })]
    const snapshot = [...input]

    groupExpensesByMonth(input)

    expect(input).toEqual(snapshot)
  })

  it('supports being called with a sliced feed chunk', () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      expense({ expense_date: `2026-06-0${i + 1}` }),
    )

    const buckets = groupExpensesByMonth(rows.slice(0, 2))

    expect(buckets).toHaveLength(1)
    expect(buckets[0]?.items).toHaveLength(2)
  })
})
