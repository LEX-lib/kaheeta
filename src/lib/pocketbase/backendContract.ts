/**
 * Machine-readable contract for the Kaheeta finance backend.
 *
 * Source of truth: `pocketbase/BACKEND-CHANGELOG.md` plus the checked-in
 * snapshots in `pocketbase/schema/`. This module turns that prose into data so
 * `npm run verify:backend` can detect drift against the live PocketBase
 * instance described in `~/.opencode/plan/kaheeta-wallet-revamp/05-backend-mcp-and-changelog.md`.
 *
 * Rules:
 * - Only the business fields are listed. PocketBase's own `id`/`created`/`updated`
 *   are ignored by the auditor (see `SYSTEM_FIELD_NAMES`).
 * - Relation targets are expressed as collection **names**, never PocketBase
 *   collection IDs, so the contract is portable between environments.
 * - Never relax a constraint here to make an audit pass. A red audit means the
 *   backend drifted; fix the backend and append a changelog entry.
 */

export type BackendFieldType =
  | 'text'
  | 'number'
  | 'bool'
  | 'date'
  | 'select'
  | 'relation'
  | 'file'
  | 'autodate'

export type BackendRuleName = 'list' | 'view' | 'create' | 'update' | 'delete'

export interface BackendFieldContract {
  name: string
  type: BackendFieldType
  /** Only compared when present. */
  required?: boolean
  min?: number
  max?: number
  pattern?: string
  onlyInt?: boolean
  /** Select options; compared as a set. */
  values?: readonly string[]
  maxSelect?: number
  minSelect?: number
  maxSize?: number
  /** Compared as a set. */
  mimeTypes?: readonly string[]
  protected?: boolean
  /**
   * Relation target collection name. `users` resolves to PocketBase's built-in
   * `_pb_users_auth_` collection.
   */
  relationTo?: 'users' | 'kaheeta_accounts'
  cascadeDelete?: boolean
}

export interface BackendCollectionContract {
  name: string
  type: 'base'
  fields: BackendFieldContract[]
  rules: Record<BackendRuleName, string | null>
  /** Compared after whitespace normalization, as an exact set. */
  indexes: string[]
}

/** list/view/update/delete are owner-scoped; create pins the body's user. */
export const USER_SCOPED_RULES: Record<BackendRuleName, string> = {
  list: '@request.auth.id != "" && user = @request.auth.id',
  view: '@request.auth.id != "" && user = @request.auth.id',
  create: '@request.auth.id != "" && @request.body.user = @request.auth.id',
  update: '@request.auth.id != "" && user = @request.auth.id',
  delete: '@request.auth.id != "" && user = @request.auth.id',
}

/**
 * `kaheeta_user_settings` predates the finance work and cannot be deleted
 * (D-10). It is legacy-shaped: rules omit the auth-id prefix and delete is
 * intentionally closed.
 */
export const USER_SETTINGS_RULES: Record<BackendRuleName, string | null> = {
  list: 'user = @request.auth.id',
  view: 'user = @request.auth.id',
  create: 'user = @request.auth.id',
  update: 'user = @request.auth.id',
  delete: null,
}

const USER_RELATION: BackendFieldContract = {
  name: 'user',
  type: 'relation',
  required: true,
  relationTo: 'users',
  maxSelect: 1,
  cascadeDelete: false,
}

const CURRENCY_FIELD: BackendFieldContract = {
  name: 'currency',
  type: 'text',
  required: true,
  min: 3,
  max: 3,
  pattern: '^[A-Z]{3}$',
}

const ACCOUNT_RELATION: BackendFieldContract = {
  name: 'account',
  type: 'relation',
  required: true,
  relationTo: 'kaheeta_accounts',
  maxSelect: 1,
  cascadeDelete: false,
}

const TRANSFER_ACCOUNT_RELATION: BackendFieldContract = {
  name: 'transfer_account',
  type: 'relation',
  required: false,
  relationTo: 'kaheeta_accounts',
  maxSelect: 1,
  cascadeDelete: false,
}

const LEDGER_TYPE_FIELD: BackendFieldContract = {
  name: 'type',
  type: 'select',
  required: true,
  maxSelect: 1,
  values: ['expense', 'income', 'transfer'],
}

export const BACKEND_CONTRACT: BackendCollectionContract[] = [
  {
    name: 'kaheeta_accounts',
    type: 'base',
    fields: [
      USER_RELATION,
      { name: 'name', type: 'text', required: true, min: 1, max: 60 },
      {
        name: 'type',
        type: 'select',
        required: true,
        maxSelect: 1,
        values: ['cash', 'bank', 'ewallet', 'credit', 'investment'],
      },
      CURRENCY_FIELD,
      {
        name: 'opening_balance',
        type: 'number',
        required: false,
        onlyInt: true,
        min: -99999999999,
        max: 99999999999,
      },
      { name: 'credit_limit', type: 'number', required: false, onlyInt: true, min: 0, max: 99999999999 },
      { name: 'color', type: 'text', required: false, max: 20 },
      { name: 'icon', type: 'text', required: false, max: 60 },
      { name: 'archived', type: 'bool', required: false },
      { name: 'sort_order', type: 'number', required: false, onlyInt: true, min: 0, max: 9999 },
    ],
    rules: { ...USER_SCOPED_RULES },
    indexes: [
      'CREATE INDEX `idx_accounts_user_archived_sort` ON `kaheeta_accounts` (`user`, `archived`, `sort_order`)',
    ],
  },
  {
    name: 'kaheeta_categories',
    type: 'base',
    fields: [
      USER_RELATION,
      { name: 'name', type: 'text', required: true, min: 1, max: 60 },
      { name: 'kind', type: 'select', required: true, maxSelect: 1, values: ['expense', 'income'] },
      { name: 'icon', type: 'text', required: false, max: 60 },
      { name: 'color', type: 'text', required: false, max: 20 },
      { name: 'archived', type: 'bool', required: false },
    ],
    rules: { ...USER_SCOPED_RULES },
    indexes: [
      'CREATE UNIQUE INDEX `idx_categories_user_kind_name` ON `kaheeta_categories` (`user`, `kind`, `name`)',
    ],
  },
  {
    name: 'kaheeta_budgets',
    type: 'base',
    fields: [
      USER_RELATION,
      { name: 'category', type: 'text', required: true, min: 1, max: 200 },
      { name: 'period', type: 'select', required: true, maxSelect: 1, values: ['monthly', 'yearly'] },
      { name: 'amount', type: 'number', required: true, onlyInt: true, min: 0, max: 99999999999 },
      CURRENCY_FIELD,
      { name: 'legacy_id', type: 'text', required: false, max: 15 },
    ],
    rules: { ...USER_SCOPED_RULES },
    indexes: [
      'CREATE UNIQUE INDEX `idx_budgets_user_category_period` ON `kaheeta_budgets` (`user`, `category`, `period`)',
    ],
  },
  {
    name: 'kaheeta_transactions',
    type: 'base',
    fields: [
      USER_RELATION,
      ACCOUNT_RELATION,
      TRANSFER_ACCOUNT_RELATION,
      LEDGER_TYPE_FIELD,
      { name: 'amount', type: 'number', required: true, onlyInt: true, min: 1, max: 99999999999 },
      CURRENCY_FIELD,
      { name: 'category', type: 'text', required: false, max: 60 },
      { name: 'description', type: 'text', required: true, min: 1, max: 120 },
      { name: 'notes', type: 'text', required: false, max: 2000 },
      { name: 'transaction_date', type: 'date', required: true },
      {
        name: 'receipt',
        type: 'file',
        required: false,
        maxSelect: 1,
        maxSize: 10485760,
        mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
        protected: true,
      },
      {
        name: 'source',
        type: 'select',
        required: true,
        maxSelect: 1,
        // Phase 4 added `recurring` for auto-posted rules.
        values: ['manual', 'import', 'recurring'],
      },
      { name: 'client_id', type: 'text', required: true, min: 1, max: 64 },
      { name: 'legacy_id', type: 'text', required: false, max: 15 },
      { name: 'deleted_at', type: 'date', required: false },
    ],
    rules: { ...USER_SCOPED_RULES },
    indexes: [
      'CREATE INDEX `idx_transactions_user_date` ON `kaheeta_transactions` (`user`, `transaction_date`)',
      'CREATE INDEX `idx_transactions_user_account` ON `kaheeta_transactions` (`user`, `account`)',
      'CREATE INDEX `idx_transactions_user_legacy` ON `kaheeta_transactions` (`user`, `legacy_id`)',
      'CREATE UNIQUE INDEX `idx_transactions_user_client` ON `kaheeta_transactions` (`user`, `client_id`)',
    ],
  },
  {
    name: 'kaheeta_recurring_transactions',
    type: 'base',
    fields: [
      USER_RELATION,
      ACCOUNT_RELATION,
      TRANSFER_ACCOUNT_RELATION,
      LEDGER_TYPE_FIELD,
      { name: 'amount', type: 'number', required: true, onlyInt: true, min: 1, max: 99999999999 },
      CURRENCY_FIELD,
      { name: 'category', type: 'text', required: false, max: 60 },
      { name: 'description', type: 'text', required: true, min: 1, max: 120 },
      { name: 'notes', type: 'text', required: false, max: 2000 },
      {
        name: 'frequency',
        type: 'select',
        required: true,
        maxSelect: 1,
        values: ['daily', 'weekly', 'monthly', 'yearly'],
      },
      { name: 'interval', type: 'number', required: true, onlyInt: true, min: 1, max: 365 },
      { name: 'next_date', type: 'date', required: true },
      { name: 'end_date', type: 'date', required: false },
      { name: 'active', type: 'bool', required: false },
      { name: 'last_posted_date', type: 'date', required: false },
    ],
    rules: { ...USER_SCOPED_RULES },
    indexes: [
      'CREATE INDEX `idx_recurring_user_active_next` ON `kaheeta_recurring_transactions` (`user`, `active`, `next_date`)',
    ],
  },
  {
    name: 'kaheeta_user_settings',
    type: 'base',
    fields: [
      USER_RELATION,
      // D-10: notes encryption must survive every schema change.
      { name: 'note_encryption_salt', type: 'text', required: false },
      { name: 'legacy_expenses_imported_at', type: 'date', required: false },
      { name: 'legacy_budgets_imported_at', type: 'date', required: false },
    ],
    rules: { ...USER_SETTINGS_RULES },
    indexes: ['CREATE UNIQUE INDEX `idx_user_settings_user` ON `kaheeta_user_settings` (`user`)'],
  },
]

/** Verified live IDs, used for changelog cross-checks. Optional. */
export const VERIFIED_COLLECTION_IDS: Record<string, string> = {
  kaheeta_accounts: 'pbc_83734518',
  kaheeta_categories: 'pbc_729365945',
  kaheeta_budgets: 'pbc_2290044991',
  kaheeta_transactions: 'pbc_3042727724',
  kaheeta_recurring_transactions: 'pbc_1961818754',
  kaheeta_user_settings: 'pbc_1210438096',
}
