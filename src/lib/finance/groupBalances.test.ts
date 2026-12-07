import { describe, expect, it } from 'vitest'
import type { BalanceSummary } from '@/types/wallecx/splits/types'
import { aggregateBalances } from '@/lib/finance/groupBalances'

function makeBalance(overrides: Partial<BalanceSummary>): BalanceSummary {
  return {
    userId: 'user-2',
    currency: 'PHP',
    amount: 0,
    ...overrides,
  }
}

describe('aggregateBalances', () => {
  it('totals several people in one currency', () => {
    const balances = [
      makeBalance({ userId: 'ana', amount: 150000 }),
      makeBalance({ userId: 'ben', amount: 50000 }),
      makeBalance({ userId: 'cara', amount: -30000 }),
    ]

    expect(aggregateBalances(balances)).toEqual({
      byCurrency: {
        PHP: { owedToYou: 200000, youOwe: 30000, net: 170000 },
      },
    })
  })

  it('keeps each currency in its own bucket', () => {
    const balances = [
      makeBalance({ userId: 'ana', currency: 'PHP', amount: 100000 }),
      makeBalance({ userId: 'ben', currency: 'PHP', amount: -25000 }),
      makeBalance({ userId: 'ana', currency: 'USD', amount: -4000 }),
      makeBalance({ userId: 'ben', currency: 'USD', amount: 1000 }),
    ]

    expect(aggregateBalances(balances)).toEqual({
      byCurrency: {
        PHP: { owedToYou: 100000, youOwe: 25000, net: 75000 },
        USD: { owedToYou: 1000, youOwe: 4000, net: -3000 },
      },
    })
  })

  it('nets a settlement pair to zero without dropping the currency', () => {
    const balances = [
      makeBalance({ userId: 'ana', amount: 500 }),
      makeBalance({ userId: 'ben', amount: -500 }),
    ]

    expect(aggregateBalances(balances)).toEqual({
      byCurrency: {
        PHP: { owedToYou: 500, youOwe: 500, net: 0 },
      },
    })
  })

  it('returns an empty map for no balances', () => {
    expect(aggregateBalances([])).toEqual({ byCurrency: {} })
  })

  it('ignores zero amounts instead of creating empty buckets', () => {
    const balances = [
      makeBalance({ userId: 'ana', amount: 0 }),
      makeBalance({ userId: 'ben', currency: 'USD', amount: 0 }),
    ]

    expect(aggregateBalances(balances)).toEqual({ byCurrency: {} })
  })
})
