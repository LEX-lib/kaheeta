import { describe, it, expect } from 'vitest'
import {
  advanceRuleAfterPost,
  buildRecurringTransaction,
  findDueOccurrences,
  pendingOccurrences,
  recurringClientId,
} from './recurringAutoPost'
import type { DueOccurrence } from './recurringAutoPost'
import type { FinanceRecurringRule } from '@/types/finance/recurring/types'

function rule(
  partial: Partial<FinanceRecurringRule> & Pick<FinanceRecurringRule, 'id'>,
): FinanceRecurringRule {
  return {
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    collectionId: 'kaheeta_recurring_transactions',
    collectionName: 'kaheeta_recurring_transactions',
    user: 'u1',
    account: 'a1',
    type: 'expense',
    amount: 250_000,
    currency: 'PHP',
    category: 'Rent',
    description: 'Rent',
    frequency: 'monthly',
    interval: 1,
    next_date: '2026-01-31',
    active: true,
    ...partial,
  } as FinanceRecurringRule
}

function occurrence(partial: Partial<DueOccurrence>): DueOccurrence {
  return {
    ruleId: 'r1',
    date: '2026-01-31',
    clientId: 'recurring-r1-2026-01-31',
    ...partial,
  }
}

describe('recurringClientId', () => {
  it('is deterministic and collapses a timestamp to its day', () => {
    expect(recurringClientId('r1', '2026-01-31')).toBe('recurring-r1-2026-01-31')
    expect(recurringClientId('r1', '2026-01-31 00:00:00.000Z')).toBe(
      'recurring-r1-2026-01-31',
    )
  })
})

describe('findDueOccurrences', () => {
  it('returns the single occurrence due today', () => {
    expect(findDueOccurrences([rule({ id: 'r1' })], '2026-01-31')).toEqual([
      occurrence({}),
    ])
  })

  it('returns nothing while the next occurrence is still in the future', () => {
    expect(findDueOccurrences([rule({ id: 'r1' })], '2026-01-30')).toEqual([])
  })

  it('catches up every missed occurrence in order', () => {
    const due = findDueOccurrences(
      [rule({ id: 'r1', next_date: '2025-11-15' })],
      '2026-01-20',
    )

    expect(due.map((item) => item.date)).toEqual([
      '2025-11-15',
      '2025-12-15',
      '2026-01-15',
    ])
    expect(due.every((item) => item.clientId === `recurring-r1-${item.date}`)).toBe(true)
  })

  it('stops at the end date and skips a paused rule', () => {
    const ended = rule({ id: 'r1', next_date: '2026-01-31', end_date: '2026-02-28' })
    const due = findDueOccurrences([ended], '2026-03-15')

    expect(due.map((item) => item.date)).toEqual(['2026-01-31', '2026-02-28'])
    expect(findDueOccurrences([rule({ id: 'r2', active: false })], '2026-12-31')).toEqual([])
  })

  it('sorts across rules by date then rule id', () => {
    const due = findDueOccurrences(
      [
        rule({ id: 'b', next_date: '2026-01-05' }),
        rule({ id: 'a', next_date: '2026-01-05' }),
        rule({ id: 'c', next_date: '2026-01-02' }),
      ],
      '2026-01-05',
    )

    expect(due.map((item) => `${item.date}:${item.ruleId}`)).toEqual([
      '2026-01-02:c',
      '2026-01-05:a',
      '2026-01-05:b',
    ])
  })

  it('caps a runaway series at 500 occurrences', () => {
    const daily = rule({ id: 'r1', frequency: 'daily', next_date: '2024-01-01' })
    const due = findDueOccurrences([daily], '2026-01-01')

    expect(due).toHaveLength(500)
    expect(due[0]?.date).toBe('2024-01-01')
    expect(due[499]?.date).toBe('2025-05-14')
  })
})

describe('buildRecurringTransaction', () => {
  it('builds a deterministic expense payload with the recurring source', () => {
    const payload = buildRecurringTransaction(rule({ id: 'r1' }), '2026-01-31')

    expect(payload).toEqual({
      account: 'a1',
      transfer_account: '',
      type: 'expense',
      amount: 250_000,
      currency: 'PHP',
      category: 'Rent',
      description: 'Rent',
      notes: '',
      transaction_date: '2026-01-31',
      source: 'recurring',
      client_id: 'recurring-r1-2026-01-31',
      legacy_id: '',
    })
  })

  it('fills the destination account for a transfer and clears it otherwise', () => {
    const transfer = buildRecurringTransaction(
      rule({ id: 'r1', type: 'transfer', transfer_account: 'a2', category: undefined }),
      '2026-02-01',
    )

    expect(transfer.type).toBe('transfer')
    expect(transfer.transfer_account).toBe('a2')
    expect(transfer.category).toBe('')

    const income = buildRecurringTransaction(
      rule({ id: 'r1', type: 'income', transfer_account: 'a2' }),
      '2026-02-01',
    )

    expect(income.transfer_account).toBe('')
  })

  it('normalizes the occurrence date from a PocketBase timestamp', () => {
    const payload = buildRecurringTransaction(
      rule({ id: 'r1' }),
      '2026-01-31 00:00:00.000Z',
    )

    expect(payload.transaction_date).toBe('2026-01-31')
    expect(payload.client_id).toBe('recurring-r1-2026-01-31')
  })
})

describe('advanceRuleAfterPost', () => {
  it('moves next_date to the following occurrence', () => {
    expect(advanceRuleAfterPost(rule({ id: 'r1' }), '2026-01-31')).toEqual({
      next_date: '2026-02-28',
      active: true,
    })
  })

  it('deactivates once the next occurrence passes end_date', () => {
    const ended = rule({ id: 'r1', end_date: '2026-02-28' })

    expect(advanceRuleAfterPost(ended, '2026-01-31')).toEqual({
      next_date: '2026-02-28',
      active: true,
    })
    expect(advanceRuleAfterPost(ended, '2026-02-28')).toEqual({
      next_date: '2026-03-28',
      active: false,
    })
  })

  it('is pure: it never mutates the rule it was read from', () => {
    const source = rule({ id: 'r1', end_date: '2026-02-28' })
    const snapshot = structuredClone(source)

    advanceRuleAfterPost(source, '2026-02-28')

    expect(source).toEqual(snapshot)
    expect(source.next_date).toBe('2026-01-31')
    expect(source.active).toBe(true)
  })

  it('leaves the rule alone when the posted date is unusable', () => {
    expect(advanceRuleAfterPost(rule({ id: 'r1' }), 'not-a-date')).toEqual({
      next_date: '2026-01-31',
      active: true,
    })
  })
})

describe('pendingOccurrences', () => {
  it('skips occurrences already in the ledger', () => {
    const due = [
      occurrence({ date: '2026-01-31', clientId: 'recurring-r1-2026-01-31' }),
      occurrence({ date: '2026-02-28', clientId: 'recurring-r1-2026-02-28' }),
      occurrence({ date: '2026-03-28', clientId: 'recurring-r1-2026-03-28' }),
    ]

    const pending = pendingOccurrences(due, ['recurring-r1-2026-01-31', 'legacy-7'])

    expect(pending.map((item) => item.date)).toEqual(['2026-02-28', '2026-03-28'])
  })

  it('accepts a Set of existing ids and returns everything when it is empty', () => {
    const due = [occurrence({})]

    expect(pendingOccurrences(due, new Set())).toEqual(due)
    expect(pendingOccurrences(due, new Set(['recurring-r1-2026-01-31']))).toEqual([])
  })
})
