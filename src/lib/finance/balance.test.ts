import { describe, expect, it } from 'vitest'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { BalanceTransaction } from '@/lib/finance/balance'
import { accountBalance, balancesByAccount, transactionEffect } from '@/lib/finance/balance'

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

function makeTx(overrides: Partial<BalanceTransaction>): BalanceTransaction {
  return { account: 'acct', type: 'expense', amount: 0, ...overrides }
}

describe('transactionEffect', () => {
  it('subtracts expenses from the owning account only', () => {
    const tx = makeTx({ account: 'a', type: 'expense', amount: 100 })
    expect(transactionEffect(tx, 'a')).toBe(-100)
    expect(transactionEffect(tx, 'b')).toBe(0)
  })

  it('adds income to the owning account only', () => {
    const tx = makeTx({ account: 'a', type: 'income', amount: 250 })
    expect(transactionEffect(tx, 'a')).toBe(250)
    expect(transactionEffect(tx, 'b')).toBe(0)
  })

  it('is net-worth neutral for transfers', () => {
    const tx = makeTx({ account: 'a', transfer_account: 'b', type: 'transfer', amount: 100 })
    expect(transactionEffect(tx, 'a')).toBe(-100)
    expect(transactionEffect(tx, 'b')).toBe(100)
    expect(transactionEffect(tx, 'a') + transactionEffect(tx, 'b')).toBe(0)
  })

  it('ignores soft-deleted transactions', () => {
    const tx = makeTx({ account: 'a', amount: 100, deleted_at: '2026-02-01 00:00:00Z' })
    expect(transactionEffect(tx, 'a')).toBe(0)
  })
})

describe('accountBalance', () => {
  it('starts from the opening balance and applies transactions', () => {
    const account = makeAccount({ opening_balance: 100_000 })
    const txs = [
      makeTx({ type: 'expense', amount: 25_000 }),
      makeTx({ type: 'income', amount: 10_000 }),
    ]
    expect(accountBalance(account, txs)).toBe(85_000)
  })

  it('makes a credit card expense more negative', () => {
    const card = makeAccount({ type: 'credit', opening_balance: -100_000 })
    expect(accountBalance(card, [makeTx({ type: 'expense', amount: 32_000 })])).toBe(-132_000)
  })

  it('moves a credit balance toward zero when paid via transfer', () => {
    const cash = makeAccount({ id: 'cash', opening_balance: 500_000 })
    const card = makeAccount({ id: 'card', type: 'credit', opening_balance: -320_000 })
    const transfer = makeTx({
      account: 'cash',
      transfer_account: 'card',
      type: 'transfer',
      amount: 320_000,
    })
    expect(accountBalance(cash, [transfer])).toBe(180_000)
    expect(accountBalance(card, [transfer])).toBe(0)
  })

  it('ignores soft-deleted rows', () => {
    const account = makeAccount({ opening_balance: 100_000 })
    expect(
      accountBalance(account, [makeTx({ amount: 25_000, deleted_at: '2026-02-01' })]),
    ).toBe(100_000)
  })
})

describe('balancesByAccount', () => {
  it('returns one balance per account id', () => {
    const cash = makeAccount({ id: 'cash', opening_balance: 500_000 })
    const card = makeAccount({ id: 'card', type: 'credit', opening_balance: -100_000 })
    const transfer = makeTx({
      account: 'cash',
      transfer_account: 'card',
      type: 'transfer',
      amount: 100_000,
    })
    expect(balancesByAccount([cash, card], [transfer])).toEqual({
      cash: 400_000,
      card: 0,
    })
  })
})
