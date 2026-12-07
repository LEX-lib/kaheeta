# PocketBase Backend Changelog

All schema changes made through the PocketBase MCP are recorded here.
Snapshots live in `pocketbase/schema/`. Never edit history; append a new entry.

## Format

### YYYY-MM-DD — Phase N — <short title>

- Tool: `pocketbase.<tool>`
- Collection: `<name>` (`<id>`)
- Action: create / update / index / rule
- Fields: ...
- Rules: ...
- Indexes: ...
- Backup key: `<key>`
- Pre snapshot: `pocketbase/schema/<file>.json`
- Post snapshot: `pocketbase/schema/<file>.json`
- Verification: ...
- Rollback: ...
- Notes: ...

---

### 2026-12-07 — Phase 2 — create `kaheeta_accounts`

- Tool: `pocketbase.create_collection`
- Collection: `kaheeta_accounts` (`pbc_83734518`)
- Action: create (additive; no existing collection modified)
- Fields:
  - `id` (system text, autogen 15)
  - `created`, `updated` (autodate)
  - `user` (relation → `users` / `_pb_users_auth_`, required, maxSelect 1, cascadeDelete false)
  - `name` (text, required, 1–60)
  - `type` (select: `cash`, `bank`, `ewallet`, `credit`, `investment`)
  - `currency` (text, required, 3 chars, `^[A-Z]{3}$`)
  - `opening_balance` (number, integer, signed minor units)
  - `credit_limit` (number, integer, optional, ≥ 0)
  - `color` (text, optional, ≤ 20)
  - `icon` (text, optional, ≤ 60)
  - `archived` (bool, default false)
  - `sort_order` (number, integer, 0–9999)
- Rules:
  - list/view/update/delete: `@request.auth.id != "" && user = @request.auth.id`
  - create: `@request.auth.id != "" && @request.body.user = @request.auth.id`
- Indexes: `CREATE INDEX idx_accounts_user_archived_sort ON kaheeta_accounts (user, archived, sort_order)`
- Backup key: `kaheeta-phase-2-pre.zip`
- Pre snapshot: `pocketbase/schema/20261207T052033Z-pre-phase-2-context.json`
- Post snapshot: `pocketbase/schema/20261207T052033Z-post-phase-2-kaheeta_accounts.json`
- Verification:
  - `get_collection({ idOrName: 'kaheeta_accounts' })` returned the expected fields/rules/index.
  - `list_records({ collection: 'kaheeta_accounts', perPage: 1 })` returned `totalItems: 0`.
- Rollback: Collection is new and empty. Delete the empty collection via MCP and record the deletion here. If records exist, keep the collection and revert only the UI — never delete user data.
- Notes: `opening_balance` uses signed integer minor units (cents). Credit accounts store the amount owed as a negative value. Phase 3 transactions will reuse the `user`-scoped rules.

### 2026-12-07 — Phase 2 — relax `kaheeta_accounts.opening_balance.required`

- Tool: `pocketbase.update_collection`
- Collection: `kaheeta_accounts` (`pbc_83734518`)
- Action: update one field constraint (additive compatibility fix; rules/index unchanged)
- Fields: `opening_balance.required` changed from `true` to `false`; `type`, `onlyInt`, `min`, `max` unchanged.
- Reason: PocketBase treats `required` on a number field as **non-zero**, so `required: true` rejected `0`. A zero opening balance is a normal account state (and paying a credit card to 0). The app still validates the amount and the column still defaults to 0.
- Rules: unchanged — list/view/update/delete `@request.auth.id != "" && user = @request.auth.id`; create `@request.auth.id != "" && @request.body.user = @request.auth.id`.
- Indexes: unchanged — `idx_accounts_user_archived_sort`.
- Backup key: `kaheeta-phase-2-zero-balance-fix.zip`
- Pre snapshot: `pocketbase/schema/20261207T055016Z-pre-phase-2-zero-balance-fix.json`
- Post snapshot: `pocketbase/schema/20261207T055016Z-post-phase-2-zero-balance-fix.json`
- Verification: `get_collection({ idOrName: 'kaheeta_accounts' })` returned `opening_balance.required = false` with the rules and index intact.
- Rollback: set `opening_balance.required = true` again via `update_collection` (only safe before any zero-balance records exist).
- Notes: `archived` is an optional bool; an unset value reads as `false`. `credit_limit` is an optional number, but PocketBase number columns are `NOT NULL DEFAULT 0`, so an unset limit reads back as `0` and the app treats `0` as “no limit”.

### 2026-12-07 — Phase 3 — create ledger collections + import flags

- Tools: `pocketbase.create_collection` ×3, `pocketbase.update_collection` ×1
- Collections:
  - `kaheeta_categories` (`pbc_729365945`)
  - `kaheeta_budgets` (`pbc_2290044991`)
  - `kaheeta_transactions` (`pbc_3042727724`)
  - `kaheeta_user_settings` (`pbc_1210438096`) — fields added only
- Actions: create (additive) + append two date fields.
- Fields:
  - `kaheeta_categories`: `user` (relation → users), `name` (text, 1–60), `kind` (select: expense/income), `icon`, `color`, `archived` (bool).
  - `kaheeta_budgets`: `user`, `category` (text, 1–200), `period` (monthly/yearly), `amount` (integer minor units), `currency` (ISO-4217), `legacy_id`.
  - `kaheeta_transactions`: `user`, `account` → `kaheeta_accounts` (`pbc_83734518`), `transfer_account` → `kaheeta_accounts` (optional), `type` (expense/income/transfer), `amount` (positive integer minor units, min 1), `currency`, `category`, `description` (1–120), `notes` (≤2000), `transaction_date` (date), `receipt` (protected file, 10 MB, images/PDF), `source` (manual/import), `client_id` (1–64), `legacy_id`, `deleted_at` (soft delete).
  - `kaheeta_user_settings`: added `legacy_expenses_imported_at` and `legacy_budgets_imported_at` (date, optional).
- Rules (all new collections): list/view/update/delete `@request.auth.id != "" && user = @request.auth.id`; create `@request.auth.id != "" && @request.body.user = @request.auth.id`.
- Indexes:
  - `idx_categories_user_kind_name` — unique (`user`, `kind`, `name`)
  - `idx_budgets_user_category_period` — unique (`user`, `category`, `period`)
  - `idx_transactions_user_date` — (`user`, `transaction_date`)
  - `idx_transactions_user_account` — (`user`, `account`)
  - `idx_transactions_user_legacy` — (`user`, `legacy_id`)
  - `idx_transactions_user_client` — unique (`user`, `client_id`)
- Backup key: `kaheeta-phase-3-pre.zip`
- Pre snapshot: `kaheeta-phase-3-pre.zip` (backup); context export: `pocketbase/schema/20261207T080107Z-post-create-context.json`
- Post snapshot: `pocketbase/schema/20261207T080107Z-post-phase-3.json`
- Verification:
  - `get_collection` returned the expected fields/rules/indexes for all four collections.
  - `kaheeta_user_settings` still contains `note_encryption_salt`.
  - `list_records` returned `totalItems: 0` for categories, budgets, and transactions.
- Rollback: The three ledger collections are new and empty until used. Delete the empty collections via MCP and record it. `kaheeta_user_settings` date fields are harmless if unused; leave them in place. Never delete user data.
- Notes: `amount` on transactions is always positive; the `type` determines the sign. `client_id` is the idempotency key (manual UUID, import `legacy-<id>`). `wallecx_*` collections are untouched.
