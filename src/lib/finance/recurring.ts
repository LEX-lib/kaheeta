import dayjs from 'dayjs'
import type { RecurringFrequency } from '@/types/finance/recurring/types'

/**
 * Occurrence math for recurring transactions.
 *
 * Pure: no PocketBase, no refs, no clocks. Every comparison is done on
 * `YYYY-MM-DD` strings so a UTC offset can never shift an occurrence across a
 * day, month, or year boundary. `amount` never appears here — this module only
 * decides *when* a rule fires.
 *
 * ## Known limitation: destructive advancement
 *
 * `advanceOccurrence` keeps no memory of the originally intended day-of-month,
 * and callers persist the result back to `next_date`. A monthly rule anchored
 * on the 31st therefore drifts after a short month:
 *
 *     Jan 31 → Feb 28 → Mar 28 → Apr 28 …
 *
 * That is the accepted Phase 4 behavior. Preserving the anchor would require a
 * extra `anchor_day` column; until then the clamp is applied once per step.
 */

/** A rule shape wide enough for a live record and for a test fixture. */
export interface RecurrenceSpec {
  frequency: RecurringFrequency
  interval: number
  next_date: string
  end_date?: string
  active?: boolean
}

/** PocketBase may round-trip a date-only field as `YYYY-MM-DD 00:00:00.000Z`. */
const DATE_KEY_LENGTH = 10
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * Upper bound on steps per call. A corrupt interval (or a rule years overdue)
 * must never spin forever; callers treat an empty result as "nothing due".
 */
const MAX_ITERATIONS = 1000

/**
 * Take the calendar day from a PocketBase date value.
 *
 * Slicing avoids parsing, so a UTC offset can never move the value to another
 * day. Missing values collapse to `''`, which fails every comparison.
 */
export function toDateKey(value: string | null | undefined): string {
  return (value ?? '').slice(0, DATE_KEY_LENGTH)
}

/** True when `value` is a real calendar date in `YYYY-MM-DD` form. */
export function isValidDateKey(value: string): boolean {
  if (!DATE_KEY_PATTERN.test(value)) return false
  const parsed = dayjs(value)
  return parsed.isValid() && parsed.format('YYYY-MM-DD') === value
}

/**
 * Coerce an interval to an integer >= 1.
 *
 * NaN, `0`, negative values, and non-numeric input all fall back to `1` so a
 * malformed row repeats every cycle instead of never firing. Fractional values
 * truncate (`2.7 → 2`).
 */
export function normalizeInterval(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  const interval = Math.trunc(parsed)
  return interval >= 1 ? interval : 1
}

/**
 * The occurrence after `date` for a frequency/interval pair.
 *
 * Daily and weekly are plain day increments. Monthly and yearly use dayjs
 * calendar arithmetic, which clamps the day-of-month: Jan 31 + 1 month is
 * Feb 28 (or Feb 29 in a leap year), and Feb 29 + 1 year is Feb 28. Returns
 * `''` when `date` is not a valid `YYYY-MM-DD` key.
 */
export function advanceOccurrence(
  date: string,
  frequency: RecurringFrequency,
  interval: number,
): string {
  const key = toDateKey(date)
  if (!isValidDateKey(key)) return ''

  const step = normalizeInterval(interval)
  const base = dayjs(key)

  const next =
    frequency === 'daily'
      ? base.add(step, 'day')
      : frequency === 'weekly'
        ? base.add(step * 7, 'day')
        : frequency === 'monthly'
          ? base.add(step, 'month')
          : base.add(step, 'year')

  return next.format('YYYY-MM-DD')
}

/**
 * Whether a rule can still generate occurrences.
 *
 * A rule is active when it has not been paused (`active !== false`), carries a
 * valid `next_date`, and has not already run past its `end_date`. "Today" is
 * deliberately not part of the decision: a rule whose next occurrence is in the
 * future is still active, it simply has nothing due yet.
 */
export function isRuleActive(rule: RecurrenceSpec): boolean {
  if (rule.active === false) return false
  const next = toDateKey(rule.next_date)
  if (!isValidDateKey(next)) return false
  if (rule.end_date) {
    const end = toDateKey(rule.end_date)
    if (!isValidDateKey(end)) return false
    if (next > end) return false
  }
  return true
}

/**
 * Whether one occurrence falls inside the rule's `end_date` window.
 *
 * The end date is inclusive: an occurrence exactly on `end_date` still posts.
 */
export function occurrenceIsWithinEnd(rule: RecurrenceSpec, date: string): boolean {
  const key = toDateKey(date)
  if (!isValidDateKey(key)) return false
  if (!rule.end_date) return true
  const end = toDateKey(rule.end_date)
  if (!isValidDateKey(end)) return false
  return key <= end
}

/**
 * Shared walker: every occurrence strictly after `afterExclusive` and at most
 * `toInclusive`, stopping at `end_date`.
 */
function collectOccurrences(
  rule: RecurrenceSpec,
  afterExclusive: string,
  toInclusive: string,
  limit: number,
): string[] {
  const after = toDateKey(afterExclusive)
  const to = toDateKey(toInclusive)
  if (!isValidDateKey(after) || !isValidDateKey(to)) return []
  if (!isRuleActive(rule)) return []

  const end = rule.end_date ? toDateKey(rule.end_date) : ''
  if (end !== '' && !isValidDateKey(end)) return []

  const interval = normalizeInterval(rule.interval)
  let cursor = toDateKey(rule.next_date)
  let iterations = 0

  // Fast-forward past occurrences that have already happened (or were already
  // posted). The end-date check inside the loop keeps a long-dead rule cheap.
  while (cursor <= after) {
    if (iterations >= MAX_ITERATIONS) return []
    const next = advanceOccurrence(cursor, rule.frequency, interval)
    if (next === '' || next <= cursor) return []
    cursor = next
    iterations += 1
    if (end !== '' && cursor > end) return []
  }

  const occurrences: string[] = []
  while (cursor <= to && occurrences.length < limit) {
    if (end !== '' && cursor > end) break
    occurrences.push(cursor)

    const next = advanceOccurrence(cursor, rule.frequency, interval)
    if (next === '' || next <= cursor) break
    cursor = next
    iterations += 1
    if (iterations >= MAX_ITERATIONS) break
  }

  return occurrences
}

/**
 * Occurrence dates in `(afterExclusive, toInclusive]`, oldest first.
 *
 * Returns `[]` for a paused rule, an unparseable date, or an `end_date` window
 * that excludes `afterExclusive`. The walk is capped so a corrupt interval
 * cannot hang the caller.
 */
export function occurrencesInRange(
  rule: RecurrenceSpec,
  afterExclusive: string,
  toInclusive: string,
): string[] {
  return collectOccurrences(rule, afterExclusive, toInclusive, MAX_ITERATIONS)
}

/**
 * First occurrence strictly after `afterExclusive`, or `null` when the rule is
 * paused, invalid, or already ended.
 */
export function nextOccurrenceAfter(
  rule: RecurrenceSpec,
  afterExclusive: string,
): string | null {
  const [next] = collectOccurrences(rule, afterExclusive, '9999-12-31', 1)
  return next ?? null
}
