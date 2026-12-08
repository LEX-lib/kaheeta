import { describe, it, expect } from 'vitest'
import dayjs from 'dayjs'
import { buildNetWorthHistory } from './netWorthHistory'
import type { CurrencyNetWorthSeries } from './netWorthHistory'
import { netWorthByCurrency } from './accounts'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

let seq = 0

const AS_OF = dayjs('2026-12-08T12:00:00')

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

function currencySeries(
  result: CurrencyNetWorthSeries[],
  currency: string,
): CurrencyNetWorthSeries | undefined {
  return result.find((series) => series.currency === currency)
}

describe('buildNetWorthHistory', () => {
  it('returns no series when there are no non-archived accounts', () => {
    expect(
      buildNetWorthHistory({ accounts: [], transactions: [], asOf: AS_OF }),
    ).toEqual([])

    expect(
      buildNetWorthHistory({
        accounts: [account({ id: 'old', archived: true, opening_balance: 500_000 })],
        transactions: [],
        asOf: AS_OF,
      }),
    ).toEqual([])
  })

  it('draws a flat series ending at the asOf month end', () => {
    const result = buildNetWorthHistory({
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    expect(result).toHaveLength(1)
    const series = result[0]
    expect(series?.currency).toBe('PHP')
    expect(series?.points.map((point) => point.date)).toEqual([
      '2026-10-31',
      '2026-11-30',
      '2026-12-31',
    ])
    expect(series?.points.every((point) => point.net === 100_000)).toBe(true)
    expect(series?.points.every((point) => point.assets === 100_000)).toBe(true)
    expect(series?.points.every((point) => point.liabilities === 0)).toBe(true)
  })

  it('starts at the earliest account month when it is inside the window', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({
          id: 'a1',
          opening_balance: 20_000,
          created: '2026-11-20 08:00:00.000Z',
        }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 6,
    })

    expect(result[0]?.points.map((point) => point.date)).toEqual([
      '2026-11-30',
      '2026-12-31',
    ])
  })

  it('raises the series with income and lowers it with expenses', () => {
    const result = buildNetWorthHistory({
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [
        tx({ transaction_date: '2026-11-05', type: 'income', amount: 50_000 }),
        tx({ transaction_date: '2026-12-10', type: 'expense', amount: 20_000 }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points.map((point) => point.net)).toEqual([
      100_000, 150_000, 130_000,
    ])
  })

  it('keeps a transfer net-worth neutral', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'a1', type: 'bank', opening_balance: 200_000 }),
        account({ id: 'a2', type: 'credit', opening_balance: -50_000 }),
      ],
      transactions: [
        tx({
          transaction_date: '2026-11-15',
          type: 'transfer',
          amount: 25_000,
          account: 'a1',
          transfer_account: 'a2',
        }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points.map((point) => point.net)).toEqual([
      150_000, 150_000, 150_000,
    ])
    expect(result[0]?.points.map((point) => point.liabilities)).toEqual([
      50_000, 25_000, 25_000,
    ])
  })

  it('reports a credit card opening balance as a liability', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({
          id: 'card',
          type: 'credit',
          opening_balance: -320_000,
          created: '2026-10-01 00:00:00.000Z',
        }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    const points = result[0]?.points ?? []
    expect(points).toHaveLength(3)
    for (const point of points) {
      expect(point.net).toBe(-320_000)
      expect(point.liabilities).toBe(320_000)
      expect(point.assets).toBe(0)
      expect(point.assets - point.liabilities).toBe(point.net)
    }
  })

  it('treats an overpaid credit card as an asset with no liability', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({
          id: 'card',
          type: 'credit',
          opening_balance: 25_000,
          created: '2026-10-01 00:00:00.000Z',
        }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    const point = result[0]?.points[0]
    expect(point?.net).toBe(25_000)
    expect(point?.liabilities).toBe(0)
    expect(point?.assets).toBe(25_000)
  })

  it('clamps liability at zero across mixed credit balances', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({
          id: 'owed',
          type: 'credit',
          opening_balance: -30_000,
          created: '2026-10-01 00:00:00.000Z',
        }),
        account({
          id: 'overpaid',
          type: 'credit',
          opening_balance: 10_000,
          created: '2026-10-01 00:00:00.000Z',
        }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    for (const point of result[0]?.points ?? []) {
      expect(point.net).toBe(-20_000)
      expect(point.liabilities).toBe(30_000)
      expect(point.assets).toBe(10_000)
      expect(point.assets - point.liabilities).toBe(point.net)
    }
  })

  it('ignores soft-deleted transactions', () => {
    const result = buildNetWorthHistory({
      accounts: [account({ id: 'a1', opening_balance: 100_000 })],
      transactions: [
        tx({
          transaction_date: '2026-11-01',
          type: 'expense',
          amount: 80_000,
          deleted_at: '2026-11-02 00:00:00.000Z',
        }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points.every((point) => point.net === 100_000)).toBe(true)
  })

  it('folds transactions after the asOf month end into the last point', () => {
    const accounts = [account({ id: 'a1', opening_balance: 100_000 })]
    const transactions = [
      tx({ transaction_date: '2027-01-05', type: 'income', amount: 50_000 }),
    ]

    const result = buildNetWorthHistory({
      accounts,
      transactions,
      asOf: AS_OF,
      range: 3,
    })

    // The Overview counts every non-deleted row, so the final chart point must
    // match it instead of ignoring scheduled entries.
    const points = result[0]?.points ?? []
    expect(points.map((point) => point.net)).toEqual([100_000, 100_000, 150_000])
    expect(points.at(-1)?.net).toBe(netWorthByCurrency(accounts, transactions).PHP)
  })

  it('excludes an archived account from every point and series', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'a1', opening_balance: 100_000 }),
        account({
          id: 'old',
          archived: true,
          currency: 'USD',
          opening_balance: 999_000,
        }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    expect(result.map((series) => series.currency)).toEqual(['PHP'])
    expect(result[0]?.points.every((point) => point.net === 100_000)).toBe(true)
  })

  it('builds one series per currency without cross-summing', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'a1', currency: 'PHP', opening_balance: 100_000 }),
        account({ id: 'a2', currency: 'USD', opening_balance: 5_000 }),
      ],
      transactions: [
        tx({
          transaction_date: '2026-11-05',
          account: 'a2',
          currency: 'USD',
          type: 'income',
          amount: 2_500,
        }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(result.map((series) => series.currency)).toEqual(['PHP', 'USD'])
    expect(result[0]?.points.map((point) => point.net)).toEqual([
      100_000, 100_000, 100_000,
    ])
    expect(result[1]?.points.map((point) => point.net)).toEqual([5_000, 7_500, 7_500])
  })

  it('sorts PHP first, then the remaining currencies alphabetically', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'usd', currency: 'USD' }),
        account({ id: 'aud', currency: 'AUD' }),
        account({ id: 'php', currency: 'PHP' }),
        account({ id: 'eur', currency: 'EUR' }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    expect(result.map((series) => series.currency)).toEqual(['PHP', 'AUD', 'EUR', 'USD'])
  })

  it('applies a cross-currency transfer to each side in its own currency', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'php', currency: 'PHP', opening_balance: 100_000 }),
        account({ id: 'usd', currency: 'USD', opening_balance: 5_000 }),
      ],
      transactions: [
        tx({
          transaction_date: '2026-11-05',
          type: 'transfer',
          amount: 10_000,
          account: 'php',
          transfer_account: 'usd',
          currency: 'PHP',
        }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(currencySeries(result, 'PHP')?.points.map((point) => point.net)).toEqual([
      100_000, 90_000, 90_000,
    ])
    expect(currencySeries(result, 'USD')?.points.map((point) => point.net)).toEqual([
      5_000, 15_000, 15_000,
    ])
  })

  it('clamps month ends including a leap February', () => {
    const regular = buildNetWorthHistory({
      accounts: [account({ id: 'a1' })],
      transactions: [],
      asOf: dayjs('2026-03-15T12:00:00'),
      range: 3,
    })
    expect(regular[0]?.points.map((point) => point.date)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ])

    const leap = buildNetWorthHistory({
      accounts: [account({ id: 'a1', created: '2027-01-01 00:00:00.000Z' })],
      transactions: [],
      asOf: dayjs('2028-03-15T12:00:00'),
      range: 3,
    })
    expect(leap[0]?.points.map((point) => point.date)).toEqual([
      '2028-01-31',
      '2028-02-29',
      '2028-03-31',
    ])
  })

  it('folds a transaction dated before the window into the first point', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({
          id: 'a1',
          opening_balance: 10_000,
          created: '2026-10-10 00:00:00.000Z',
        }),
      ],
      transactions: [
        tx({ transaction_date: '2026-09-20', type: 'income', amount: 7_000 }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points.map((point) => point.net)).toEqual([
      17_000, 17_000, 17_000,
    ])
  })

  it('folds a pre-creation transaction into the account first month', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({
          id: 'a1',
          opening_balance: 10_000,
          created: '2026-11-10 00:00:00.000Z',
        }),
      ],
      transactions: [
        tx({ transaction_date: '2026-10-05', type: 'expense', amount: 3_000 }),
      ],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points.map((point) => point.date)).toEqual([
      '2026-11-30',
      '2026-12-31',
    ])
    expect(result[0]?.points.map((point) => point.net)).toEqual([7_000, 7_000])
  })

  it('does not let a later-created account rewrite earlier points', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'a1', opening_balance: 100_000 }),
        account({
          id: 'a2',
          opening_balance: 50_000,
          created: '2026-12-01 00:00:00.000Z',
        }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points.map((point) => point.net)).toEqual([
      100_000, 100_000, 150_000,
    ])
  })

  it('honors the 3, 6, and 12 month ranges', () => {
    const accounts = [account({ id: 'a1', created: '2015-01-01 00:00:00.000Z' })]

    const three = buildNetWorthHistory({ accounts, transactions: [], asOf: AS_OF, range: 3 })
    expect(three[0]?.points).toHaveLength(3)
    expect(three[0]?.points[0]?.date).toBe('2026-10-31')

    const six = buildNetWorthHistory({ accounts, transactions: [], asOf: AS_OF, range: 6 })
    expect(six[0]?.points).toHaveLength(6)
    expect(six[0]?.points[0]?.date).toBe('2026-07-31')

    const twelve = buildNetWorthHistory({ accounts, transactions: [], asOf: AS_OF, range: 12 })
    expect(twelve[0]?.points).toHaveLength(12)
    expect(twelve[0]?.points[0]?.date).toBe('2026-01-31')
  })

  it('caps the all range at 120 monthly points', () => {
    const accounts = [account({ id: 'a1', created: '2000-01-01 00:00:00.000Z' })]

    const all = buildNetWorthHistory({ accounts, transactions: [], asOf: AS_OF, range: 'all' })
    expect(all[0]?.points).toHaveLength(120)
    expect(all[0]?.points[0]?.date).toBe('2017-01-31')
    expect(all[0]?.points[119]?.date).toBe('2026-12-31')

    // The default range is 'all'.
    const byDefault = buildNetWorthHistory({ accounts, transactions: [], asOf: AS_OF })
    expect(byDefault).toEqual(all)
  })

  it('collapses to one asOf-month point when every account is newer than asOf', () => {
    const result = buildNetWorthHistory({
      accounts: [
        account({ id: 'a1', created: '2027-02-01 00:00:00.000Z' }),
      ],
      transactions: [],
      asOf: AS_OF,
      range: 3,
    })

    expect(result[0]?.points).toHaveLength(1)
    expect(result[0]?.points[0]?.date).toBe('2026-12-31')
  })

  it('matches netWorthByCurrency on the final point', () => {
    const accounts = [
      account({ id: 'php', currency: 'PHP', opening_balance: 120_000 }),
      account({ id: 'card', currency: 'PHP', type: 'credit', opening_balance: -40_000 }),
      account({ id: 'usd', currency: 'USD', opening_balance: 8_000 }),
    ]
    const transactions = [
      tx({ transaction_date: '2026-08-05', type: 'income', amount: 30_000 }),
      tx({
        transaction_date: '2026-10-05',
        type: 'transfer',
        amount: 20_000,
        account: 'php',
        transfer_account: 'card',
      }),
      tx({
        transaction_date: '2026-12-02',
        account: 'usd',
        currency: 'USD',
        type: 'expense',
        amount: 1_500,
      }),
      tx({
        transaction_date: '2026-12-03',
        type: 'expense',
        amount: 5_000,
        deleted_at: '2026-12-04 00:00:00.000Z',
      }),
    ]

    const result = buildNetWorthHistory({ accounts, transactions, asOf: AS_OF, range: 6 })
    const expected = netWorthByCurrency(accounts, transactions)

    expect(currencySeries(result, 'PHP')?.points.at(-1)?.net).toBe(expected.PHP)
    expect(currencySeries(result, 'USD')?.points.at(-1)?.net).toBe(expected.USD)
  })

  it('is independent of transaction input order', () => {
    const accounts = [
      account({ id: 'a1', currency: 'PHP', opening_balance: 100_000 }),
      account({ id: 'a2', currency: 'USD', opening_balance: 5_000 }),
      account({ id: 'card', currency: 'PHP', type: 'credit', opening_balance: -10_000 }),
    ]
    const transactions = [
      tx({ transaction_date: '2026-10-01', type: 'income', amount: 5_000 }),
      tx({ transaction_date: '2026-11-11', type: 'expense', amount: 2_000 }),
      tx({
        transaction_date: '2026-11-20',
        type: 'transfer',
        amount: 3_000,
        account: 'a1',
        transfer_account: 'card',
      }),
      tx({
        transaction_date: '2026-12-01',
        account: 'a2',
        currency: 'USD',
        type: 'income',
        amount: 1_000,
      }),
      tx({
        transaction_date: '2026-11-02',
        type: 'expense',
        amount: 9_999,
        deleted_at: '2026-11-03 00:00:00.000Z',
      }),
    ]

    const forward = buildNetWorthHistory({
      accounts,
      transactions,
      asOf: AS_OF,
      range: 6,
    })
    const shuffled = buildNetWorthHistory({
      accounts: [...accounts].reverse(),
      transactions: [...transactions].reverse(),
      asOf: AS_OF,
      range: 6,
    })

    expect(shuffled).toEqual(forward)
  })
})
