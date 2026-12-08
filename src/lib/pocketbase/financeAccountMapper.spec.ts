import { describe, expect, it } from 'vitest'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import { mapToUpdateFinanceAccount } from '@/lib/pocketbase/financeAccountMapper'

function makeAccount(overrides: Partial<FinanceAccount> = {}): FinanceAccount {
  return {
    id: 'acct1',
    collectionId: 'pbc_test',
    collectionName: 'kaheeta_accounts',
    created: '2026-01-01 00:00:00Z',
    updated: '2026-01-01 00:00:00Z',
    user: 'user-1',
    name: 'Cash',
    type: 'cash',
    currency: 'PHP',
    opening_balance: 50000,
    archived: false,
    sort_order: 0,
    expand: { user: { id: 'user-1' } },
    ...overrides,
  }
}

describe('mapToUpdateFinanceAccount', () => {
  it('keeps only writable fields', () => {
    const mapped = mapToUpdateFinanceAccount(
      makeAccount({ credit_limit: 1000000, color: '#fff', icon: 'mdi:bank' }),
    )
    expect(mapped).toEqual({
      name: 'Cash',
      type: 'cash',
      currency: 'PHP',
      opening_balance: 50000,
      credit_limit: 1000000,
      color: '#fff',
      icon: 'mdi:bank',
      archived: false,
      sort_order: 0,
    })
    expect(mapped).not.toHaveProperty('id')
    expect(mapped).not.toHaveProperty('user')
    expect(mapped).not.toHaveProperty('collectionId')
    expect(mapped).not.toHaveProperty('collectionName')
    expect(mapped).not.toHaveProperty('created')
    expect(mapped).not.toHaveProperty('updated')
    expect(mapped).not.toHaveProperty('expand')
  })

  it('normalizes optional fields', () => {
    const mapped = mapToUpdateFinanceAccount(makeAccount())
    expect(mapped.credit_limit).toBe(0)
    expect(mapped.color).toBe('')
    expect(mapped.icon).toBe('')
  })

  it('never emits a negative or null credit limit', () => {
    expect(
      mapToUpdateFinanceAccount(makeAccount({ credit_limit: -500 })).credit_limit,
    ).toBe(0)
  })
})
