import dayjs, { type Dayjs } from 'dayjs'
import { transactionEffect } from '@/lib/finance/balance'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Monthly net-worth history.
 *
 * Pure: no PocketBase, no refs, no clocks. `asOf` is injected so month
 * boundaries are deterministic in tests.
 *
 * Invariants:
 * - Amounts are integer minor units (centavos). No floating point math and no
 *   major-unit strings anywhere.
 * - One series per currency. Nothing is ever summed across currencies; a
 *   cross-currency transfer posts each side to its own account's series.
 * - `credit` balances are negative (amount owed). `liabilities` counts only the
 *   owed part of a credit card, `Math.max(0, -balance)`, so an overpaid card
 *   contributes `0` rather than a negative liability.
 * - `assets = net + liabilities`, so `assets - liabilities === net` at every
 *   point. `assets` is derived, not an independent sum: it is the non-credit
 *   portion of net worth plus any overpaid credit balance.
 * - Archived accounts are invisible at every point and soft-deleted ledger rows
 *   are ignored.
 * - An account only contributes from its creation month; an account created
 *   later never rewrites earlier points.
 * - The final point always equals `netWorthByCurrency(accounts, transactions)` for
 *   every currency. Rows dated after the final month (scheduled/future-dated
 *   entries, which the Overview already counts) fold into the last point instead
 *   of being dropped, so the chart never contradicts the dashboard.
 */

export type NetWorthRange = 3 | 6 | 12 | 'all'

export interface NetWorthPoint {
  /** Inclusive month-end, `YYYY-MM-DD`. */
  date: string
  assets: number
  liabilities: number
  net: number
}

export interface CurrencyNetWorthSeries {
  currency: string
  points: NetWorthPoint[]
}

export interface NetWorthHistoryInput {
  accounts: FinanceAccount[]
  transactions: FinanceTransaction[]
  asOf: Dayjs
  range?: NetWorthRange
}

/** `'all'` is capped at ten years of monthly points. */
const ALL_HISTORY_MONTHS = 120

const MONTH_KEY_PATTERN = /^\d{4}-\d{2}$/

function toMinor(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

/** `YYYY-MM` calendar month of a PocketBase date value, or `''`. */
function toMonthKey(value: string | null | undefined): string {
  return (value ?? '').slice(0, 7)
}

/**
 * Parse a `YYYY-MM` key to the first instant of that month.
 *
 * Comparing month keys as strings keeps a PocketBase `created` timestamp
 * (`YYYY-MM-DD HH:mm:ss.sssZ`) from drifting across a month boundary because of
 * the local UTC offset. Returns `null` for a missing or malformed key.
 */
function toMonth(value: string | null | undefined): Dayjs | null {
  const key = toMonthKey(value)
  if (!MONTH_KEY_PATTERN.test(key)) return null
  const parsed = dayjs(`${key}-01`)
  return parsed.isValid() ? parsed.startOf('month') : null
}

function addDelta(
  buckets: Array<Map<string, number>>,
  index: number,
  accountId: string,
  delta: number,
): void {
  const bucket = buckets[index]
  if (!bucket) return
  bucket.set(accountId, (bucket.get(accountId) ?? 0) + delta)
}

/** `PHP` first, then alphabetical. */
function compareCurrencies(a: CurrencyNetWorthSeries, b: CurrencyNetWorthSeries): number {
  if (a.currency === b.currency) return 0
  if (a.currency === 'PHP') return -1
  if (b.currency === 'PHP') return 1
  return a.currency.localeCompare(b.currency)
}

/**
 * Build one monthly net-worth series per currency in the non-archived account
 * set.
 *
 * The window ends at `asOf.endOf('month')`. A finite range starts `range - 1`
 * months before that; `'all'` is capped at {@link ALL_HISTORY_MONTHS}. The
 * series never start before the earliest account creation month of its
 * currency, and an account created after `asOf`'s month collapses the window to
 * a single `asOf` month point.
 *
 * Implementation is one chronological sweep: account openings and transaction
 * effects are bucketed by month index relative to the window start (anything
 * earlier folds into index `0`, and into the account's own first month when the
 * row predates the account; anything later folds into the last point), then a
 * `Map<accountId, balance>` is advanced month by month. This is
 * O(transactions + months), never a per-month refilter, and is independent of
 * the input array order.
 */
export function buildNetWorthHistory(input: NetWorthHistoryInput): CurrencyNetWorthSeries[] {
  const { accounts, transactions, asOf, range = 'all' } = input

  const activeAccounts = accounts.filter((account) => !account.archived)
  if (activeAccounts.length === 0) return []

  const endMonth = asOf.endOf('month').startOf('month')
  const endKey = endMonth.format('YYYY-MM')
  const windowMonths = range === 'all' ? ALL_HISTORY_MONTHS : Math.max(1, Math.trunc(range))
  const windowStart = endMonth.subtract(windowMonths - 1, 'month').startOf('month')

  const groups = new Map<string, FinanceAccount[]>()
  for (const account of activeAccounts) {
    const currency = (account.currency || 'PHP').toUpperCase()
    const group = groups.get(currency)
    if (group) group.push(account)
    else groups.set(currency, [account])
  }

  const series: CurrencyNetWorthSeries[] = []

  for (const [currency, groupAccounts] of groups) {
    let earliest: Dayjs | null = null
    for (const account of groupAccounts) {
      const month = toMonth(account.created) ?? endMonth
      if (!earliest || month.isBefore(earliest, 'month')) earliest = month
    }

    // History starts at the earliest account month, unless that is after `asOf`
    // — then clamp to the `asOf` month so the series is never empty.
    let startMonth = windowStart
    if (earliest && earliest.format('YYYY-MM') > endKey) startMonth = endMonth
    else if (earliest && earliest.isAfter(windowStart, 'month')) startMonth = earliest

    const lastIndex = endMonth.diff(startMonth, 'month')
    const buckets: Array<Map<string, number>> = Array.from(
      { length: lastIndex + 1 },
      () => new Map<string, number>(),
    )

    // Eligibility: an account created after the window end did not exist at any
    // point, so it contributes to nothing (and its rows are skipped below).
    const accountsById = new Map<string, FinanceAccount>()
    for (const account of groupAccounts) {
      const created = toMonth(account.created) ?? endMonth
      const openIndex = created.diff(startMonth, 'month')
      const index = openIndex < 0 ? 0 : openIndex
      if (index > lastIndex) continue

      accountsById.set(account.id, account)
      addDelta(buckets, index, account.id, toMinor(account.opening_balance))
    }

    for (const tx of transactions) {
      if (accountsById.size === 0) break

      const txMonth = toMonth(tx.transaction_date)
      // Rows after the window end fold into the last point: the Overview counts
      // every non-deleted row, so dropping scheduled entries here would make the
      // chart disagree with the dashboard's current net worth.
      const rawIndex = txMonth
        ? Math.min(txMonth.diff(startMonth, 'month'), lastIndex)
        : 0
      const candidateIds =
        tx.transfer_account && tx.transfer_account !== tx.account
          ? [tx.account, tx.transfer_account]
          : [tx.account]

      for (const accountId of candidateIds) {
        const account = accountsById.get(accountId)
        if (!account) continue

        // Signs live in one place; soft-deleted rows return 0 and are skipped.
        const effect = transactionEffect(tx, accountId)
        if (effect === 0) continue

        const created = toMonth(account.created) ?? endMonth
        const openIndex = Math.max(0, created.diff(startMonth, 'month'))
        // Rows dated before the account existed fold into its first month.
        let index = rawIndex < openIndex ? openIndex : rawIndex
        if (index < 0) index = 0
        if (index > lastIndex) continue

        addDelta(buckets, index, accountId, effect)
      }
    }

    const balances = new Map<string, number>()
    const included = [...accountsById.values()]
    const points: NetWorthPoint[] = []

    for (let index = 0; index <= lastIndex; index += 1) {
      const bucket = buckets[index]
      if (bucket) {
        for (const [accountId, delta] of bucket) {
          balances.set(accountId, (balances.get(accountId) ?? 0) + delta)
        }
      }

      let net = 0
      let liabilities = 0
      for (const account of included) {
        const balance = balances.get(account.id) ?? 0
        net += balance
        // An overpaid card (positive balance) owes nothing.
        if (account.type === 'credit' && balance < 0) liabilities -= balance
      }

      points.push({
        date: startMonth.add(index, 'month').endOf('month').format('YYYY-MM-DD'),
        assets: net + liabilities,
        liabilities,
        net,
      })
    }

    series.push({ currency, points })
  }

  return series.sort(compareCurrencies)
}
