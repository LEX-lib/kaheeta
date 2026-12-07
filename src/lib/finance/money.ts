import type { AccountType } from '@/types/finance/accounts/types'

/**
 * Money helpers for the finance domain.
 *
 * Every stored amount is an **integer in minor units** (cents for PHP). These
 * helpers convert once at the UI/DB boundary using string math, so values like
 * `1.005` round deterministically instead of drifting through IEEE-754 floats.
 */


function countChar(value: string, char: string): number {
  let count = 0
  for (const current of value) {
    if (current === char) count += 1
  }
  return count
}

/**
 * Convert a human amount to a normalized decimal string (`"1234.56"`), or
 * `null` when the input is empty/ambiguous.
 *
 * Accepted shapes:
 * - `"1,234.56"` — comma thousands, dot decimal
 * - `"₱1 234,56"` — dot thousands (space stripped), comma decimal
 * - `"1.234.567"` — repeated thousands groups
 * - `"1,234"` — ambiguous; 3 trailing digits with a 1–3 digit head are read as
 *   thousands. A 1–2 digit tail is always decimal.
 */
function normalizeDecimal(raw: string): string | null {
  let body = raw
  let negative = false

  if (body.startsWith('+')) {
    body = body.slice(1)
  } else if (body.startsWith('-')) {
    negative = true
    body = body.slice(1)
  }

  if (body === '' || !/^[\d.,]+$/.test(body) || !/\d/.test(body)) return null

  const dotCount = countChar(body, '.')
  const commaCount = countChar(body, ',')

  if (dotCount > 0 && commaCount > 0) {
    const decimalSep = body.lastIndexOf('.') > body.lastIndexOf(',') ? '.' : ','
    const thousandsSep = decimalSep === '.' ? ',' : '.'
    body = body.split(thousandsSep).join('')
    if (countChar(body, decimalSep) !== 1) return null
    const index = body.indexOf(decimalSep)
    const intPart = body.slice(0, index)
    const fracPart = body.slice(index + 1)
    if (intPart === '' || !/^\d+$/.test(intPart) || !/^\d+$/.test(fracPart)) return null
    body = `${intPart}.${fracPart}`
  } else if (dotCount > 0 || commaCount > 0) {
    const separator = dotCount > 0 ? '.' : ','
    const separatorCount = dotCount > 0 ? dotCount : commaCount

    if (separatorCount === 1) {
      const index = body.indexOf(separator)
      const intPart = body.slice(0, index)
      const fracPart = body.slice(index + 1)
      if (intPart !== '' && !/^\d+$/.test(intPart)) return null
      if (fracPart === '' || !/^\d+$/.test(fracPart)) return null
      const normalizedInt = intPart === '' ? '0' : intPart

      if (
        separator === ',' &&
        fracPart.length === 3 &&
        normalizedInt.length <= 3 &&
        normalizedInt !== '0'
      ) {
        // "1,234" in an en-PH money field is a thousands group. A lone dot
        // ("1.234") stays decimal because it is the app's decimal separator.
        body = normalizedInt + fracPart
      } else if (fracPart.length <= 3) {
        body = `${normalizedInt}.${fracPart}`
      } else {
        return null
      }
    } else {
      // Repeated identical separator → thousands groups ("1,234,567").
      const parts = body.split(separator)
      const head = parts[0] ?? ''
      const tails = parts.slice(1)
      if (head.length < 1 || head.length > 3) return null
      if (tails.length === 0 || !tails.every((part) => part.length === 3)) return null
      body = parts.join('')
    }
  }

  if (!/^\d+(\.\d+)?$/.test(body)) return null
  return negative ? `-${body}` : body
}

/** Convert a normalized decimal string to integer minor units, half away from zero. */
function decimalToMinor(value: string): number | null {
  const negative = value.startsWith('-')
  const unsigned = value.replace(/^[+-]/, '')
  const [intRaw = '', fracRaw = ''] = unsigned.split('.')
  if (intRaw === '' && fracRaw === '') return null
  if (!/^\d*$/.test(intRaw) || !/^\d*$/.test(fracRaw)) return null

  const intValue = intRaw === '' ? 0 : Number(intRaw)
  if (!Number.isFinite(intValue)) return null

  const cents = Number((fracRaw + '00').slice(0, 2))
  let minor = intValue * 100 + cents
  const thirdDigit = fracRaw.length > 2 ? Number(fracRaw.charAt(2)) : 0
  if (thirdDigit >= 5) minor += 1

  return negative ? -minor : minor
}

/**
 * Parse a user-entered amount into integer minor units.
 *
 * Returns `null` for empty, non-numeric, or ambiguous input. Currency symbols
 * and grouping spaces are ignored.
 */
export function parseAmountToMinor(input: string): number | null {
  if (typeof input !== 'string') return null
  const compact = input.replace(/[\s\u00a0\u202f]/g, '')
  // Prefix/suffix may hold currency symbols but never sign or separator chars,
  // otherwise a leading "-" would be consumed before the numeric group.
  const match = compact.match(/^([^\w+\-.,]*)([+-]?[\d.,]+)([^\w+\-.,]*)$/)
  if (!match) return null

  const numeric = match[2]
  if (!numeric) return null

  const normalized = normalizeDecimal(numeric)
  if (normalized === null) return null
  return decimalToMinor(normalized)
}

const formatterCache = new Map<string, Intl.NumberFormat>()

function getFormatter(currency: string): Intl.NumberFormat | null {
  const cached = formatterCache.get(currency)
  if (cached) return cached

  try {
    const formatter = new Intl.NumberFormat('en-PH', {
      style: 'currency',
      currency,
    })
    formatterCache.set(currency, formatter)
    return formatter
  } catch {
    return null
  }
}

/** Render integer minor units as a localized currency string. */
export function formatMinorUnits(amount: number, currency = 'PHP'): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0
  const major = safeAmount / 100
  const formatter = getFormatter(currency)

  if (formatter) return formatter.format(major)

  // Fallback for runtimes without full ICU / an unknown currency code.
  const sign = major < 0 ? '-' : ''
  const [whole, fraction] = Math.abs(major).toFixed(2).split('.')
  return `${sign}${whole}.${fraction ?? '00'} ${currency}`
}

/**
 * Convert a form input to the signed minor-unit value stored on the account.
 *
 * Credit cards store the *amount owed* as a negative balance, so their input is
 * always negated regardless of how the user typed it. Other account types keep
 * the parsed sign.
 */
export function signedMinorForInput(input: string, type: AccountType): number | null {
  const minor = parseAmountToMinor(input)
  if (minor === null) return null
  // Normalize -0 so callers never format "-₱0.00".
  if (minor === 0) return 0
  return type === 'credit' ? -Math.abs(minor) : minor
}
