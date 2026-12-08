import { z } from 'zod'
import dayjs from 'dayjs'

/**
 * Validation for the transaction form payload.
 *
 * Amounts arrive as positive integer minor units; `type` decides the sign.
 * Transfers require a distinct destination account with the same currency,
 * which the UI enforces before submitting.
 */
export const TRANSACTION_TYPES = ['expense', 'income', 'transfer'] as const
export const TRANSACTION_SOURCES = ['manual', 'import', 'recurring'] as const

function isValidDateString(value: string): boolean {
  const parsed = dayjs(value)
  return parsed.isValid() && parsed.format('YYYY-MM-DD') === value
}

export const transactionSchema = z
  .object({
    type: z.enum(TRANSACTION_TYPES, 'Choose a transaction type.'),
    account: z.string().min(1, 'Choose an account.'),
    transfer_account: z.string().optional(),
    amount: z
      .number()
      .int('Enter a whole number of centavos.')
      .positive('Amount must be greater than zero.')
      .max(99_999_999_999, 'Amounts above ₱999,999,999.99 are not supported.'),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code (e.g. PHP).'),
    category: z.string().trim().max(60, 'Keep the category under 60 characters.').optional(),
    description: z
      .string()
      .trim()
      .min(1, 'Add a description.')
      .max(120, 'Keep the description under 120 characters.'),
    notes: z.string().max(2000, 'Keep notes under 2000 characters.').optional(),
    transaction_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
      .refine(isValidDateString, 'Enter a valid calendar date.'),
    source: z.enum(TRANSACTION_SOURCES),
    client_id: z.string().min(1).max(64),
  })
  .superRefine((value, ctx) => {
    if (value.type !== 'transfer') return
    if (!value.transfer_account) {
      ctx.addIssue({
        code: 'custom',
        path: ['transfer_account'],
        message: 'Choose a destination account.',
      })
      return
    }
    if (value.transfer_account === value.account) {
      ctx.addIssue({
        code: 'custom',
        path: ['transfer_account'],
        message: 'Choose a different destination account.',
      })
    }
  })

export type TransactionInput = z.infer<typeof transactionSchema>
