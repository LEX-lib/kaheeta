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

### 2026-12-08 — Phase 3B — legacy expense import (data migration, no schema change)

- Tool: `pocketbase.create_backup` (MCP); the import itself ran through the app's authenticated user API (`https://api.delveen.cc`, user token), never through MCP records.
- Action: one-time data migration `wallecx_expenses` → `kaheeta_transactions`. No collections, fields, rules or indexes changed.
- Backup key: `kaheeta-phase-3b-pre-import.zip` (created before the first write).
- Written:
  - `kaheeta_accounts` — `Legacy history` (cash, PHP, `opening_balance` 795,950, sort 5). Created by the in-app import card, not by the script.
  - `kaheeta_categories` — Food, Transportation, Department Store, Clothing, Hardware (all `kind: expense`). Created by the in-app card before the date bug aborted the run.
  - `kaheeta_transactions` — 21 rows, `type: expense`, `source: import`, `client_id: legacy-<legacyId>`, `legacy_id: <legacyId>`, `transaction_date` normalized from `YYYY-MM-DD 00:00:00.000Z` to the bare day, 4 receipts copied from the protected `wallecx_*` files.
  - `kaheeta_user_settings` — `legacy_expenses_imported_at` / `legacy_budgets_imported_at` stamped at `2026-12-08 02:28:32.463Z`; `note_encryption_salt` untouched.
- Verification:
  - imported rows with `legacy_id != ""`: **21** (expected 21)
  - sum of `amount`: **795,950** minor (expected 795,950)
  - imported rows with a receipt: **4** (expected 4), each re-downloadable via a `pb.files` token (200, 560 KB–1.4 MB, `image/webp` + one `image/png`)
  - all 21 rows on `Legacy history` (expected 21)
  - duplicate `client_id`: **0**
  - `Legacy history` balance: **0** (opening 795,950 − 795,950)
  - PHP net worth before/after: **2,245,000 minor** (₱22,450.00), unchanged; USD unaffected
  - legacy `wallecx_expenses` untouched: **21** rows, same receipts
- Incidents: the first scripted pass stopped at row 21/21 on a PocketBase `429 Too Many Requests`; the import is idempotent, so a resumed pass skipped 20 and created the last row. No partial or duplicate rows resulted.
- Rollback: delete `kaheeta_transactions` rows with `legacy_id != ""` (all 21), then `PATCH` the settings record's two flag fields back to `""`. The `Legacy history` account and the five categories may be deleted once no transaction references them. Never delete or modify `wallecx_*` — it is the source archive.
- Notes: `kaheeta_user_settings` still has **no unique index on `user`**; the client re-reads and updates on 400/409, but adding `CREATE UNIQUE INDEX` remains an open follow-up.

### 2026-12-08 — Phase 3B — unique index on `kaheeta_user_settings.user`

- Tool: `pocketbase.update_collection`
- Collection: `kaheeta_user_settings` (`pbc_1210438096`)
- Action: index only. No fields, rules or data changed.
- Indexes:
  - added `CREATE UNIQUE INDEX \`idx_user_settings_user\` ON \`kaheeta_user_settings\` (\`user\`)`
  - previous value was `indexes: []`
- Backup key: `kaheeta-user-settings-unique-user-pre.zip`
- Pre snapshot: `pocketbase/schema/20261208T024144Z-pre-user-settings-unique-index.json`
- Post snapshot: `pocketbase/schema/20261208T024207Z-post-user-settings-unique-index.json`
- Verification:
  - `list_records` on `kaheeta_user_settings` returned 4 records with 4 distinct `user` values and zero duplicates before the change, so the index built cleanly.
  - `get_collection` after the change returns the single index above, with all seven fields and the four rules (`list`/`view`/`create`/`update` = `user = @request.auth.id`, `delete` = `null`) unchanged.
  - `useNotesCrypto` no longer races two writers into a duplicate salt record; `LegacyImportCard.setImportedFlags` already re-reads and updates on 400/409.
- Rollback: `update_collection` with `indexes: []`. No data change, so nothing else to undo. Never drop the collection.
- Notes: `user` is a single-select relation, but PocketBase does not imply uniqueness for relations — this index is what makes "one settings record per user" true. `note_encryption_salt` was not touched.

### 2026-12-08 — Phase 4 — recurring transactions + `recurring` source value

- Tools: `pocketbase.create_backup`, `pocketbase.create_collection`, `pocketbase.update_collection`
- Collections:
  - created `kaheeta_recurring_transactions` (`pbc_1961818754`)
  - updated `kaheeta_transactions` (`pbc_3042727724`) — `source` select values only
- Fields (`kaheeta_recurring_transactions`): `user` → `users` (required), `account` → `kaheeta_accounts` (`pbc_83734518`, required), `transfer_account` → `kaheeta_accounts` (optional), `type` (expense/income/transfer), `amount` (positive integer minor units, min 1), `currency` (`^[A-Z]{3}$`), `category` (≤60), `description` (1–120), `notes` (≤2000), `frequency` (daily/weekly/monthly/yearly), `interval` (integer 1–365, every N frequency units), `next_date` (date, required), `end_date` (date, optional), `active` (bool), `last_posted_date` (date, optional).
- Fields (`kaheeta_transactions` update): `source.values` changed from `["manual", "import"]` to `["manual", "import", "recurring"]`. No other field, rule, or index touched.
- Rules (`kaheeta_recurring_transactions`): list/view/update/delete `@request.auth.id != "" && user = @request.auth.id`; create `@request.auth.id != "" && @request.body.user = @request.auth.id`.
- Indexes:
  - `idx_recurring_user_active_next` — (`user`, `active`, `next_date`)
- Backup key: `kaheeta-phase-4-pre-recurring.zip`
- Pre snapshot: `pocketbase/schema/20261208T030840Z-pre-phase-4-transactions.json`
- Post snapshots:
  - `pocketbase/schema/20261208T030840Z-post-phase-4-recurring-transactions.json`
  - `pocketbase/schema/20261208T030840Z-post-phase-4-transactions.json`
- Verification:
  - `get_collection` on `kaheeta_recurring_transactions` returns the expected 18 fields, the four user-scoped rules, and the index above.
  - `get_collection` on `kaheeta_transactions` returns `source.values = ["manual","import","recurring"]` with the same four rules and four indexes as before.
  - `list_records` on `kaheeta_recurring_transactions` returned `totalItems: 0`.
- Rollback: if no rules exist, delete `kaheeta_recurring_transactions` via MCP and record it. Leave `recurring` in `kaheeta_transactions.source` on any rollback — it is additive and removing it would break rows already posted with `source: recurring`.
- Notes: auto-post writes deterministic `client_id = recurring-<ruleId>-<YYYY-MM-DD>`; the existing unique index `idx_transactions_user_client` makes it idempotent across tabs and reloads.

### 2026-12-08 — Phase 5 — backend contract audit (read-only, no mutation)

- Tool: `pocketbase.health_check`, `pocketbase.list_collections`, `pocketbase.get_collection` ×6 — read-only; no create/update/delete calls.
- Collection: the six in scope, inspected only:
  - `kaheeta_accounts` (`pbc_83734518`) — 10 business fields, user-scoped rules, `idx_accounts_user_archived_sort`
  - `kaheeta_categories` (`pbc_729365945`) — 6 business fields, user-scoped rules, `idx_categories_user_kind_name` (unique)
  - `kaheeta_budgets` (`pbc_2290044991`) — 6 business fields, user-scoped rules, `idx_budgets_user_category_period` (unique)
  - `kaheeta_transactions` (`pbc_3042727724`) — 15 business fields, user-scoped rules, 4 indexes: `idx_transactions_user_date`, `idx_transactions_user_account`, `idx_transactions_user_legacy`, `idx_transactions_user_client` (unique)
  - `kaheeta_recurring_transactions` (`pbc_1961818754`) — 15 business fields, user-scoped rules, `idx_recurring_user_active_next`
  - `kaheeta_user_settings` (`pbc_1210438096`) — 4 business fields (`user`, `note_encryption_salt`, `legacy_expenses_imported_at`, `legacy_budgets_imported_at`), legacy rules (`list`/`view`/`create`/`update` = `user = @request.auth.id`, `delete` = `null`), `idx_user_settings_user` (unique)
- Action: audit only. `health_check` returned HTTP 200, "API is healthy."; `list_collections` showed all 13 `kaheeta_*` collections present, and the six above were compared field-by-field, rule-by-rule and index-by-index.
- Fields: no change. Confirmed in place:
  - `kaheeta_transactions.source.values` = `["manual","import","recurring"]` (the Phase 4 value is live).
  - `kaheeta_user_settings.note_encryption_salt` still exists and was not touched (decision D-10).
  - `kaheeta_accounts.opening_balance.required` = `false` (the Phase 2 zero-balance fix is still in place).
- Rules: no change — every live rule matches the documented per-collection sets above.
- Indexes: no change — every live index name and definition matches the ones listed above.
- Backup key: none required (no mutation).
- Pre snapshot: none (read-only). Cross-checked against the raw configs already on disk: `pocketbase/schema/20261207T052033Z-post-phase-2-kaheeta_accounts.json`, `20261207T055016Z-post-phase-2-zero-balance-fix.json`, `20261208T024207Z-post-user-settings-unique-index.json`, `20261208T030840Z-post-phase-4-recurring-transactions.json`, `20261208T030840Z-post-phase-4-transactions.json`. `20261207T080107Z-post-phase-3.json` is **abbreviated** (select `maxSelect`, relation `cascadeDelete` and `indexes` omitted; it predates Phase 4), so it is history only and is not used as an audit reference.
- Post snapshot: none (read-only); nothing changed, so the snapshots above still describe the live schema.
- Verification:
  - No drift found: every documented field, rule and index matches the live config for all six collections.
  - The contract is now executable: `src/lib/pocketbase/backendContract.ts` holds the machine-readable expected schema (business fields only; `id`/`created`/`updated` ignored; relation targets by collection name) for the same six collections, and `src/lib/pocketbase/schemaContract.ts` is the pure drift auditor (`auditSchema`, `formatAudit`, `normalizeIndex`).
  - `npm run verify:backend` (`scripts/verify-backend.ts`) re-runs the same comparison on demand; env `PB_URL` (falls back to `VITE_API_BASE_URL`) plus `PB_SUPERUSER_TOKEN` or `PB_SUPERUSER_EMAIL` + `PB_SUPERUSER_PASSWORD`. It exits 1 on drift.
  - `src/lib/pocketbase/schemaContract.test.ts` unit-tests the auditor and cross-checks the contract against the recorded snapshots in `pocketbase/schema/`; the suite passes.
- Rollback: not applicable — nothing was changed; delete nothing.
- Notes:
  - **Documentation gap in the Phase 3 entry above.** `2026-12-07 — Phase 3 — create ledger collections + import flags` has its "Pre snapshot" line pointing at the backup zip (`kaheeta-phase-3-pre.zip`) and has **no pre-change collection JSON** for that mutation. Its post snapshot (`20261207T080107Z-post-phase-3.json`) is also abbreviated, not a raw `get_collection` export, so it cannot serve as an audit reference. That history is left untouched; the gap is recorded here so it is not repeated. Future mutations must land full `*-pre-*.json` and `*-post-*.json` snapshots before/after the change, alongside the backup.
  - **Rule: never relax `backendContract.ts` to make an audit pass.** If `npm run verify:backend` reports drift, fix the backend (with a backup + pre/post snapshot) and append an entry here — do not delete the expectation.
