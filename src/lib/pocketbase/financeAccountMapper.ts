import type { FinanceAccount } from '@/types/finance/accounts/types'

/**
 * Strip read-only PocketBase fields before create/update on `kaheeta_accounts`.
 *
 * The writable field set is intentionally explicit. Never send `id`, `created`,
 * `updated`, `collectionId`, `collectionName`, `expand`, or `user` (the create
 * rule requires `user` to be supplied separately by the caller).
 */
export function mapToUpdateFinanceAccount(account: FinanceAccount): {
  name: string
  type: FinanceAccount['type']
  currency: string
  opening_balance: number
  credit_limit: number
  color: string
  icon: string
  archived: boolean
  sort_order: number
} {
  return {
    name: account.name,
    type: account.type,
    currency: account.currency,
    opening_balance: account.opening_balance,
    // Number columns are NOT NULL DEFAULT 0 in PocketBase; send 0, never null.
    credit_limit: Math.max(0, Number(account.credit_limit ?? 0)),
    color: account.color ?? '',
    icon: account.icon ?? '',
    archived: account.archived,
    sort_order: account.sort_order,
  }
}
