import { z } from 'zod'
import dayjs from 'dayjs'
import { TRANSACTION_TYPES } from './transactionSchema'

/**
 * Validation for the recurring-rule form payload.
 *
 * Mirrors `transactionSchema`: amounts arrive as positive integer minor units
 * and `type` decides the sign. Transfers need a distinct destination account;
 * an end date must not precede the next occurrence.
 */
export const RECURRING_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const

function isValidDateString(value: string): boolean {
  const parsed = dayjs(value)
  return parsed.isValid() && parsed.format('YYYY-MM-DD') === value
}

const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
  .refine(isValidDateString, 'Enter a valid calendar date.')

export const recurringSchema = z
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
    frequency: z.enum(RECURRING_FREQUENCIES, 'Choose how often this repeats.'),
    interval: z
      .number()
      .int('Use a whole number of cycles.')
      .min(1, 'Repeat at least every 1 cycle.')
      .max(365, 'Repeat at most every 365 cycles.'),
    next_date: dateField,
    end_date: dateField.optional(),
    active: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'transfer') {
      if (!value.transfer_account) {
        ctx.addIssue({
          code: 'custom',
          path: ['transfer_account'],
          message: 'Choose a destination account.',
        })
      } else if (value.transfer_account === value.account) {
        ctx.addIssue({
          code: 'custom',
          path: ['transfer_account'],
          message: 'Choose a different destination account.',
        })
      }
    }

    if (value.end_date && value.end_date < value.next_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['end_date'],
        message: 'The end date must be on or after the next date.',
      })
    }
  })

export type RecurringInput = z.infer<typeof recurringSchema>
