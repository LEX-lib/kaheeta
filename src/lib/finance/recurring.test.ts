import { describe, it, expect } from 'vitest'
import {
  advanceOccurrence,
  isRuleActive,
  isValidDateKey,
  nextOccurrenceAfter,
  normalizeInterval,
  occurrenceIsWithinEnd,
  occurrencesInRange,
  toDateKey,
} from './recurring'
import type { RecurrenceSpec } from './recurring'

function rule(partial: Partial<RecurrenceSpec> = {}): RecurrenceSpec {
  return {
    frequency: 'monthly',
    interval: 1,
    next_date: '2026-01-31',
    active: true,
    ...partial,
  }
}

describe('toDateKey', () => {
  it('takes the day from a PocketBase timestamp', () => {
    expect(toDateKey('2026-12-08 00:00:00.000Z')).toBe('2026-12-08')
  })

  it('leaves a plain date untouched and collapses missing values', () => {
    expect(toDateKey('2026-03-01')).toBe('2026-03-01')
    expect(toDateKey(undefined)).toBe('')
    expect(toDateKey(null)).toBe('')
  })
})

describe('isValidDateKey', () => {
  it('accepts real dates and rejects rolled-over ones', () => {
    expect(isValidDateKey('2026-02-28')).toBe(true)
    expect(isValidDateKey('2028-02-29')).toBe(true)
    expect(isValidDateKey('2026-02-29')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('2026-3-1')).toBe(false)
  })
})

describe('normalizeInterval', () => {
  it('falls back to 1 for junk, zero, and negatives', () => {
    expect(normalizeInterval(undefined)).toBe(1)
    expect(normalizeInterval(null)).toBe(1)
    expect(normalizeInterval('abc')).toBe(1)
    expect(normalizeInterval(Number.NaN)).toBe(1)
    expect(normalizeInterval(0)).toBe(1)
    expect(normalizeInterval(-4)).toBe(1)
  })

  it('truncates fractions and keeps positive integers', () => {
    expect(normalizeInterval(2.7)).toBe(2)
    expect(normalizeInterval('3')).toBe(3)
    expect(normalizeInterval(12)).toBe(12)
  })
})

describe('advanceOccurrence', () => {
  it('adds days and weeks', () => {
    expect(advanceOccurrence('2026-12-08', 'daily', 1)).toBe('2026-12-09')
    expect(advanceOccurrence('2026-12-08', 'daily', 3)).toBe('2026-12-11')
    expect(advanceOccurrence('2026-12-08', 'weekly', 1)).toBe('2026-12-15')
    expect(advanceOccurrence('2026-12-08', 'weekly', 2)).toBe('2026-12-22')
  })

  it('clamps month-end overflow', () => {
    expect(advanceOccurrence('2026-01-31', 'monthly', 1)).toBe('2026-02-28')
    expect(advanceOccurrence('2028-01-31', 'monthly', 1)).toBe('2028-02-29')
  })

  it('honors an interval of 2 and beyond', () => {
    expect(advanceOccurrence('2026-01-31', 'monthly', 2)).toBe('2026-03-31')
    expect(advanceOccurrence('2026-01-15', 'monthly', 3)).toBe('2026-04-15')
  })

  it('clamps a leap-day anniversary', () => {
    expect(advanceOccurrence('2028-02-29', 'yearly', 1)).toBe('2029-02-28')
    expect(advanceOccurrence('2028-02-29', 'yearly', 4)).toBe('2032-02-29')
  })

  it('returns an empty string for an unusable date', () => {
    expect(advanceOccurrence('', 'monthly', 1)).toBe('')
    expect(advanceOccurrence('2026-02-30', 'monthly', 1)).toBe('')
  })
})

describe('isRuleActive', () => {
  it('is true for a future occurrence', () => {
    expect(isRuleActive(rule())).toBe(true)
  })

  it('is false when paused, invalid, or past the end date', () => {
    expect(isRuleActive(rule({ active: false }))).toBe(false)
    expect(isRuleActive(rule({ next_date: '2026-99-01' }))).toBe(false)
    expect(
      isRuleActive(rule({ next_date: '2026-03-01', end_date: '2026-02-01' })),
    ).toBe(false)
  })
})

describe('occurrenceIsWithinEnd', () => {
  it('includes the end date itself', () => {
    const spec = rule({ end_date: '2026-03-31' })
    expect(occurrenceIsWithinEnd(spec, '2026-03-31')).toBe(true)
    expect(occurrenceIsWithinEnd(spec, '2026-04-01')).toBe(false)
  })

  it('is unbounded without an end date', () => {
    expect(occurrenceIsWithinEnd(rule(), '2099-01-01')).toBe(true)
  })
})

describe('occurrencesInRange', () => {
  it('collects occurrences strictly after the lower bound', () => {
    const spec = rule({ next_date: '2026-01-15' })
    expect(occurrencesInRange(spec, '2026-01-01', '2026-04-30')).toEqual([
      '2026-01-15',
      '2026-02-15',
      '2026-03-15',
      '2026-04-15',
    ])
    // An occurrence exactly on the lower bound is already settled.
    expect(occurrencesInRange(spec, '2026-01-15', '2026-03-01')).toEqual(['2026-02-15'])
  })

  it('includes an occurrence exactly on the end date and stops there', () => {
    const spec = rule({ next_date: '2026-01-01', end_date: '2026-03-01' })
    expect(occurrencesInRange(spec, '2025-12-31', '2026-12-31')).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
    ])
  })

  it('excludes a clamped occurrence that lands after the end date', () => {
    const spec = rule({ next_date: '2026-01-31', end_date: '2026-02-27' })
    expect(occurrencesInRange(spec, '2025-12-31', '2026-12-31')).toEqual(['2026-01-31'])
  })

  it('catches up an overdue rule', () => {
    const spec = rule({ next_date: '2025-10-15' })
    expect(occurrencesInRange(spec, '2026-01-01', '2026-04-01')).toEqual([
      '2026-01-15',
      '2026-02-15',
      '2026-03-15',
    ])
  })

  it('returns nothing for a paused or ended rule', () => {
    expect(occurrencesInRange(rule({ active: false }), '2025-12-31', '2026-12-31')).toEqual([])
    expect(
      occurrencesInRange(rule({ next_date: '2026-05-01', end_date: '2026-04-01' }), '2026-01-01', '2026-12-31'),
    ).toEqual([])
  })

  it('treats an invalid interval as 1 and still terminates', () => {
    const spec = rule({ frequency: 'daily', interval: -3, next_date: '2026-12-08' })
    expect(occurrencesInRange(spec, '2026-12-07', '2026-12-10')).toEqual([
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ])
  })

  it('returns nothing when the bounds are not dates', () => {
    expect(occurrencesInRange(rule(), '', '2026-12-31')).toEqual([])
    expect(occurrencesInRange(rule(), '2026-01-01', 'not-a-date')).toEqual([])
  })

  it('documents the accepted month-end drift', () => {
    // Destructive advancement: the anchor moves to the clamped day. This is the
    // Phase 4 behavior, not a bug.
    const spec = rule({ next_date: '2026-01-31' })
    const occurrences = occurrencesInRange(spec, '2025-12-31', '2026-05-31')
    expect(occurrences).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-28',
      '2026-04-28',
      '2026-05-28',
    ])
  })
})

describe('nextOccurrenceAfter', () => {
  it('returns the first occurrence after the cursor', () => {
    expect(nextOccurrenceAfter(rule({ next_date: '2026-01-15' }), '2026-02-20')).toBe(
      '2026-03-15',
    )
  })

  it('returns null when the series already ended', () => {
    expect(
      nextOccurrenceAfter(rule({ next_date: '2026-01-15', end_date: '2026-02-01' }), '2026-02-20'),
    ).toBeNull()
  })
})
