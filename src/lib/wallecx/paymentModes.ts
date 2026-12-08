// Mode of payment — fixed set (value + display label).
//
// Shared by the split-expense form Select and its row badge. It used to live in
// `expenseSchema.ts`, which was retired with the legacy Expenses UI in Phase 3B;
// the split feature still needs the constant, so it stays here on its own.

export const PAYMENT_MODES = [
  { value: 'cash', label: 'Cash' },
  { value: 'credit', label: 'Credit card' },
  { value: 'debit', label: 'Debit card' },
  { value: 'ewallet', label: 'E-wallet' },
] as const

export type PaymentMode = (typeof PAYMENT_MODES)[number]['value']
