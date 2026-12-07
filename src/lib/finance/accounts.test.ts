import { describe, expect, it } from 'vitest'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { BalanceEffect } from '@/types/finance/shared/types'
import {
  accountBalance,
  assetTotalByCurrency,
  creditAvailable,
  isAccountReferenced,
  liabilityTotalByCurrency,
  netWorthByCurrency,
  transactionEffect,
} from '@/lib/finance/accounts'

function makeAccount(overrides: Partial<FinanceAccount>): FinanceAccount {
  return {
    id: 'acct',
    collectionId: 'pbc_test',
    collectionName: 'kaheeta_accounts',
    created: '2026-01-01 00:00:00Z',
    updated: '2026-01-01 00:00:00Z',
    user: 'user-1',
    name: 'Account',
    type: 'cash',
    currency: 'PHP',
    opening_balance: 0,
    archived: false,
    sort_order: 0,
    ...overrides,
  }
}

function makeTx(overrides: Partial<BalanceEffect>): BalanceEffect {
  return {
    account: 'acct',
    type: 'expense',
    amount: 0,
    ...overrides,
  }
}

describe('accountBalance', () => {
  it('starts from the opening balance', () => {
    expect(accountBalance(makeAccount({ opening_balance: 50000 }))).toBe(50000)
  })

  it('subtracts expenses and adds income', () => {
    const account = makeAccount({ opening_balance: 100000 })
    const transactions = [
      makeTx({ type: 'expense', amount: 25000 }),
      makeTx({ type: 'income', amount: 10000 }),
    ]
    expect(accountBalance(account, transactions)).toBe(85000)
  })

  it('ignores soft-deleted transactions', () => {
    const account = makeAccount({ opening_balance: 100000 })
    const transactions = [
      makeTx({ type: 'expense', amount: 25000, deleted_at: '2026-02-01 00:00:00Z' }),
    ]
    expect(accountBalance(account, transactions)).toBe(100000)
  })

  it('makes a credit expense more negative', () => {
    const account = makeAccount({ type: 'credit', opening_balance: -100000 })
    expect(accountBalance(account, [makeTx({ type: 'expense', amount: 32000 })])).toBe(-132000)
  })

  it('moves a credit balance toward zero when paid via transfer', () => {
    const cash = makeAccount({ id: 'cash', type: 'cash', opening_balance: 500000 })
    const card = makeAccount({ id: 'card', type: 'credit', opening_balance: -320000 })
    const transfer = makeTx({
      account: 'cash',
      transfer_account: 'card',
      type: 'transfer',
      amount: 320000,
    })
    expect(accountBalance(cash, [transfer])).toBe(180000)
    expect(accountBalance(card, [transfer])).toBe(0)
  })
})

describe('transactionEffect', () => {
  it('only affects the target account', () => {
    const tx = makeTx({ account: 'a', amount: 100 })
    expect(transactionEffect(tx, 'a')).toBe(-100)
    expect(transactionEffect(tx, 'b')).toBe(0)
  })

  it('is net-worth neutral for transfers', () => {
    const tx = makeTx({ account: 'a', transfer_account: 'b', type: 'transfer', amount: 100 })
    expect(transactionEffect(tx, 'a')).toBe(-100)
    expect(transactionEffect(tx, 'b')).toBe(100)
    expect(transactionEffect(tx, 'a') + transactionEffect(tx, 'b')).toBe(0)
  })
})

describe('netWorthByCurrency', () => {
  it('sums assets minus liabilities per currency', () => {
    const accounts = [
      makeAccount({ id: 'cash', type: 'cash', opening_balance: 50000 }),
      makeAccount({ id: 'bank', type: 'bank', opening_balance: 2500000 }),
      makeAccount({ id: 'card', type: 'credit', opening_balance: -320000 }),
    ]
    expect(netWorthByCurrency(accounts)).toEqual({ PHP: 2230000 })
  })

  it('never adds different currencies together', () => {
    const accounts = [
      makeAccount({ id: 'cash', opening_balance: 100000 }),
      makeAccount({ id: 'usd', currency: 'USD', opening_balance: 5000 }),
    ]
    expect(netWorthByCurrency(accounts)).toEqual({ PHP: 100000, USD: 5000 })
  })

  it('excludes archived accounts by default', () => {
    const accounts = [
      makeAccount({ id: 'live', opening_balance: 100000 }),
      makeAccount({ id: 'old', opening_balance: 50000, archived: true }),
    ]
    expect(netWorthByCurrency(accounts)).toEqual({ PHP: 100000 })
    expect(netWorthByCurrency(accounts, [], true)).toEqual({ PHP: 150000 })
  })

  it('handles zero accounts', () => {
    expect(netWorthByCurrency([])).toEqual({})
  })
})

describe('asset and liability totals', () => {
  it('splits credit accounts from asset accounts', () => {
    const accounts = [
      makeAccount({ id: 'cash', type: 'cash', opening_balance: 100000 }),
      makeAccount({ id: 'fund', type: 'investment', opening_balance: 500000 }),
      makeAccount({ id: 'card', type: 'credit', opening_balance: -320000 }),
    ]
    expect(assetTotalByCurrency(accounts)).toEqual({ PHP: 600000 })
    expect(liabilityTotalByCurrency(accounts)).toEqual({ PHP: 320000 })
  })

  it('reports liabilities as a positive magnitude', () => {
    const accounts = [makeAccount({ id: 'card', type: 'credit', opening_balance: -320000 })]
    expect(liabilityTotalByCurrency(accounts).PHP).toBe(320000)
  })

  it('takes abs of the signed credit total, matching the net-worth formula', () => {
    const accounts = [
      makeAccount({ id: 'card-a', type: 'credit', opening_balance: -320000 }),
      makeAccount({ id: 'card-b', type: 'credit', opening_balance: 50000 }),
    ]
    // abs(-320000 + 50000) = 270000, not abs(-320000) + abs(50000) = 370000.
    expect(liabilityTotalByCurrency(accounts).PHP).toBe(270000)
    expect(netWorthByCurrency(accounts)).toEqual({ PHP: -270000 })
  })
})

describe('isAccountReferenced', () => {
  it('matches the source and transfer destination', () => {
    const txs = [
      makeTx({ account: 'acc', type: 'expense', amount: 100 }),
      makeTx({ account: 'other', transfer_account: 'acc', type: 'transfer', amount: 50 }),
    ]
    expect(isAccountReferenced('acc', txs)).toBe(true)
    expect(isAccountReferenced('other', txs)).toBe(true)
    expect(isAccountReferenced('missing', txs)).toBe(false)
  })

  it('still matches soft-deleted rows (PocketBase blocks the delete)', () => {
    const txs = [makeTx({ account: 'acc', amount: 100, deleted_at: '2026-01-01' })]
    expect(isAccountReferenced('acc', txs)).toBe(true)
  })

  it('returns false for an empty ledger', () => {
    expect(isAccountReferenced('acc', [])).toBe(false)
  })
})

describe('creditAvailable', () => {
  it('returns limit plus the negative balance', () => {
    const card = makeAccount({ type: 'credit', opening_balance: -320000, credit_limit: 1000000 })
    expect(creditAvailable(card)).toBe(680000)
  })

  it('accounts for transactions when provided', () => {
    const card = makeAccount({ id: 'card', type: 'credit', opening_balance: -100000, credit_limit: 1000000 })
    const transactions = [makeTx({ account: 'card', type: 'expense', amount: 50000 })]
    expect(accountBalance(card, transactions)).toBe(-150000)
    expect(creditAvailable(card, transactions)).toBe(850000)
  })

  it('returns null for non-credit or unlimited accounts', () => {
    expect(creditAvailable(makeAccount({ type: 'cash', credit_limit: 1000 }))).toBeNull()
    expect(creditAvailable(makeAccount({ type: 'credit' }))).toBeNull()
    // PocketBase reads an unset number as 0.
    expect(creditAvailable(makeAccount({ type: 'credit', credit_limit: 0 }))).toBeNull()
  })
})
