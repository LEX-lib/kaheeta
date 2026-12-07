import { describe, expect, it } from 'vitest'
import { transactionSchema, type TransactionInput } from '@/lib/finance/transactionSchema'

function validPayload(overrides: Partial<TransactionInput> = {}) {
  return {
    type: 'expense' as const,
    account: 'acct-cash',
    transfer_account: undefined,
    amount: 12_500,
    currency: 'PHP',
    category: 'Food',
    description: 'Lunch',
    notes: undefined,
    transaction_date: '2026-12-07',
    source: 'manual' as const,
    client_id: 'client-1',
    ...overrides,
  }
}

describe('transactionSchema', () => {
  it('accepts a valid expense', () => {
    const result = transactionSchema.safeParse(validPayload())
    expect(result.success).toBe(true)
  })

  it('accepts a valid transfer', () => {
    const result = transactionSchema.safeParse(
      validPayload({ type: 'transfer', transfer_account: 'acct-card', category: undefined }),
    )
    expect(result.success).toBe(true)
  })

  it('requires a distinct destination for transfers', () => {
    expect(transactionSchema.safeParse(validPayload({ type: 'transfer' })).success).toBe(false)
    expect(
      transactionSchema.safeParse(
        validPayload({ type: 'transfer', transfer_account: 'acct-cash' }),
      ).success,
    ).toBe(false)
    expect(
      transactionSchema.safeParse(
        validPayload({ type: 'transfer', transfer_account: 'acct-card' }),
      ).success,
    ).toBe(true)
  })

  it('rejects non-positive or fractional amounts', () => {
    expect(transactionSchema.safeParse(validPayload({ amount: 0 })).success).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ amount: -1 })).success).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ amount: 10.5 })).success).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ amount: 100_000_000_000 })).success).toBe(false)
  })

  it('rejects bad currency, description, type, and date', () => {
    expect(transactionSchema.safeParse(validPayload({ currency: 'php' })).success).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ description: '   ' })).success).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ description: 'a'.repeat(121) })).success).toBe(false)
    expect(
      transactionSchema.safeParse(validPayload({ type: 'refund' as TransactionInput['type'] })).success,
    ).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ transaction_date: '2026-02-30' })).success).toBe(false)
    expect(transactionSchema.safeParse(validPayload({ transaction_date: '07/12/2026' })).success).toBe(false)
  })

  it('accepts import rows and optional fields', () => {
    const result = transactionSchema.safeParse(
      validPayload({ source: 'import', category: undefined, notes: undefined }),
    )
    expect(result.success).toBe(true)
  })
})
