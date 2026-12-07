import { z } from 'zod'
import type { AccountType } from '@/types/finance/accounts/types'

/**
 * Validation for the account form payload (`kaheeta_accounts`).
 *
 * Amounts arrive here already converted to **integer minor units** — the form
 * converts human input with `signedMinorForInput` / `parseAmountToMinor` before
 * validating, so this schema never sees a float.
 */

export const ACCOUNT_TYPES = [
  'cash',
  'bank',
  'ewallet',
  'credit',
  'investment',
] as const satisfies readonly AccountType[]

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: 'Cash',
  bank: 'Bank',
  ewallet: 'E-wallet',
  credit: 'Credit card',
  investment: 'Investment',
}

/** Default icon per account type (used when the user has not picked one). */
export const ACCOUNT_TYPE_ICONS: Record<AccountType, string> = {
  cash: 'mdi:cash',
  bank: 'mdi:bank',
  ewallet: 'mdi:cellphone',
  credit: 'mdi:credit-card-outline',
  investment: 'mdi:chart-line',
}

/** Curated icon choices offered by the account form. */
export const ACCOUNT_ICON_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'mdi:cash', label: 'Cash' },
  { value: 'mdi:bank', label: 'Bank' },
  { value: 'mdi:cellphone', label: 'Phone / E-wallet' },
  { value: 'mdi:credit-card-outline', label: 'Card' },
  { value: 'mdi:chart-line', label: 'Investment' },
  { value: 'mdi:piggy-bank-outline', label: 'Savings' },
  { value: 'mdi:wallet-outline', label: 'Wallet' },
  { value: 'mdi:briefcase-outline', label: 'Business' },
]

export const accountSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Give your account a name.')
    .max(60, 'Keep the name under 60 characters.'),
  type: z.enum(ACCOUNT_TYPES, 'Choose an account type.'),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code (e.g. PHP).')
    .default('PHP'),
  // Signed minor units: assets are positive, credit stores the amount owed as negative.
  opening_balance: z
    .number()
    .int('Enter a whole number of centavos.')
    .min(-99_999_999_999, 'Amounts below -₱999,999,999.99 are not supported.')
    .max(99_999_999_999, 'Amounts above ₱999,999,999.99 are not supported.'),
  credit_limit: z
    .number()
    .int('Enter a whole number of centavos.')
    .min(0, 'Limit cannot be negative.')
    .max(99_999_999_999, 'Limits above ₱999,999,999.99 are not supported.')
    .optional(),
  color: z.string().max(20, 'Keep the color under 20 characters.').optional(),
  icon: z.string().max(60, 'Keep the icon under 60 characters.').optional(),
  archived: z.boolean(),
  sort_order: z
    .number()
    .int('Sort order must be a whole number.')
    .min(0, 'Sort order cannot be negative.')
    .max(9999, 'Sort order must be 9999 or less.'),
})

export type AccountInput = z.infer<typeof accountSchema>
