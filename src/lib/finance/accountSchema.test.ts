import { describe, expect, it } from 'vitest'
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  accountSchema,
  type AccountInput,
} from '@/lib/finance/accountSchema'

function validPayload(overrides: Partial<AccountInput> = {}) {
  return {
    name: 'BPI Savings',
    type: 'bank' as const,
    currency: 'PHP',
    opening_balance: 250_000,
    credit_limit: undefined,
    color: undefined,
    icon: undefined,
    archived: false,
    sort_order: 0,
    ...overrides,
  }
}

describe('accountSchema', () => {
  it('accepts a complete valid payload', () => {
    const result = accountSchema.safeParse(validPayload({ color: '#4F46E5', icon: 'mdi:bank' }))
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.name).toBe('BPI Savings')
      expect(result.data.opening_balance).toBe(250_000)
    }
  })

  it('accepts a negative opening balance for credit accounts', () => {
    const result = accountSchema.safeParse(
      validPayload({ type: 'credit', opening_balance: -320_000, credit_limit: 1_000_000 }),
    )
    expect(result.success).toBe(true)
  })

  it('defaults currency to PHP when omitted', () => {
    const result = accountSchema.safeParse(validPayload({ currency: undefined }))
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.currency).toBe('PHP')
  })

  it('rejects a blank name', () => {
    expect(accountSchema.safeParse(validPayload({ name: '' })).success).toBe(false)
    expect(accountSchema.safeParse(validPayload({ name: '   ' })).success).toBe(false)
  })

  it('trims surrounding whitespace from the name', () => {
    const result = accountSchema.safeParse(validPayload({ name: '  Cash wallet  ' }))
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.name).toBe('Cash wallet')
  })

  it('rejects a name longer than 60 characters', () => {
    expect(accountSchema.safeParse(validPayload({ name: 'a'.repeat(61) })).success).toBe(false)
    expect(accountSchema.safeParse(validPayload({ name: 'a'.repeat(60) })).success).toBe(true)
  })

  it.each(['php', 'PHPX', 'P H P', 'P#P', ''])('rejects the invalid currency %j', (currency) => {
    expect(accountSchema.safeParse(validPayload({ currency })).success).toBe(false)
  })

  it('rejects an unknown account type', () => {
    const result = accountSchema.safeParse(
      validPayload({ type: 'crypto' as unknown as AccountInput['type'] }),
    )
    expect(result.success).toBe(false)
  })

  it('rejects a negative credit limit', () => {
    expect(accountSchema.safeParse(validPayload({ credit_limit: -1 })).success).toBe(false)
  })

  it('rejects a non-integer credit limit or opening balance', () => {
    expect(accountSchema.safeParse(validPayload({ credit_limit: 1000.5 })).success).toBe(false)
    expect(accountSchema.safeParse(validPayload({ opening_balance: 1000.5 })).success).toBe(false)
  })

  it('rejects a negative sort order', () => {
    expect(accountSchema.safeParse(validPayload({ sort_order: -1 })).success).toBe(false)
  })

  it('mirrors the backend amount and sort-order bounds', () => {
    expect(
      accountSchema.safeParse(validPayload({ opening_balance: -99_999_999_999 })).success,
    ).toBe(true)
    expect(
      accountSchema.safeParse(validPayload({ opening_balance: -100_000_000_000 })).success,
    ).toBe(false)
    expect(
      accountSchema.safeParse(validPayload({ opening_balance: 100_000_000_000 })).success,
    ).toBe(false)
    expect(
      accountSchema.safeParse(validPayload({ credit_limit: 100_000_000_000 })).success,
    ).toBe(false)
    expect(accountSchema.safeParse(validPayload({ sort_order: 10_000 })).success).toBe(false)
  })

  it('accepts a zero opening balance (PocketBase requires non-zero if required)', () => {
    expect(accountSchema.safeParse(validPayload({ opening_balance: 0 })).success).toBe(true)
  })

  it('accepts omitted optional fields', () => {
    const result = accountSchema.safeParse(validPayload())
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.credit_limit).toBeUndefined()
      expect(result.data.color).toBeUndefined()
      expect(result.data.icon).toBeUndefined()
    }
  })

  it('exposes every account type with a label', () => {
    expect([...ACCOUNT_TYPES]).toEqual(['cash', 'bank', 'ewallet', 'credit', 'investment'])
    for (const type of ACCOUNT_TYPES) {
      expect(ACCOUNT_TYPE_LABELS[type]).toBeTruthy()
    }
  })
})
