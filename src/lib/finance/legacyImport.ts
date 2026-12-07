import type { ExpenseBudget } from '@/types/wallecx/expense-budgets/types'
import type { ExpenseCategories } from '@/types/wallecx/expense-categories/types'
import type { Expenses } from '@/types/wallecx/expenses/types'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import { parseAmountToMinor } from './money'

/**
 * Legacy (`wallecx_*`) → finance-domain (`kaheeta_*`) import planner and runner.
 *
 * Pure module: no PocketBase, no Vue, no network. Every read/write the import
 * needs is injected through {@link LegacyImportPorts}, so the planner functions
 * (`mapLegacyExpense`, `planCategoryCreates`, `planBudgetCreates`,
 * `verifyImport`) stay synchronous and unit-testable, and `runLegacyImport` can
 * be driven by a fake ports object.
 *
 * Conventions carried over from the finance domain:
 * - legacy `amount` is a decimal (`7959.5`) and becomes **integer minor units**
 *   via {@link toMinorUnits}; every imported transaction is an `expense`.
 * - `client_id` is the idempotency key (`legacy-<id>`), so a re-run skips rows
 *   that already exist instead of duplicating them.
 * - A transaction that has a receipt is never created without its blob: the
 *   read+create pair is retried `RECEIPT_MAX_ATTEMPTS` times and then the whole
 *   run aborts (no flags are set), leaving the import resumable.
 * - `prepareLegacyExpenses` splits rows the target schema can never accept
 *   (zero amount, malformed date, empty description) into non-fatal failures, so
 *   one bad legacy row cannot dead-end every retry.
 * - Verification checks what *exists* on the target (deduped category names and
 *   `(category, period)` budget pairs), never how many rows this run created, so
 *   a resumed or partially-preexisting import can still finish.
 */

/** Legacy amounts are assumed to be Philippine pesos. */
export const IMPORT_CURRENCY = 'PHP'

/** Receipt upload attempts before the run aborts. */
export const RECEIPT_MAX_ATTEMPTS = 3

/** Base delay of the receipt retry backoff: 100ms, 300ms, … */
const RECEIPT_BACKOFF_MS = 100

/**
 * Convert a legacy decimal amount to integer minor units.
 *
 * Legacy amounts are always positive; zero, negative and non-finite values are
 * coerced to `0` so a malformed record can never affect balances or totals.
 *
 * Rounding goes through the finance domain's string math (`parseAmountToMinor`,
 * half away from zero) so `1.005` becomes `101`, matching every other money
 * input in the app instead of IEEE-754 drift.
 */
export function toMinorUnits(amount: number): number {
  const numeric = Number(amount)
  if (!Number.isFinite(numeric) || numeric <= 0) return 0

  // Canonical decimal string: toFixed(10) kills float noise (0.1+0.2), the
  // trailing-zero strip leaves ≤3 decimals so money.ts can parse it.
  const decimal = numeric.toFixed(10).replace(/\.?0+$/, '')
  const parsed = parseAmountToMinor(decimal)
  return parsed === null ? Math.round(numeric * 100) : parsed
}

/** Stable idempotency key for a legacy row: `legacy-<legacyId>`. */
export function legacyClientId(legacyId: string): string {
  return `legacy-${legacyId}`
}

/** `kaheeta_transactions.description` is required, 1–120 chars. */
const DESCRIPTION_MAX_LENGTH = 120

/** `kaheeta_transactions.category` / `kaheeta_categories.name` cap. */
const CATEGORY_MAX_LENGTH = 60

/** `kaheeta_transactions.notes` cap. */
const NOTES_MAX_LENGTH = 2000

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** `YYYY-MM-DD…` — PocketBase `date` fields round-trip with a time suffix. */
const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value
}

/**
 * Normalize a PocketBase `date` field value to a bare `YYYY-MM-DD` day.
 *
 * **This is the format the backend actually returns.** The legacy form submitted
 * `2026-05-24`, but PocketBase stores dates as `2026-05-24 00:00:00.000Z` and
 * returns that on reads, so a strict `YYYY-MM-DD` test rejects every real row.
 * `kaheeta_transactions.transaction_date` is compared as a string elsewhere, so
 * the posted value must be the bare day.
 *
 * Returns `null` when the value is empty, not a date, or an impossible calendar
 * day (`2026-02-31`), which `Date.parse` would silently roll over.
 */
export function normalizeLegacyDate(value: string): string | null {
  const trimmed = (value ?? '').trim()
  if (trimmed === '') return null

  const candidate = DATE_PREFIX.test(trimmed) ? trimmed.slice(0, 10) : trimmed
  if (!DATE_PATTERN.test(candidate)) return null

  const [yearRaw, monthRaw, dayRaw] = candidate.split('-')
  const year = Number(yearRaw)
  const month = Number(monthRaw)
  const day = Number(dayRaw)
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null
  }

  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (Number.isNaN(parsed.getTime())) return null
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null
  }

  return candidate
}

/** A ledger row produced from a legacy expense, ready for `createTransaction`. */
export interface MappedTransaction {
  type: 'expense'
  account: string
  amount: number
  currency: string
  category: string
  description: string
  notes: string
  transaction_date: string
  source: 'import'
  client_id: string
  legacy_id: string
}

/** Map one legacy expense onto a finance-domain expense transaction. */
export function mapLegacyExpense(record: Expenses, accountId: string): MappedTransaction {
  return {
    type: 'expense',
    account: accountId,
    amount: toMinorUnits(record.amount),
    currency: IMPORT_CURRENCY,
    // Same silent normalization as `prepareLegacyExpenses`, so every posted row
    // satisfies the target schema even when the caller maps a raw legacy record.
    category: truncate(record.category ?? '', CATEGORY_MAX_LENGTH),
    description: truncate(record.description ?? '', DESCRIPTION_MAX_LENGTH),
    notes: truncate(record.notes ?? '', NOTES_MAX_LENGTH),
    // Legacy rows read back as `YYYY-MM-DD 00:00:00.000Z`; the ledger compares
    // `transaction_date` as a string, so always post the bare day.
    transaction_date: normalizeLegacyDate(record.expense_date ?? '') ?? record.expense_date,
    source: 'import',
    client_id: legacyClientId(record.id),
    legacy_id: record.id,
  }
}

/** A category that still has to be created on the target side. */
export interface MappedCategory {
  name: string
  kind: 'expense'
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase()
}

function categoryKey(kind: string, name: string): string {
  return `${kind}:${normalizeName(name)}`
}

/**
 * Decide which legacy categories need creating.
 *
 * Names already present on the target for the same kind are skipped
 * (case-insensitive, trimmed) and duplicate legacy names are collapsed, so the
 * planner is safe to run against a partially imported backend.
 */
export function planCategoryCreates(
  legacy: ExpenseCategories[],
  existing: FinanceCategory[],
): MappedCategory[] {
  const seen = new Set<string>()
  for (const category of existing) {
    seen.add(categoryKey(category.kind, category.name))
  }

  const plans: MappedCategory[] = []
  for (const category of legacy) {
    const name = category.name.trim()
    if (name === '') continue

    const key = categoryKey('expense', name)
    if (seen.has(key)) continue

    seen.add(key)
    plans.push({ name, kind: 'expense' })
  }
  return plans
}

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug === '' ? 'category' : slug
}

/**
 * Union of the category collection and the distinct names used by expenses.
 *
 * Legacy `wallecx_expenses.category` is a denormalized *name*, not a relation,
 * so the category collection can be empty (or incomplete) while expenses still
 * reference names. Missing names are synthesized as minimal `ExpenseCategories`
 * records so planning and verification expect every category the imported
 * transactions actually use.
 *
 * The collection's own records keep their order and spelling; synthesized rows
 * are appended in first-use order, deduped case-insensitively.
 */
export function mergeLegacyCategories(
  categories: ExpenseCategories[],
  expenses: Expenses[],
): ExpenseCategories[] {
  const merged: ExpenseCategories[] = [...categories]
  const seen = new Set<string>()
  const usedIds = new Set<string>()

  for (const category of merged) {
    const name = (category.name ?? '').trim()
    if (name !== '') seen.add(normalizeName(name))
    usedIds.add(category.id)
  }

  for (const record of expenses) {
    const name = (record.category ?? '').trim()
    if (name === '') continue

    const key = normalizeName(name)
    if (seen.has(key)) continue
    seen.add(key)

    const baseId = `legacy-expense-category-${slugify(name)}`
    let id = baseId
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)

    merged.push({
      id,
      collectionId: 'pbc_wallecx_expense_categories',
      collectionName: 'wallecx_expense_categories',
      created: '',
      updated: '',
      user: '',
      name,
    })
  }

  return merged
}

/** A budget that still has to be created on the target side. */
export interface MappedBudget {
  category: string
  period: 'monthly' | 'yearly'
  amount: number
  currency: string
  legacy_id: string
}

function budgetKey(category: string, period: string): string {
  return `${normalizeName(category)}|${period}`
}

/**
 * Decide which legacy budgets need creating.
 *
 * `budget_type` maps 1:1 onto `period`, the amount is converted to minor units
 * and `legacy_id` is carried over for traceability. A `(category, period)` pair
 * already present on the target is skipped.
 */
export function planBudgetCreates(
  legacy: ExpenseBudget[],
  existing: FinanceBudget[],
): MappedBudget[] {
  const seen = new Set<string>()
  for (const budget of existing) {
    seen.add(budgetKey(budget.category, budget.period))
  }

  const plans: MappedBudget[] = []
  for (const budget of legacy) {
    const category = budget.category.trim()
    if (category === '') continue

    const key = budgetKey(category, budget.budget_type)
    if (seen.has(key)) continue

    seen.add(key)
    plans.push({
      category,
      period: budget.budget_type,
      amount: toMinorUnits(budget.amount),
      currency: IMPORT_CURRENCY,
      legacy_id: budget.id,
    })
  }
  return plans
}

/** One legacy row that could not be imported. */
export interface ImportFailure {
  legacyId: string
  description: string
  message: string
}

/** Legacy rows split into what can be posted and why the rest cannot. */
export interface PreparedLegacy {
  importable: Expenses[]
  invalid: ImportFailure[]
}

/**
 * Split legacy expenses into importable rows and schema-invalid failures.
 *
 * A validation failure (zero/negative amount, malformed date, empty
 * description) is *non-fatal*: the run reports it in `failures` and keeps going,
 * so one bad legacy row can never permanently dead-end the import. Length
 * overflows are normalized silently instead (description 120, category 60,
 * notes 2000), matching the `kaheeta_transactions` field limits.
 */
export function prepareLegacyExpenses(expenses: Expenses[]): PreparedLegacy {
  const importable: Expenses[] = []
  const invalid: ImportFailure[] = []

  for (const record of expenses) {
    const description = (record.description ?? '').trim()
    const amount = Number(record.amount)
    const expenseDate = normalizeLegacyDate(record.expense_date ?? '')

    if (!Number.isFinite(amount) || amount <= 0) {
      invalid.push({
        legacyId: record.id,
        description,
        message: 'Amount must be greater than zero.',
      })
      continue
    }

    if (expenseDate === null) {
      invalid.push({
        legacyId: record.id,
        description,
        message: 'Transaction date must be a valid YYYY-MM-DD date.',
      })
      continue
    }

    if (description === '') {
      invalid.push({
        legacyId: record.id,
        description,
        message: 'Description is required.',
      })
      continue
    }

    importable.push({
      ...record,
      amount,
      expense_date: expenseDate,
      description: truncate(description, DESCRIPTION_MAX_LENGTH),
      category: truncate(record.category ?? '', CATEGORY_MAX_LENGTH),
      notes: truncate(record.notes ?? '', NOTES_MAX_LENGTH),
    })
  }

  return { importable, invalid }
}

/** Running totals for one import run. */
export interface ImportSummary {
  imported: number
  skipped: number
  categoriesCreated: number
  budgetsCreated: number
  failures: ImportFailure[]
}

/** One post-run sanity check. */
export interface ImportChecks {
  key: 'count' | 'sum' | 'receipts' | 'categories' | 'budgets' | 'account'
  label: string
  expected: number
  actual: number
  ok: boolean
}

/** Result of comparing legacy expectations with what actually landed. */
export interface ImportVerification {
  ok: boolean
  checks: ImportChecks[]
}

/** Minimal shape of a re-read ledger row (imported rows only). */
export interface ImportedTransactionRow {
  legacy_id?: string
  amount: number
  receipt?: string
  account?: string
}

function makeCheck(
  key: ImportChecks['key'],
  label: string,
  expected: number,
  actual: number,
): ImportChecks {
  return { key, label, expected, actual, ok: expected === actual }
}

/** Distinct category names used by legacy expenses (verification fallback). */
function distinctExpenseCategoryNames(legacy: Expenses[]): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const record of legacy) {
    const name = normalizeName(record.category ?? '')
    if (name === '' || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

/** Deduped category names the import is expected to leave on the target. */
function categoryPlanNames(legacy: ExpenseCategories[]): string[] {
  return planCategoryCreates(legacy, []).map((plan) => plan.name)
}

/** Deduped `(category, period)` keys the import is expected to leave on the target. */
function budgetPlanKeys(legacy: ExpenseBudget[]): string[] {
  return planBudgetCreates(legacy, []).map((plan) => budgetKey(plan.category, plan.period))
}

function presentCategoryCount(names: string[], target: FinanceCategory[]): number {
  const present = new Set<string>()
  for (const category of target) present.add(categoryKey(category.kind, category.name))
  return names.filter((name) => present.has(categoryKey('expense', name))).length
}

function presentBudgetCount(keys: string[], target: FinanceBudget[]): number {
  const present = new Set<string>()
  for (const budget of target) present.add(budgetKey(budget.category, budget.period))
  return keys.filter((key) => present.has(key)).length
}

/**
 * How many of the distinct legacy category names already exist on the target.
 *
 * Uses the same trimmed/case-insensitive key as `planCategoryCreates`, and an
 * income category with a matching name does not count as present. Counting
 * *presence* (not rows created by one run) is what makes a resumed import
 * verifiable even when an earlier run already created the categories.
 */
export function countPresentCategories(
  legacy: ExpenseCategories[],
  target: FinanceCategory[],
): number {
  return presentCategoryCount(categoryPlanNames(legacy), target)
}

/** How many distinct legacy `(category, period)` pairs exist on the target. */
export function countPresentBudgets(legacy: ExpenseBudget[], target: FinanceBudget[]): number {
  return presentBudgetCount(budgetPlanKeys(legacy), target)
}

/**
 * Compare the legacy set with what is actually on the target now.
 *
 * Always returns the five base checks, plus an `account` check when `accountId`
 * is supplied, so callers can surface exactly what drifted.
 *
 * Rows are matched by **identity**, not by count: only `imported` rows whose
 * `legacy_id` belongs to the prepared (importable) legacy set are compared. A
 * stale row left over from a legacy record that has since been deleted is
 * ignored rather than making verification impossible forever.
 *
 * `legacyCategories`/`legacyBudgets` are optional refinements: when supplied
 * (as `runLegacyImport` always does) the category/budget expectations are the
 * exact deduped plan sizes. Without them the category expectation falls back to
 * the distinct category names used by the legacy expenses and the budget
 * expectation is `0` (nothing to compare against).
 *
 * `targetCategories`/`targetBudgets` switch the "actual" side from the
 * this-run creation counters (`categoriesCreated`/`budgetsCreated`, the
 * back-compat default) to *presence*: how many expected names/keys exist on the
 * target. Presence is the only check that survives a resumed run (a second run
 * creates nothing but expects everything) and pre-existing target rows.
 */
export function verifyImport(args: {
  legacy: Expenses[]
  imported: ImportedTransactionRow[]
  categoriesCreated: number
  budgetsCreated: number
  legacyCategories?: ExpenseCategories[]
  legacyBudgets?: ExpenseBudget[]
  targetCategories?: FinanceCategory[]
  targetBudgets?: FinanceBudget[]
  accountId?: string
}): ImportVerification {
  const { importable } = prepareLegacyExpenses(args.legacy)
  const expectedIds = new Set(importable.map((record) => record.id))
  const rows = args.imported.filter((row) => {
    const legacyId = row.legacy_id ?? ''
    return legacyId !== '' && expectedIds.has(legacyId)
  })

  const expectedSum = importable.reduce((sum, record) => sum + toMinorUnits(record.amount), 0)
  const actualSum = rows.reduce((sum, row) => sum + row.amount, 0)

  const expectedReceipts = importable.filter((record) => Boolean(record.receipt)).length
  const actualReceipts = rows.filter((row) => Boolean(row.receipt)).length

  const expectedCategoryNames = args.legacyCategories
    ? categoryPlanNames(args.legacyCategories)
    : distinctExpenseCategoryNames(args.legacy)
  const expectedCategories = expectedCategoryNames.length
  const actualCategories = args.targetCategories
    ? presentCategoryCount(expectedCategoryNames, args.targetCategories)
    : args.categoriesCreated

  const expectedBudgetKeys = args.legacyBudgets ? budgetPlanKeys(args.legacyBudgets) : []
  const expectedBudgets = expectedBudgetKeys.length
  const actualBudgets = args.targetBudgets
    ? presentBudgetCount(expectedBudgetKeys, args.targetBudgets)
    : args.budgetsCreated

  const checks: ImportChecks[] = [
    makeCheck('count', 'Transactions', importable.length, rows.length),
    makeCheck('sum', 'Amount total', expectedSum, actualSum),
    makeCheck('receipts', 'Receipts', expectedReceipts, actualReceipts),
    makeCheck('categories', 'Categories', expectedCategories, actualCategories),
    makeCheck('budgets', 'Budgets', expectedBudgets, actualBudgets),
  ]

  if (args.accountId) {
    const accountId = args.accountId
    checks.push(
      makeCheck(
        'account',
        'Imported account',
        importable.length,
        rows.filter((row) => row.account === accountId).length,
      ),
    )
  }

  return { ok: checks.every((check) => check.ok), checks }
}

/** Ordered phases of a run, for progress UIs. */
export type ImportPhase = 'categories' | 'budgets' | 'transactions' | 'verify'

/** Progress event emitted between and inside phases. */
export interface ImportProgress {
  phase: ImportPhase
  done: number
  total: number
}

/**
 * Everything `runLegacyImport` needs from the outside world.
 *
 * Mapping the legacy collections and the target collections is the caller's
 * job — the runner only orchestrates planning, retrying and verification.
 */
export interface LegacyImportPorts {
  loadLegacy(): Promise<{
    expenses: Expenses[]
    categories: ExpenseCategories[]
    budgets: ExpenseBudget[]
  }>
  /** Existing target-side rows used for upsert/skip decisions + already-imported client ids. */
  loadExisting(): Promise<{
    categories: FinanceCategory[]
    budgets: FinanceBudget[]
    clientIds: Set<string>
  }>
  /** Re-read the ledger after the run, for verification. */
  loadImportedTransactions(): Promise<ImportedTransactionRow[]>
  /** Re-read the target categories/budgets after the run (defaults to `loadExisting()`). */
  loadTargetRows?(): Promise<{ categories: FinanceCategory[]; budgets: FinanceBudget[] }>
  createCategory(input: MappedCategory): Promise<void>
  createBudget(input: MappedBudget): Promise<void>
  createTransaction(input: MappedTransaction, receipt?: Blob): Promise<void>
  readReceipt(record: Expenses): Promise<Blob>
  setImportedFlags(at: string): Promise<void>
  onProgress?: (event: ImportProgress) => void
  sleep?: (ms: number) => Promise<void>
}

/** Outcome of one import attempt. */
export interface ImportResult {
  ok: boolean
  summary: ImportSummary
  verification: ImportVerification | null
}

function emptySummary(): ImportSummary {
  return {
    imported: 0,
    skipped: 0,
    categoriesCreated: 0,
    budgetsCreated: 0,
    failures: [],
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** `created` ascending, stable (modern Array#sort is stable). */
function sortByCreated(expenses: Expenses[]): Expenses[] {
  return [...expenses].sort((a, b) => {
    if (a.created === b.created) return 0
    return a.created < b.created ? -1 : 1
  })
}

/**
 * Run the legacy import end to end.
 *
 * The run is resumable and idempotent: already-imported `client_id`s are
 * skipped, and any failure leaves the imported flags untouched so the caller can
 * retry. The legacy arrays are never mutated.
 */
export async function runLegacyImport(
  ports: LegacyImportPorts,
  accountId: string,
  now: Date = new Date(),
): Promise<ImportResult> {
  const summary = emptySummary()
  if (!accountId) return { ok: false, summary, verification: null }

  const sleep = ports.sleep ?? defaultSleep
  const [legacy, existing] = await Promise.all([ports.loadLegacy(), ports.loadExisting()])

  // Schema-invalid legacy rows are surfaced as failures up front and skipped;
  // they must never abort an otherwise importable run (retrying would fail
  // identically forever).
  const { importable, invalid } = prepareLegacyExpenses(legacy.expenses)
  summary.failures.push(...invalid)

  // Nothing importable means nothing was written, so "done" must never be
  // stamped: setting the flags here would hide the card forever while the
  // ledger stayed empty (exactly what a date-format bug did once).
  if (legacy.expenses.length > 0 && importable.length === 0) {
    return { ok: false, summary, verification: null }
  }

  const legacyCategories = mergeLegacyCategories(legacy.categories, importable)
  const categoryPlans = planCategoryCreates(legacyCategories, existing.categories)
  for (const [index, category] of categoryPlans.entries()) {
    try {
      await ports.createCategory(category)
    } catch (error) {
      summary.failures.push({
        legacyId: '',
        description: 'Categories',
        message: errorMessage(error),
      })
      ports.onProgress?.({
        phase: 'categories',
        done: index + 1,
        total: categoryPlans.length,
      })
      return { ok: false, summary, verification: null }
    }
    summary.categoriesCreated += 1
    ports.onProgress?.({
      phase: 'categories',
      done: index + 1,
      total: categoryPlans.length,
    })
  }

  const budgetPlans = planBudgetCreates(legacy.budgets, existing.budgets)
  for (const [index, budget] of budgetPlans.entries()) {
    try {
      await ports.createBudget(budget)
    } catch (error) {
      summary.failures.push({
        legacyId: '',
        description: 'Budgets',
        message: errorMessage(error),
      })
      ports.onProgress?.({
        phase: 'budgets',
        done: index + 1,
        total: budgetPlans.length,
      })
      return { ok: false, summary, verification: null }
    }
    summary.budgetsCreated += 1
    ports.onProgress?.({
      phase: 'budgets',
      done: index + 1,
      total: budgetPlans.length,
    })
  }

  const ordered = sortByCreated(importable)
  const total = ordered.length

  for (const [index, record] of ordered.entries()) {
    const clientId = legacyClientId(record.id)

    if (existing.clientIds.has(clientId)) {
      summary.skipped += 1
      ports.onProgress?.({ phase: 'transactions', done: index + 1, total })
      continue
    }

    const mapped = mapLegacyExpense(record, accountId)

    if (record.receipt) {
      let lastError: unknown = null
      let created = false

      for (let attempt = 1; attempt <= RECEIPT_MAX_ATTEMPTS; attempt += 1) {
        try {
          const blob = await ports.readReceipt(record)
          await ports.createTransaction(mapped, blob)
          created = true
          break
        } catch (error) {
          lastError = error
          if (attempt < RECEIPT_MAX_ATTEMPTS) {
            await sleep(RECEIPT_BACKOFF_MS * 3 ** (attempt - 1))
          }
        }
      }

      if (!created) {
        summary.failures.push({
          legacyId: record.id,
          description: mapped.description,
          message: errorMessage(lastError),
        })
        return { ok: false, summary, verification: null }
      }
    } else {
      try {
        await ports.createTransaction(mapped)
      } catch (error) {
        summary.failures.push({
          legacyId: record.id,
          description: mapped.description,
          message: errorMessage(error),
        })
        return { ok: false, summary, verification: null }
      }
    }

    summary.imported += 1
    ports.onProgress?.({ phase: 'transactions', done: index + 1, total })
  }

  ports.onProgress?.({ phase: 'verify', done: 0, total: 1 })
  const imported = await ports.loadImportedTransactions()
  ports.onProgress?.({ phase: 'verify', done: 1, total: 1 })

  const loadTargetRows = ports.loadTargetRows ?? ports.loadExisting
  const target = await loadTargetRows()
  const verification = verifyImport({
    legacy: legacy.expenses,
    imported,
    categoriesCreated: summary.categoriesCreated,
    budgetsCreated: summary.budgetsCreated,
    legacyCategories,
    legacyBudgets: legacy.budgets,
    targetCategories: target.categories,
    targetBudgets: target.budgets,
    accountId,
  })

  if (!verification.ok) return { ok: false, summary, verification }

  try {
    await ports.setImportedFlags(now.toISOString())
  } catch (error) {
    summary.failures.push({
      legacyId: '',
      description: 'Imported flags',
      message: errorMessage(error),
    })
    return { ok: false, summary, verification }
  }

  return { ok: true, summary, verification }
}
