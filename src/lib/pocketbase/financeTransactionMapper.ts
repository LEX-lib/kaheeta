import type { FinanceTransaction } from '@/types/finance/transactions/types'

/**
 * Strip read-only fields before create/update on `kaheeta_transactions`.
 *
 * `receipt` is intentionally excluded: file uploads are sent as multipart
 * FormData by the dialog so an unchanged receipt is never overwritten.
 */
export function mapToUpdateFinanceTransaction(record: FinanceTransaction): {
  account: string
  transfer_account: string
  type: FinanceTransaction['type']
  amount: number
  currency: string
  category: string
  description: string
  notes: string
  transaction_date: string
  source: FinanceTransaction['source']
  client_id: string
  legacy_id: string
  deleted_at: string
} {
  return {
    account: record.account,
    transfer_account: record.transfer_account ?? '',
    type: record.type,
    amount: record.amount,
    currency: record.currency,
    category: record.category ?? '',
    description: record.description,
    notes: record.notes ?? '',
    transaction_date: record.transaction_date,
    source: record.source,
    client_id: record.client_id,
    legacy_id: record.legacy_id ?? '',
    deleted_at: record.deleted_at ?? '',
  }
}
