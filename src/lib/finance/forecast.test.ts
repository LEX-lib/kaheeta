import { describe, it, expect } from 'vitest'
import { buildForecast } from './forecast'
import type { ForecastRule } from './forecast'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

let seq = 0

function account(
  partial: Partial<FinanceAccount> & Pick<FinanceAccount, 'id'>,
): FinanceAccount {
  return {
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'kaheeta_accounts',
    collectionName: 'kaheeta_accounts',
    user: 'u1',
    name: partial.id,
    type: 'bank',
    currency: 'PHP',
    opening_balance: 0,
    archived: false,
    sort_order: 0,
    ...partial,
  } as FinanceAccount
}

function tx(
  partial: Partial<FinanceTransaction> & Pick<FinanceTransaction, 'transaction_date'>,
): FinanceTransaction {
  seq += 1
  return {
    id: `t${seq}`,
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'kaheeta_transactions',
    collectionName: 'kaheeta_transactions',
    user: 'u1',
    account: 'a1',
    type: 'expense',
    amount: 0,
    currency: 'PHP',
    category: 'Bills',
    description: 'Test transaction',
    source: 'manual',
    client_id: `c${seq}`,
    ...partial,
  } as FinanceTransaction
}

function rule(partial: Partial<ForecastRule> & Pick<ForecastRule, 'id' | 'type'>): ForecastRule {
  return {
    account: 'a1',
    amount: 0,
    currency: 'PHP',
    description: partial.id,
    frequency: 'monthly',
    interval: 1,
    next_date: '2026-01-02',
    active: true,
    ...partial,
  }
}

describe('buildForecast', () => {
  it('projects straight-line income and expense from opening balances', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 2,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [],
      rules: [
        rule({ id: 'salary', type: 'income', amount: 50_000, next_date: '2026-01-02' }),
        rule({ id: 'rent', type: 'expense', amount: 20_000, next_date: '2026-01-03' }),
      ],
    })

    expect(result.currency).toBe('PHP')
    expect(result.days.map((day) => day.date)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
    ])
    expect(result.days.map((day) => day.netWorth)).toEqual([100_000, 150_000, 130_000])
    expect(result.netWorthNow).toBe(100_000)
    expect(result.liquidNow).toBe(100_000)
    expect(result.days[2]?.balances.a1).toBe(130_000)
  })

  it('keeps a transfer net-worth neutral while liquid money moves', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 1,
      accounts: [
        account({ id: 'a1', type: 'bank', opening_balance: 200_000 }),
        account({ id: 'a2', type: 'credit', opening_balance: -50_000 }),
      ],
      transactions: [],
      rules: [
        rule({
          id: 'paycard',
          type: 'transfer',
          amount: 100_000,
          account: 'a1',
          transfer_account: 'a2',
          next_date: '2026-01-02',
        }),
      ],
    })

    const [start, after] = result.days
    expect(start?.netWorth).toBe(150_000)
    expect(after?.netWorth).toBe(150_000)
    expect(start?.liquid).toBe(200_000)
    expect(after?.liquid).toBe(100_000)
    expect(after?.balances.a2).toBe(50_000)
  })

  it('clamps a monthly rule anchored on the 31st', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 60,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [],
      rules: [rule({ id: 'sub', type: 'expense', amount: 1_000, next_date: '2026-01-31' })],
    })

    expect(result.upcoming.map((item) => item.date)).toEqual(['2026-01-31', '2026-02-28'])
  })

  it('includes a future-dated one-off transaction on its own day', () => {
    const future = tx({
      id: 'future',
      transaction_date: '2026-01-10',
      amount: 5_000,
      description: 'Scheduled bill',
    })

    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 15,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [future],
      rules: [],
    })

    expect(result.netWorthNow).toBe(100_000)
    expect(result.days[8]?.date).toBe('2026-01-09')
    expect(result.days[8]?.netWorth).toBe(100_000)
    expect(result.days[9]?.date).toBe('2026-01-10')
    expect(result.days[9]?.netWorth).toBe(95_000)

    expect(result.upcoming).toHaveLength(1)
    expect(result.upcoming[0]).toMatchObject({
      ruleId: 'future',
      date: '2026-01-10',
      source: 'transaction',
      type: 'expense',
      amount: 5_000,
    })
  })

  it('ignores a transaction dated on the asOf day (already in the balance)', () => {
    const today = tx({ transaction_date: '2026-01-01', amount: 25_000 })

    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 1,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [today],
      rules: [],
    })

    expect(result.netWorthNow).toBe(75_000)
    expect(result.upcoming).toEqual([])
  })

  it('lists a bill past the horizon without moving the projection', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 2,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [tx({ transaction_date: '2026-02-10', amount: 99_999 })],
      rules: [],
    })

    expect(result.upcoming.map((item) => item.date)).toEqual(['2026-02-10'])
    expect(result.days.every((day) => day.netWorth === 100_000)).toBe(true)
    // The bill is outside the horizon, so it is not committed cash yet.
    expect(result.safeToSpend).toBe(90_000)
  })

  it('skips a paused rule', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 5,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [],
      rules: [
        rule({ id: 'paused', type: 'expense', amount: 10_000, active: false }),
      ],
    })

    expect(result.upcoming).toEqual([])
    expect(result.days.every((day) => day.netWorth === 100_000)).toBe(true)
  })

  it('treats every horizon expense as committed when there is no income', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 10,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [tx({ transaction_date: '2026-01-08', amount: 10_000 })],
      rules: [rule({ id: 'rent', type: 'expense', amount: 30_000, next_date: '2026-01-05' })],
    })

    // 100,000 - (30,000 + 10,000) - 10% buffer.
    expect(result.safeToSpend).toBe(50_000)
  })

  it('stops counting committed expenses at the first income', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 10,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [tx({ transaction_date: '2026-01-04', amount: 50_000 })],
      rules: [
        rule({ id: 'bill', type: 'expense', amount: 10_000, next_date: '2026-01-02' }),
        rule({ id: 'salary', type: 'income', amount: 1_000, next_date: '2026-01-03' }),
      ],
    })

    // Only the 10,000 bill is due before the 1,000 salary.
    expect(result.safeToSpend).toBe(80_000)
  })

  it('never reports a negative safe-to-spend', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 5,
      accounts: [account({ id: 'a1', opening_balance: 5_000 })],
      transactions: [],
      rules: [rule({ id: 'rent', type: 'expense', amount: 500_000, next_date: '2026-01-02' })],
    })

    expect(result.safeToSpend).toBe(0)
  })

  it('projects only the dominant currency and reports the rest', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 1,
      accounts: [
        account({ id: 'a1', currency: 'PHP', opening_balance: 100_000 }),
        account({ id: 'a2', currency: 'USD', opening_balance: 50_000 }),
      ],
      transactions: [],
      rules: [],
    })

    expect(result.currency).toBe('PHP')
    expect(result.excludedCurrencies).toEqual(['USD'])
    expect(result.liquidNow).toBe(100_000)
    expect(result.days[0]?.balances.a2).toBeUndefined()

    const usd = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 1,
      currency: 'USD',
      accounts: [
        account({ id: 'a1', currency: 'PHP', opening_balance: 100_000 }),
        account({ id: 'a2', currency: 'USD', opening_balance: 50_000 }),
      ],
      transactions: [],
      rules: [],
    })

    expect(usd.currency).toBe('USD')
    expect(usd.excludedCurrencies).toEqual(['PHP'])
    expect(usd.liquidNow).toBe(50_000)
  })

  it('ignores archived accounts and their transactions', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 1,
      accounts: [
        account({ id: 'a1', opening_balance: 100_000 }),
        account({ id: 'old', archived: true, opening_balance: 999_000 }),
      ],
      transactions: [],
      rules: [],
    })

    expect(result.netWorthNow).toBe(100_000)
    expect(result.excludedCurrencies).toEqual([])
  })

  it('reports the lowest net worth with the earliest date on ties', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 4,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [],
      rules: [
        rule({ id: 'first', type: 'expense', amount: 20_000, next_date: '2026-01-02' }),
        rule({ id: 'second', type: 'expense', amount: 20_000, next_date: '2026-01-03' }),
        rule({ id: 'pay', type: 'income', amount: 40_000, next_date: '2026-01-04' }),
      ],
    })

    expect(result.lowestNetWorth).toEqual({ date: '2026-01-03', value: 60_000 })
  })

  it('returns horizonDays + 1 days', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 30,
      accounts: [account({ id: 'a1', opening_balance: 0 })],
      transactions: [],
      rules: [],
    })

    expect(result.days).toHaveLength(31)
    expect(result.days[0]?.date).toBe('2026-01-01')
    expect(result.days[30]?.date).toBe('2026-01-31')
  })

  it('reports only the asOf day for a zero horizon', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 0,
      accounts: [account({ id: 'a1', opening_balance: 10_000 })],
      transactions: [],
      rules: [rule({ id: 'rent', type: 'expense', amount: 5_000, next_date: '2026-01-02' })],
    })

    expect(result.days).toHaveLength(1)
    expect(result.upcoming).toEqual([])
  })

  it('sorts upcoming items by date then description', () => {
    const result = buildForecast({
      asOf: '2026-01-01',
      horizonDays: 10,
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [tx({ transaction_date: '2026-01-05', description: 'Zeta bill' })],
      rules: [
        rule({ id: 'b', type: 'expense', amount: 1, description: 'Beta', next_date: '2026-01-05' }),
        rule({ id: 'a', type: 'expense', amount: 1, description: 'Alpha', next_date: '2026-01-05' }),
        rule({ id: 'c', type: 'expense', amount: 1, description: 'Gamma', next_date: '2026-01-02' }),
      ],
    })

    expect(result.upcoming.map((item) => item.description)).toEqual([
      'Gamma',
      'Alpha',
      'Beta',
      'Zeta bill',
    ])
  })
})
