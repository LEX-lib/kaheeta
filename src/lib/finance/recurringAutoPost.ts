import dayjs from 'dayjs'
import {
  advanceOccurrence,
  normalizeInterval,
  occurrencesInRange,
  toDateKey,
} from '@/lib/finance/recurring'
import type { AddFinanceTransaction } from '@/types/finance/transactions/types'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'

/**
 * Idempotent auto-posting of due recurring rules.
 *
 * Pure: the module only decides *what* to create and *how* the rule moves
 * afterwards. The caller performs the PocketBase writes.
 *
 * Idempotency comes from a deterministic `client_id`
 * (`recurring-<ruleId>-<YYYY-MM-DD>`) plus the unique `(user, client_id)`
 * index: two tabs can race and PocketBase still stores one row.
 *
 * ## Ordering invariant
 *
 * Create the transaction **first**, then advance the rule. A failed create must
 * leave `next_date` untouched so the next launch retries the same occurrence.
 * Advancing first would silently drop a bill.
 */

export interface DueOccurrence {
  ruleId: string
  /** `YYYY-MM-DD`. */
  date: string
  clientId: string
}

/** Maximum occurrences one pass may return, across all rules. */
const MAX_DUE_OCCURRENCES = 500

/**
 * The ledger `source` value written by auto-post. Phase 4 widened
 * `TransactionSource` and the backend select to include `recurring`; nothing
 * else in the app writes this value.
 */
const RECURRING_SOURCE: AddFinanceTransaction['source'] = 'recurring'

/**
 * Deterministic idempotency key for one posted occurrence.
 *
 * Stable across sessions and tabs; safe to use as a PocketBase `client_id`.
 */
export function recurringClientId(ruleId: string, date: string): string {
  return `recurring-${ruleId}-${toDateKey(date)}`
}

/**
 * Every active occurrence due on or before `asOf`, oldest first.
 *
 * Includes overdue occurrences a closed tab missed, honors `end_date`, and is
 * capped at 500 rows per pass so a long-dormant daily rule cannot flood the
 * caller. Sorted by date, then rule id for a stable UI summary.
 */
export function findDueOccurrences(
  rules: FinanceRecurringRule[],
  asOf: string,
): DueOccurrence[] {
  const asOfKey = toDateKey(asOf)
  const due: DueOccurrence[] = []

  for (const rule of rules) {
    if (rule.active === false) continue

    const next = toDateKey(rule.next_date)
    const anchor = dayjs(next)
    if (!anchor.isValid()) continue

    // Everything from `next_date` through `asOf` is due; `occurrencesInRange`
    // is exclusive on the left edge, so step one day back.
    const after = anchor.subtract(1, 'day').format('YYYY-MM-DD')

    for (const date of occurrencesInRange(rule, after, asOfKey)) {
      due.push({
        ruleId: rule.id,
        date,
        clientId: recurringClientId(rule.id, date),
      })
      if (due.length >= MAX_DUE_OCCURRENCES) break
    }

    if (due.length >= MAX_DUE_OCCURRENCES) break
  }

  return due.sort(
    (a, b) => a.date.localeCompare(b.date) || a.ruleId.localeCompare(b.ruleId),
  )
}

/**
 * Ledger payload for one occurrence.
 *
 * Amounts stay positive; `type` carries the sign. Optional relations/text are
 * written as `''` (not `undefined`) so PocketBase can clear a stale value when a
 * rule switches from transfer to expense/income.
 */
export function buildRecurringTransaction(
  rule: FinanceRecurringRule,
  occurrenceDate: string,
): AddFinanceTransaction {
  const date = toDateKey(occurrenceDate)

  return {
    account: rule.account,
    transfer_account: rule.type === 'transfer' ? (rule.transfer_account ?? '') : '',
    type: rule.type,
    amount: rule.amount,
    currency: rule.currency,
    category: (rule.category ?? '').trim(),
    description: rule.description,
    notes: rule.notes ?? '',
    transaction_date: date,
    source: RECURRING_SOURCE,
    client_id: recurringClientId(rule.id, date),
    legacy_id: '',
  }
}

/**
 * Rule state after an occurrence at `postedDate` was created successfully.
 *
 * `next_date` is the following occurrence; the rule deactivates once that date
 * falls after `end_date`. When the posted date is unusable the rule is left as
 * it was rather than parked on an empty date.
 */
export function advanceRuleAfterPost(
  rule: FinanceRecurringRule,
  postedDate: string,
): { next_date: string; active: boolean } {
  const next = advanceOccurrence(
    postedDate,
    rule.frequency,
    normalizeInterval(rule.interval),
  )

  if (next === '') {
    return { next_date: toDateKey(rule.next_date), active: rule.active }
  }

  const end = rule.end_date ? toDateKey(rule.end_date) : ''
  const active = end === '' ? true : next <= end
  return { next_date: next, active }
}

/**
 * Due occurrences whose idempotency key is not already in the ledger.
 *
 * `existingClientIds` comes from the transactions already stored for this user,
 * so a partial failure re-attempts only what is genuinely missing.
 */
export function pendingOccurrences(
  due: DueOccurrence[],
  existingClientIds: Iterable<string>,
): DueOccurrence[] {
  const existing = new Set(existingClientIds)
  return due.filter((occurrence) => !existing.has(occurrence.clientId))
}
