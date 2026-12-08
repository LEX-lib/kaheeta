# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```sh
npm run dev          # Vite dev server (http://localhost:5173)
npm run build        # run-p type-check + build-only (production build + PWA)
npm run type-check   # vue-tsc --build (run this after non-trivial TS/Vue edits)
npm run verify:backend # diff the live PocketBase schema against src/lib/pocketbase/backendContract.ts
npm run test:unit    # Vitest in watch mode
npm run lint         # oxlint --fix then eslint --fix
npm run format       # prettier
```

Run tests once / a single test (CI-style, no watch):

```sh
npx vitest run                                   # all tests once
npx vitest run src/lib/wallecx/period.test.ts    # one file
npx vitest run -t "name fragment"                # by test name
```

Requires `VITE_API_BASE_URL` in `.env*` (points at the PocketBase backend). `local.jsonc` holds dev login autofill credentials and is gitignored.

## The big picture: two apps in one SPA

This is **not** a single product. It's the **delveen** brand site fronting the **Kaheeta** app, sharing one Vue Router instance (`src/router/index.ts`):

- `/` → `landing/LandingPage.vue` — public delveen marketing page (dark navy theme baked into scoped CSS). Login entry points here route to `/login?redirect=/wallet`.
- `/wallet` → `wallet/WalletLayout.vue` — the Kaheeta app shell, `meta.requiresAuth`. It renders a nested, route-driven section tree:
  - `/wallet` (`wallet`) → `wallet/OverviewView.vue`
  - `/wallet/accounts` (`wallet-accounts`) → `finance/AccountsView.vue`
  - `/wallet/transactions` (`wallet-transactions`) → `finance/TransactionsView.vue` (List + Reports sub-tabs)
  - `/wallet/budgets` (`wallet-budgets`) → `finance/BudgetsView.vue`
  - `/wallet/forecast` (`wallet-forecast`) → `finance/ForecastView.vue` (forecast + recurring rules)
  - `/wallet/insights` (`wallet-insights`) → `finance/InsightsView.vue` (net-worth history)
  - `/wallet/expenses` → redirects to `/wallet/transactions` (legacy bookmarks keep working)
  - `/wallet/vaccinations` (`wallet-vaccinations`) → `wallecx/VaccinationsTab.vue`
  - `/wallet/memberships` (`wallet-memberships`) → `wallecx/MembershipsTab.vue`
  - `/wallet/checklists` (`wallet-checklists`) → `wallecx/ChecklistsTab.vue`
  - `/wallet/notes` (`wallet-notes`) → `wallecx/NotesTab.vue`
  - `/wallet/groups` (`wallet-groups`) → `wallecx/GroupsTab.vue`
  - Any other `/wallet/*` child redirects to `/wallet`.
- `/login` → `Login.vue`. On success, redirects to `?redirect=` or defaults to `/wallet`.

## Wallet shell and navigation

`WalletLayout.vue` owns everything the old `WallecxApp.vue` `<Tabs>` shell used to: the persistent desktop sidebar (`min-width: 1024px`), the mobile `Drawer`, the `Suspense` fallback keyed by `route.meta.skeleton`, the SW update prompt / storage-persistence logic, `PwaInstallBanner`, and `ConfirmDialog`. Feature sections remain in `src/components/wallecx/`.

- `src/lib/wallet/navigation.ts` is the pure nav model (`WALLET_NAV_SECTIONS`) plus the `?action=…` → route map (`ACTION_ROUTE_MAP`). It must not import the router.
- Deep links (`/wallet/transactions?action=add-expense`, PWA shortcuts) are decoded once in `WalletLayout` into the `useWalletAction` singleton, then the destination section's `watch(pendingAction, …, { immediate: true })` consumes and clears it. Sections only clear actions they actually handle.
- `useWalletNav` is the shared Drawer open/close singleton used by both `WalletLayout` and the navbar hamburger. It also holds the desktop collapse preference (persisted to `kaheeta:sidebar-collapsed`); the sidebar has three states: expanded (240px), collapsed icon rail (72px, labels exposed via `aria-label`/`title`), and the mobile Drawer below 1024px.
- `src/lib/finance/overview.ts` builds the Overview summary (month spend/income, budget left, six-month trend, recent activity) from `kaheeta_transactions` + `kaheeta_budgets`, in one display currency; it is pure and unit-tested.
- The sidebar offsets itself with `--kaheeta-navbar-height` (defined in `base.css`); keep that value in sync with `KaheetaNavBar`.

`App.vue` renders one shared navbar — `KaheetaNavBar` — across **all** routes inside a flex-column shell (`<div class="flex min-h-screen flex-col">` → navbar + `<main class="flex flex-1 flex-col">`). The theme toggle is always visible in the navbar (every auth state). The rest adapts via `useProfileMenu`: logged-out shows a "Log in" CTA; logged-in shows the profile menu (My Wallet / Log out). `App.vue` passes `:show-login="route.name !== 'login'"` so the login page doesn't show a redundant "Log in" button.

## Finance domain (accounts, ledger, reports)

- `kaheeta_accounts` is a real PocketBase collection (user-scoped list/view/create/update/delete rules, so records are never visible across accounts). Backend changes are recorded in `pocketbase/BACKEND-CHANGELOG.md` with pre/post snapshots in `pocketbase/schema/`; append entries, never edit history.
- The finance domain lives beside the wallecx features rather than inside them: `src/lib/finance/` holds the pure helpers (money math, account selectors, per-currency net worth, ledger filters, reports, group-balance aggregation) and `src/components/finance/` holds the UI (`AccountsView`, `TransactionsView` + List/Reports, `ManageTransaction`, `ManageBudget`).
- **Account balances are derived from the ledger.** `AccountsView` and `Overview` fetch all non-deleted `kaheeta_transactions` for the user to compute live balances; this is a known unbounded read until a server aggregate lands in Phase 4.
- **Money convention:** every finance amount is an **integer in minor units** (centavos), never a float. `credit` accounts store the amount owed as a **negative** balance, so summing signed balances yields net worth directly.
- **Never sum across currencies.** Net worth/asset totals are grouped and returned per currency code.
- Accounts are **archived, not deleted**, by default (`archived` flag); an account can only be deleted when no transaction references it. Archived accounts are excluded from totals unless explicitly included.
- The ledger lives in `kaheeta_transactions` (`expense` / `income` / `transfer`), with `kaheeta_categories` for suggestions and `kaheeta_budgets` for category budgets. `amount` is always a positive integer in minor units; `type` determines the sign. Transfers post `-amount` to `account` and `+amount` to `transfer_account` and are net-worth neutral.
- Soft-deleted transactions (`deleted_at` non-empty) are excluded from balances, reports, and lists. `client_id` is the idempotency key (manual UUID, import `legacy-<id>`).
- The legacy `wallecx_expenses` collection remains untouched as a rollback archive; the live UI reads `kaheeta_transactions`. `/wallet/expenses` redirects to `/wallet/transactions`.
- **Legacy import (one-time, Phase 3B):** `src/lib/finance/legacyImport.ts` is a pure planner/runner driven by injected ports; `LegacyImportCard.vue` is the only live reader of `wallecx_expenses` and only appears while both `kaheeta_user_settings` flags (`legacy_expenses_imported_at`, `legacy_budgets_imported_at`) are empty. It maps decimals with `Math.round(amount * 100)`, keys rows as `legacy-<id>`, copies receipts through `pb.files.getToken()`, and sets the flags only after every verification check passes — so a failed run stays resumable. Never write those flags by hand, and never touch `note_encryption_salt` when updating settings.
- The legacy Expenses UI is retired: its components, `expenseSchema.ts`, `expenseMapper.ts` and `expenseBudgetMapper.ts` are gone. `PAYMENT_MODES` survived the retirement in `src/lib/wallecx/paymentModes.ts` because split expenses still use it.

### Planning layer (Phase 4: budgets, recurring, forecast)

- `/wallet/budgets` (`wallet-budgets`) lists category budgets with live progress; `src/lib/finance/budgets.ts` owns the monthly/yearly window math and `ManageBudget.vue` is the single create/edit/delete editor; the Reports tab only shows progress.
- Recurring rules live in `kaheeta_recurring_transactions` and use `src/lib/finance/recurring.ts` for occurrence math. Monthly/yearly advances clamp to the month end (Jan 31 → Feb 28/29); because `next_date` is advanced destructively, a rule anchored on the 31st drifts after a clamped month — accepted behavior, documented in the module.
- `src/lib/finance/forecast.ts` is the pure projection engine: one currency at a time, current balances from the ledger, recurring occurrences plus future-dated one-off transactions, `liquid` = cash + bank + e-wallet only, transfers net-worth neutral. `safeToSpend = max(0, liquidNow − committed expenses until next income − 10% buffer)`.
- `src/lib/finance/recurringAutoPost.ts` + `composables/useRecurringAutoPost.ts` post due rules once per session. `client_id = recurring-<ruleId>-<YYYY-MM-DD>` and the unique `(user, client_id)` index make it idempotent across tabs/reloads. A rule is advanced (`next_date`, `last_posted_date`, and `active = false` past `end_date`) only after every due occurrence was created — a failure leaves it untouched so the next launch retries.
- `kaheeta_transactions.source` is now `manual | import | recurring`; only auto-post writes `recurring`.
- `/wallet/forecast` (`wallet-forecast`) renders the 30/60/90-day projection, safe-to-spend, upcoming bills, and the recurring-rule CRUD. The Overview surfaces a self-contained forecast summary whose errors never block the rest of the dashboard.
- `/wallet/insights` (`wallet-insights`) renders net-worth history: `src/lib/finance/netWorthHistory.ts` builds one monthly series per currency (never summed) by sweeping the ledger once, oldest point first. History starts at the earliest non-archived account's `created` month, older-dated transactions fold into the first point, and future-dated rows fold into the last point so the chart's final value matches the Overview (which counts every non-deleted row). Archived accounts are excluded so the last point equals the Overview net-worth figure. `liabilities` is the sum of credit balances clamped at zero (an overpaid card is an asset, not a negative liability) and `assets = net + liabilities`, so the three figures always reconcile.

## The "wallecx" vs "kaheeta" boundary (read before renaming anything)

This app was extracted and rebranded from a feature called "Wallecx". The string `wallecx` survives in several roles, and they are **not** interchangeable:

- **`wallecx_*` = PocketBase collection names** (`wallecx_vaccinations`, `wallecx_memberships`, `wallecx_expenses`, `wallecx_expense_categories`, `wallecx_expense_budgets`). These are real tables on a **shared backend** — **never rename them** or data access breaks.
- **`.wallecx-*` CSS classes and `WallecxSkeleton`/`WallecxToolbar` filenames** are internal and intentionally left un-rebranded. Don't churn them.
- **`kaheeta:*` localStorage keys** (`kaheeta:theme`, `kaheeta:view-mode`, etc.) and all user-facing display text are the rebranded surface. New keys should use the `kaheeta:` prefix.

The backend is shared with the origin project (default `VITE_API_BASE_URL=https://api.delveen.cc`); its CORS is wildcard, so no origin allowlisting is needed.

## PocketBase data layer (`src/lib/pocketbase/`)

All backend access goes through this layer — components never `new PocketBase()`:

- `index.ts` exports the singleton `pb`. `stores/auth.ts` (Pinia) wraps `pb.authStore` for `isLoggedIn` / `login` / `logout`. It also hosts **subdomain SSO** with `delveen.cc`: `syncAuthFromCookie()` treats the shared `.delveen.cc` `pb_auth` cookie as the source of truth on `*.delveen.cc` (called at module load and in `router.beforeEach`; skipped on localhost/previews).
- **List reads use `instrumentedGetFullList<T>(collection, options)`** (`perfInstrument.ts`), not `pb.collection().getFullList()` directly. It records payload size / duration to `kaheeta:perf-*` and logs counts only (never record content).
- **`backendContract.ts` + `schemaContract.ts` encode the finance schema contract**: the expected fields/rules/indexes for the six in-scope `kaheeta_*` collections, plus a pure drift auditor (`auditSchema`/`formatAudit`). `npm run verify:backend` diffs live config against it using `PB_URL` (defaults to `VITE_API_BASE_URL`) and `PB_SUPERUSER_TOKEN` or `PB_SUPERUSER_EMAIL` + `PB_SUPERUSER_PASSWORD`; it must stay green. Never relax the contract to silence a red audit — fix the backend (backup + snapshots) and append a `pocketbase/BACKEND-CHANGELOG.md` entry.
- **Writes go through `mapToUpdateX(record)` mappers** (`vaccinationMapper.ts`, `membershipMapper.ts`, `expenseMapper.ts`, `expenseBudgetMapper.ts`) that strip a typed record down to its writable fields before create/update.

Per-feature types live in `src/types/wallecx/<feature>/types.d.ts`; feature helpers (image compression, currency, period math, zod schemas) live in `src/lib/wallecx/`.

## Conventions that aren't obvious from a single file

- **PrimeVue components are auto-imported** via `unplugin-vue-components` + `PrimeVueResolver` (`vite.config.ts`). Use `<Card>`, `<Button>`, `<Tabs>`, `<Dialog>`, `<Form>`, etc. with **no import statement**. `components.d.ts` is generated and gitignored — don't commit or hand-edit it.
- **`<iconify-icon>` is a registered custom element** (`isCustomElement` in `vite.config.ts`). Icons are `<iconify-icon icon="mdi:...">`, fetched at runtime from the Iconify API.
- **Dark mode** is the `.my-app-dark` class on `<html>`, toggled by `composables/useTheme.ts` and persisted to `kaheeta:theme`. An inline script in `index.html` applies it pre-hydration to prevent a flash — keep that script's key in sync with `useTheme`. The PrimeVue Aura preset (navy `#002244` / amber `#E89820`) is customized in `main.ts`.
- **Mobile-first dialogs:** `composables/useMobileEnv` / `useIsMobile` drive layout. `BaseMobileDialog.vue` renders as a bottom `Drawer` on mobile and a `Dialog` on desktop; `assets/wallecx-overrides.css` handles safe-area insets, 44px touch targets, and iOS auto-zoom prevention.
- **PWA:** `vite-plugin-pwa` with `registerType: 'prompt'` (deliberately never `autoUpdate` — CRUD forms hold unsaved state). The service worker is disabled in dev. `WalletLayout.vue`'s `onMounted` handles iOS 7-day localStorage eviction (re-checks `pb.authStore.isValid`, calls `navigator.storage.persist()`). Manifest `start_url` and all five shortcuts point into `/wallet`.
- TypeScript runs with `noUncheckedIndexedAccess` (stricter than the source project) — indexed access is `T | undefined`.
