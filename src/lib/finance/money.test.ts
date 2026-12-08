import { describe, expect, it } from 'vitest'
import {
  formatMinorUnits,
  parseAmountToMinor,
  signedMinorForInput,
} from '@/lib/finance/money'

describe('parseAmountToMinor', () => {
  it('parses plain decimals without float drift', () => {
    expect(parseAmountToMinor('0.1')).toBe(10)
    expect(parseAmountToMinor('0.2')).toBe(20)
    expect(parseAmountToMinor('0.1')! + parseAmountToMinor('0.2')!).toBe(30)
  })

  it('parses grouped amounts with dot decimals', () => {
    expect(parseAmountToMinor('1,234.56')).toBe(123456)
    expect(parseAmountToMinor('₱1 234,56')).toBe(123456)
    expect(parseAmountToMinor('1,234,567.89')).toBe(123456789)
  })

  it('reads a comma 3-digit group as thousands, a dot as decimals', () => {
    expect(parseAmountToMinor('1,234')).toBe(123400)
    expect(parseAmountToMinor('1.234')).toBe(123)
  })

  it('treats a 1–2 digit tail as a decimal separator', () => {
    expect(parseAmountToMinor('1,23')).toBe(123)
    expect(parseAmountToMinor('0.500')).toBe(50)
  })

  it('rounds half away from zero', () => {
    expect(parseAmountToMinor('1.005')).toBe(101)
    expect(parseAmountToMinor('-1.005')).toBe(-101)
  })

  it('handles zero and signs', () => {
    expect(parseAmountToMinor('0')).toBe(0)
    expect(parseAmountToMinor('+12.50')).toBe(1250)
    expect(parseAmountToMinor('-12.50')).toBe(-1250)
    expect(parseAmountToMinor('.5')).toBe(50)
  })

  it('returns null for empty or invalid input', () => {
    expect(parseAmountToMinor('')).toBeNull()
    expect(parseAmountToMinor('   ')).toBeNull()
    expect(parseAmountToMinor('abc')).toBeNull()
    expect(parseAmountToMinor('1.2.3')).toBeNull()
    expect(parseAmountToMinor('12,34,56')).toBeNull()
    expect(parseAmountToMinor('--5')).toBeNull()
    expect(parseAmountToMinor('1e3')).toBeNull()
    expect(parseAmountToMinor('12abc')).toBeNull()
    expect(parseAmountToMinor('1,2345')).toBeNull()
  })
})

describe('formatMinorUnits', () => {
  it('formats integer minor units as PHP currency', () => {
    expect(formatMinorUnits(123456, 'PHP')).toContain('1,234.56')
    expect(formatMinorUnits(0, 'PHP')).toContain('0.00')
  })

  it('renders negative balances', () => {
    expect(formatMinorUnits(-320000, 'PHP')).toContain('-')
    expect(formatMinorUnits(-320000, 'PHP')).toContain('3,200.00')
  })
})

describe('signedMinorForInput', () => {
  it('keeps the sign for asset accounts', () => {
    expect(signedMinorForInput('3200', 'cash')).toBe(320000)
    expect(signedMinorForInput('3200', 'bank')).toBe(320000)
  })

  it('negates the amount owed for credit accounts', () => {
    expect(signedMinorForInput('3200', 'credit')).toBe(-320000)
    expect(signedMinorForInput('-3200', 'credit')).toBe(-320000)
  })

  it('returns positive zero for a zero credit balance (never -0)', () => {
    const zero = signedMinorForInput('0', 'credit')
    expect(zero).toBe(0)
    expect(Object.is(zero, -0)).toBe(false)
  })

  it('returns null for invalid input', () => {
    expect(signedMinorForInput('nope', 'credit')).toBeNull()
  })
})
