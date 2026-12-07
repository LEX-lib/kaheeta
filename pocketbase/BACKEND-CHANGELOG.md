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
