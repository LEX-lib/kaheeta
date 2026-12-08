import dayjs from 'dayjs'
import { ClientResponseError } from 'pocketbase'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { useToast } from '@/composables/useToast'
import { mapToRecurringPostPatch } from '@/lib/pocketbase/financeRecurringMapper'
import {
  advanceRuleAfterPost,
  buildRecurringTransaction,
  findDueOccurrences,
  pendingOccurrences,
} from '@/lib/finance/recurringAutoPost'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'
import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Auto-post due recurring rules exactly once.
 *
 * Runs once per SPA session from `WalletLayout` after the shell mounts. The
 * unique `(user, client_id)` index on `kaheeta_transactions` is the real
 * idempotency guard: two tabs racing on the same occurrence produce one row,
 * and the loser treats the 400 `validation_not_unique` as "already posted".
 *
 * A rule is advanced only after **every** due occurrence for it was created (or
 * confirmed already posted). Any failure leaves `next_date` untouched so the
 * next launch retries the same batch instead of silently skipping a bill.
 *
 * Known limitation: a rule that is thousands of occurrences overdue hits the
 * occurrence-walk cap in `recurring.ts` and produces no due rows, so it is
 * never posted or advanced. Phase 4 accepts this; the fix is to jump the cursor
 * arithmetically instead of stepping and to treat a capped walk as "advance
 * only".
 */

let hasRunThisSession = false

function todayKey(): string {
  return dayjs().format('YYYY-MM-DD')
}

function isDuplicateClientIdError(error: unknown): boolean {
  if (!(error instanceof ClientResponseError) || error.status !== 400) return false
  const data = error.response?.data as
    | Record<string, { code?: string; message?: string }>
    | undefined
  return Object.values(data ?? {}).some(
    (field) => field?.code === 'validation_not_unique' || /unique/i.test(field?.message ?? ''),
  )
}

/** Client ids of every recurring-posted row the user already owns. */
async function loadPostedClientIds(): Promise<Set<string>> {
  const rows = await instrumentedGetFullList<FinanceTransaction>('kaheeta_transactions', {
    filter: pb.filter('source = {:source}', { source: 'recurring' }),
    fields: 'id,client_id',
    requestKey: 'recurring-posted-ids',
  })
  return new Set(rows.map((row) => row.client_id).filter(Boolean))
}

/**
 * Post every due occurrence. Returns the number of rows created by this run.
 * Never throws: callers are UI shells that must keep working offline.
 */
export async function postDueRecurringTransactions(): Promise<number> {
  if (hasRunThisSession) return 0
  hasRunThisSession = true

  const userId = pb.authStore.record?.id
  if (!userId || !pb.authStore.isValid) return 0

  const toast = useToast()
  const asOf = todayKey()
  // Include the whole day: PocketBase stores dates as `YYYY-MM-DD 00:00:00.000Z`.
  const endOfDay = `${asOf} 23:59:59.999Z`

  let rules: FinanceRecurringRule[]
  try {
    rules = await instrumentedGetFullList<FinanceRecurringRule>(
      'kaheeta_recurring_transactions',
      {
        filter: pb.filter('active = true && next_date <= {:asOf}', { asOf: endOfDay }),
        sort: 'next_date,created',
        requestKey: 'recurring-due-rules',
      },
    )
  } catch (error) {
    console.error('RecurringAutoPost: failed to load due rules', error)
    return 0
  }
  if (rules.length === 0) return 0

  let postedClientIds: Set<string>
  try {
    postedClientIds = await loadPostedClientIds()
  } catch (error) {
    // Without the idempotency pre-check we would risk duplicate creates; the
    // unique index still protects the data, but stay quiet until next launch.
    console.error('RecurringAutoPost: failed to load posted client ids', error)
    return 0
  }

  let created = 0

  for (const rule of rules) {
    const due = pendingOccurrences(findDueOccurrences([rule], asOf), postedClientIds)
    if (due.length === 0) {
      // Everything was already posted (e.g. another tab won the race) but the
      // rule was never advanced. Advance it from the latest occurrence.
      const latest = findDueOccurrences([rule], asOf).at(-1)
      if (latest) await advanceRule(rule, latest.date)
      continue
    }

    let lastPosted: string | null = null
    let failed = false

    for (const occurrence of due) {
      try {
        await pb.collection('kaheeta_transactions').create(
          // `user` is required by the collection and by its create rule
          // (`@request.body.user = @request.auth.id`); buildRecurringTransaction
          // deliberately returns only the ledger fields.
          { ...buildRecurringTransaction(rule, occurrence.date), user: userId },
          { requestKey: `recurring-post-${occurrence.clientId}` },
        )
        created += 1
        lastPosted = occurrence.date
        postedClientIds.add(occurrence.clientId)
      } catch (error) {
        if (isDuplicateClientIdError(error)) {
          // Lost a race with another tab — treat it as posted.
          lastPosted = occurrence.date
          postedClientIds.add(occurrence.clientId)
          continue
        }
        failed = true
        console.error(
          'RecurringAutoPost: failed to post occurrence',
          rule.id,
          occurrence.date,
          error,
        )
        break
      }
    }

    if (failed) continue
    if (lastPosted) await advanceRule(rule, lastPosted)
  }

  if (created > 0) {
    toast.success(
      `${created} recurring transaction${created === 1 ? '' : 's'} posted.`,
    )
  }

  return created
}

async function advanceRule(rule: FinanceRecurringRule, postedDate: string): Promise<void> {
  const next = advanceRuleAfterPost(rule, postedDate)
  try {
    await pb.collection('kaheeta_recurring_transactions').update(
      rule.id,
      mapToRecurringPostPatch({
        next_date: next.next_date,
        active: next.active,
        last_posted_date: postedDate,
      }),
      { requestKey: `recurring-advance-${rule.id}` },
    )
  } catch (error) {
    // The transaction exists, so the client_id guard prevents a double post.
    // Leaving next_date unchanged is safe: the next launch re-detects the
    // occurrence, sees the client id, and retries this advance.
    console.error('RecurringAutoPost: failed to advance rule', rule.id, error)
  }
}

/** Test hook: forget the once-per-session guard. */
export function resetRecurringAutoPostSession(): void {
  hasRunThisSession = false
}
