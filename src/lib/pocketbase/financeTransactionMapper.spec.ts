import { describe, expect, it } from 'vitest'
import type { FinanceTransaction } from '@/types/finance/transactions/types'
import { mapToUpdateFinanceTransaction } from '@/lib/pocketbase/financeTransactionMapper'

function makeTransaction(overrides: Partial<FinanceTransaction> = {}): FinanceTransaction {
  return {
    id: 'tx1',
    collectionId: 'pbc_test',
    collectionName: 'kaheeta_transactions',
    created: '2026-01-01 00:00:00Z',
    updated: '2026-01-01 00:00:00Z',
    user: 'user-1',
    account: 'acct-cash',
    type: 'expense',
    amount: 12_500,
    currency: 'PHP',
    description: 'Lunch',
    transaction_date: '2026-12-07',
    source: 'manual',
    client_id: 'client-1',
    ...overrides,
  }
}

describe('mapToUpdateFinanceTransaction', () => {
  it('keeps only writable fields and defaults empty optionals', () => {
    const mapped = mapToUpdateFinanceTransaction(makeTransaction())
    expect(mapped).toEqual({
      account: 'acct-cash',
      transfer_account: '',
      type: 'expense',
      amount: 12_500,
      currency: 'PHP',
      category: '',
      description: 'Lunch',
      notes: '',
      transaction_date: '2026-12-07',
      source: 'manual',
      client_id: 'client-1',
      legacy_id: '',
      deleted_at: '',
    })
    expect(mapped).not.toHaveProperty('id')
    expect(mapped).not.toHaveProperty('user')
    expect(mapped).not.toHaveProperty('receipt')
    expect(mapped).not.toHaveProperty('expand')
  })

  it('keeps transfer, notes, and soft-delete values', () => {
    const mapped = mapToUpdateFinanceTransaction(
      makeTransaction({
        type: 'transfer',
        transfer_account: 'acct-card',
        notes: 'payment',
        legacy_id: 'legacy-1',
        deleted_at: '2026-12-08 00:00:00Z',
      }),
    )
    expect(mapped.transfer_account).toBe('acct-card')
    expect(mapped.notes).toBe('payment')
    expect(mapped.legacy_id).toBe('legacy-1')
    expect(mapped.deleted_at).toBe('2026-12-08 00:00:00Z')
  })
})
