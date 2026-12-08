import dayjs from 'dayjs'
import { accountBalance } from '@/lib/finance/balance'
import { isValidDateKey, occurrencesInRange, toDateKey } from '@/lib/finance/recurring'
import type { FinanceAccount } from '@/types/finance/accounts/types'
import type { RecurringFrequency } from '@/types/finance/recurring/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Cash-flow projection.
 *
 * Pure: no PocketBase, no refs, no clocks. The projection is built from
 * recurring rules plus already-scheduled (future-dated) one-off transactions
 * only — it never predicts variable income such as a client payment that has
 * no rule behind it.
 *
 * Invariants:
 * - Amounts are positive integer minor units; `type` decides the sign.
 * - One currency per projection. Accounts in other currencies are ignored and
 *   reported through `excludedCurrencies`; nothing is ever summed across them.
 * - Archived accounts and soft-deleted transactions are invisible.
 * - `credit` balances are stored negative (amount owed), so a plain sum of
 *   included balances already yields net worth.
 */

export interface ForecastRule {
  id: string
  account: string
  transfer_account?: string
  type: 'expense' | 'income' | 'transfer'
  amount: number
  currency: string
  category?: string
  description: string
  frequency: RecurringFrequency
  interval: number
  /** `YYYY-MM-DD`; the first occurrence to project. */
  next_date: string
  /** `YYYY-MM-DD`; inclusive last occurrence. */
  end_date?: string
  active: boolean
}

export interface ForecastInput {
  /** `YYYY-MM-DD` "today". */
  asOf: string
  /** 30, 60, or 90 in the UI; any >= 0 value is honored. */
  horizonDays: number
  accounts: FinanceAccount[]
  transactions: FinanceTransaction[]
  rules: ForecastRule[]
  /** Optional override for the projected currency. */
  currency?: string
}

export interface ForecastDay {
  date: string
  /** accountId -> signed integer minor units at end of day. */
  balances: Record<string, number>
  netWorth: number
  /** Cash + bank + e-wallet only; investments and credit cards are excluded. */
  liquid: number
}

export interface UpcomingItem {
  date: string
  /** Rule id for recurring occurrences, transaction id for one-off rows. */
  ruleId: string
  description: string
  type: 'expense' | 'income' | 'transfer'
  amount: number
  account: string
  transfer_account?: string
  currency: string
  source: 'rule' | 'transaction'
}

export interface ForecastResult {
  days: ForecastDay[]
  upcoming: UpcomingItem[]
  lowestNetWorth: { date: string; value: number } | null
  safeToSpend: number
  currency: string
  liquidNow: number
  netWorthNow: number
  /** Currencies present on non-archived accounts but excluded from the projection. */
  excludedCurrencies: string[]
}

const LIQUID_TYPES: ReadonlySet<FinanceAccount['type']> = new Set([
  'cash',
  'bank',
  'ewallet',
])

/** Hard cap so a nonsense horizon cannot allocate an unbounded array. */
const MAX_HORIZON_DAYS = 3660

/** Safe-to-spend keeps a 10% cushion of liquid money untouched. */
const BUFFER_RATE = 0.1

function toMinor(value: unknown): number {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

function currencyCode(value: string | undefined | null): string {
  return (value ?? '').toUpperCase()
}

function horizonLength(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0
  return Math.min(MAX_HORIZON_DAYS, Math.max(0, Math.trunc(parsed)))
}

/** Resolve `asOf` to a valid date key, falling back to today when unusable. */
function resolveAsOf(value: string): string {
  const key = toDateKey(value)
  return isValidDateKey(key) ? key : dayjs().format('YYYY-MM-DD')
}

/**
 * Pick the projection currency: explicit input, then the non-archived account
 * currency with the largest total absolute balance, then `PHP`.
 */
function pickCurrency(
  requested: string | undefined,
  accounts: FinanceAccount[],
  transactions: FinanceTransaction[],
): string {
  const explicit = currencyCode(requested)
  if (explicit !== '') return explicit

  const weights = new Map<string, number>()
  for (const account of accounts) {
    const code = currencyCode(account.currency) || 'PHP'
    const balance = Math.abs(accountBalance(account, transactions))
    weights.set(code, (weights.get(code) ?? 0) + balance)
  }

  const ranked = [...weights.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )
  return ranked[0]?.[0] ?? 'PHP'
}

/**
 * Build the projection for `input.horizonDays` days after `input.asOf`.
 *
 * `days` has `horizonDays + 1` entries: the `asOf` day carries today's actual
 * balances (transactions dated on or before `asOf`), and each following day
 * applies the transactions and rule occurrences scheduled for it. Day
 * `asOf + horizonDays` is therefore the end of the horizon. `upcoming` lists
 * every future-dated one-off transaction the user already scheduled (even past
 * the horizon) plus the rule occurrences inside it, so nothing known is hidden.
 * Only items inside the horizon move the projected balances.
 *
 * `safeToSpend` is a deliberately conservative estimate:
 *
 *     max(0, liquidNow - committed expenses until the next income - 10% buffer)
 *
 * When no income is scheduled within the horizon every expense in the horizon
 * counts as committed, which makes the figure pessimistic on purpose. It is a
 * planning aid, not a promise: it ignores variable income entirely.
 */
export function buildForecast(input: ForecastInput): ForecastResult {
  const asOf = resolveAsOf(input.asOf)
  const horizon = horizonLength(input.horizonDays)
  const horizonEnd = dayjs(asOf).add(horizon, 'day').format('YYYY-MM-DD')

  const activeAccounts = input.accounts.filter((account) => !account.archived)
  const currency = pickCurrency(input.currency, activeAccounts, input.transactions)

  const includedAccounts = activeAccounts.filter(
    (account) => currencyCode(account.currency) === currency,
  )
  const includedIds = new Set(includedAccounts.map((account) => account.id))

  const excludedCurrencies = [
    ...new Set(
      activeAccounts
        .map((account) => currencyCode(account.currency) || 'PHP')
        .filter((code) => code !== currency),
    ),
  ].sort()

  const transactions = input.transactions.filter((tx) => !tx.deleted_at)

  // Opening balance = every effect on or before `asOf`. Future-dated rows are
  // excluded here so they can be applied once, on their own day, below.
  const pastTransactions = transactions.filter(
    (tx) => toDateKey(tx.transaction_date) <= asOf,
  )
  const futureTransactions = transactions.filter(
    (tx) => toDateKey(tx.transaction_date) > asOf,
  )

  const opening: Record<string, number> = {}
  for (const account of includedAccounts) {
    opening[account.id] = toMinor(accountBalance(account, pastTransactions))
  }

  // Scheduled effects per date: one-off transactions plus rule occurrences.
  const scheduledByDate = new Map<string, UpcomingItem[]>()

  function schedule(item: UpcomingItem): void {
    const bucket = scheduledByDate.get(item.date)
    if (bucket) bucket.push(item)
    else scheduledByDate.set(item.date, [item])
  }

  const upcoming: UpcomingItem[] = []

  for (const tx of futureTransactions) {
    const date = toDateKey(tx.transaction_date)
    if (!includedIds.has(tx.account)) continue
    if (currencyCode(tx.currency) !== currency) continue

    const item: UpcomingItem = {
      date,
      ruleId: tx.id,
      description: tx.description ?? '',
      type: tx.type,
      amount: toMinor(tx.amount),
      account: tx.account,
      transfer_account: tx.transfer_account || undefined,
      currency,
      source: 'transaction',
    }
    upcoming.push(item)
    // Upcoming lists every known future bill; only the horizon moves balances.
    if (date <= horizonEnd) schedule(item)
  }

  for (const rule of input.rules) {
    if (currencyCode(rule.currency) !== currency) continue
    if (!includedIds.has(rule.account)) continue

    for (const date of occurrencesInRange(rule, asOf, horizonEnd)) {
      const item: UpcomingItem = {
        date,
        ruleId: rule.id,
        description: rule.description ?? '',
        type: rule.type,
        amount: toMinor(rule.amount),
        account: rule.account,
        transfer_account: rule.transfer_account || undefined,
        currency,
        source: 'rule',
      }
      upcoming.push(item)
      schedule(item)
    }
  }

  const days: ForecastDay[] = []
  const balances: Record<string, number> = { ...opening }

  for (let offset = 0; offset <= horizon; offset += 1) {
    const date = dayjs(asOf).add(offset, 'day').format('YYYY-MM-DD')

    if (offset > 0) {
      for (const item of scheduledByDate.get(date) ?? []) {
        applyItem(balances, includedIds, item)
      }
    }

    days.push({
      date,
      balances: { ...balances },
      netWorth: sumBalances(includedAccounts, balances, 'all'),
      liquid: sumBalances(includedAccounts, balances, 'liquid'),
    })
  }

  upcoming.sort(
    (a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description),
  )

  const first = days[0]
  const liquidNow = first?.liquid ?? 0
  const netWorthNow = first?.netWorth ?? 0

  let lowestNetWorth: { date: string; value: number } | null = null
  for (const day of days) {
    // Strict `<` keeps the earliest date when several days tie.
    if (!lowestNetWorth || day.netWorth < lowestNetWorth.value) {
      lowestNetWorth = { date: day.date, value: day.netWorth }
    }
  }

  const expenses = upcoming.filter(
    (item) => item.type === 'expense' && item.date <= horizonEnd,
  )
  const firstIncome = upcoming.find(
    (item) => item.type === 'income' && item.date <= horizonEnd,
  )
  const committedExpenses = firstIncome
    ? expenses
        .filter((item) => item.date <= firstIncome.date)
        .reduce((sum, item) => sum + item.amount, 0)
    : expenses.reduce((sum, item) => sum + item.amount, 0)

  const buffer = liquidNow > 0 ? Math.round(liquidNow * BUFFER_RATE) : 0
  const safeToSpend = Math.round(Math.max(0, liquidNow - committedExpenses - buffer))

  return {
    days,
    upcoming,
    lowestNetWorth,
    safeToSpend,
    currency,
    liquidNow,
    netWorthNow,
    excludedCurrencies,
  }
}

/** Signed balance effect of a scheduled item on the included accounts. */
function applyItem(
  balances: Record<string, number>,
  includedIds: Set<string>,
  item: UpcomingItem,
): void {
  if (!includedIds.has(item.account)) return

  const amount = toMinor(item.amount)
  if (item.type === 'income') {
    balances[item.account] = (balances[item.account] ?? 0) + amount
    return
  }

  balances[item.account] = (balances[item.account] ?? 0) - amount

  // Transfers are net-worth neutral: the same amount lands in the destination.
  // A destination outside the projection (other currency / archived) simply
  // leaves the money out, matching how the account is treated elsewhere.
  if (item.type === 'transfer' && item.transfer_account) {
    if (!includedIds.has(item.transfer_account)) return
    balances[item.transfer_account] =
      (balances[item.transfer_account] ?? 0) + amount
  }
}

/** Sum included balances, either every account or only liquid account types. */
function sumBalances(
  accounts: FinanceAccount[],
  balances: Record<string, number>,
  scope: 'all' | 'liquid',
): number {
  let total = 0
  for (const account of accounts) {
    if (scope === 'liquid' && !LIQUID_TYPES.has(account.type)) continue
    total += toMinor(balances[account.id])
  }
  return total
}
