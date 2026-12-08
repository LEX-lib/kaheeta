import { expect, type Page, type Request, type Route } from "@playwright/test";

/**
 * Phase 3B legacy import e2e harness.
 *
 * Stateful, in-memory mock of every collection the `LegacyImportCard` touches:
 *   - GET  wallecx_expenses / wallecx_expense_categories / wallecx_expense_budgets
 *   - GET  kaheeta_user_settings            (404 when `settings: null`)
 *   - GET  kaheeta_transactions             (honours the `legacy_id != ""` /
 *                                            `client_id = "…"` filters)
 *   - POST kaheeta_transactions             (JSON + multipart/form-data)
 *   - POST kaheeta_categories / kaheeta_budgets
 *   - PATCH/POST kaheeta_user_settings      (the import flags)
 *   - POST /api/files/token  +  GET /api/files/wallecx_expenses/**
 *
 * Register AFTER `stubPocketBase` so these routes win. The returned store is a
 * live view of the writes the card performed, which is what the assertions use.
 *
 * Writes are **not** rebuilt from the seed: a created row stores exactly what
 * the request body carried (a missing field stays missing) and every create is
 * validated against `pocketbase/schema/20261207T080107Z-post-phase-3.json`
 * (required fields, ranges, selects, file mime types, unique `client_id`), so a
 * request production would reject fails here too instead of passing silently.
 */

type Rec = Record<string, unknown>;

const AUTH_USER = "e2e_user";
const BASE_TIME = Date.UTC(2026, 10, 1);

/** PocketBase's shape for a create that failed field validation. */
const CREATE_FAILED = "Failed to create record.";

const TRANSACTION_TYPES = new Set(["expense", "income", "transfer"]);
const TRANSACTION_SOURCES = new Set(["manual", "import"]);
const CATEGORY_KINDS = new Set(["expense", "income"]);
const BUDGET_PERIODS = new Set(["monthly", "yearly"]);
const RECEIPT_MIME_BY_EXTENSION: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
};

interface FieldError {
  code: string;
  message: string;
}

type FieldErrors = Record<string, FieldError>;

function required(message = "Cannot be blank."): FieldError {
  return { code: "validation_required", message };
}

function invalid(message: string): FieldError {
  return { code: "validation_invalid", message };
}

function notUnique(message: string): FieldError {
  return { code: "validation_not_unique", message };
}

function minValue(min: number): FieldError {
  return {
    code: "validation_min_value",
    message: `Must be greater than or equal to ${min}.`,
  };
}

function maxValue(max: number, unit = ""): FieldError {
  return { code: "validation_max_value", message: `Must be at most ${max}${unit}.` };
}

/** PocketBase-shaped 400 for a failed create. */
function validationError(route: Route, data: FieldErrors): Promise<void> {
  return json(route, 400, { status: 400, message: CREATE_FAILED, data });
}

/** PocketBase-shaped timestamp; `index` keeps seeded rows ascending. */
function stamp(index: number): string {
  return new Date(BASE_TIME + index * 60_000).toISOString().replace("T", " ");
}

/** PocketBase-shaped list response, honouring `?page` / `?perPage`. */
function listBody(items: Rec[], url = "http://localhost/"): string {
  const params = new URL(url).searchParams;
  const page = Math.max(1, Number(params.get("page") ?? 1));
  const perPage = Math.max(1, Number(params.get("perPage") ?? 200));
  const start = (page - 1) * perPage;
  return JSON.stringify({
    page,
    perPage,
    totalItems: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / perPage)),
    items: items.slice(start, start + perPage),
  });
}

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function safeJson(text: string | null): Rec | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Rec)
      : null;
  } catch {
    return null;
  }
}

function isMultipart(request: Request): boolean {
  return (request.headers()["content-type"] ?? "").includes(
    "multipart/form-data",
  );
}

/**
 * Read a plain text field out of a multipart body. Deliberately not a full
 * parser — enough to verify what the card posted and to tag the stored row.
 */
function multipartField(text: string, name: string): string {
  const match = text.match(
    new RegExp(`name="${name}"\\r?\\n\\r?\\n([^\\r\\n]*)`),
  );
  return match?.[1] ?? "";
}

/** Filename of the first file part in a multipart body (the receipt). */
function multipartFilename(text: string): string {
  return text.match(/filename="([^"]*)"/)?.[1] ?? "";
}

/**
 * The fields a create request actually carried.
 *
 * Multipart parts are strings; JSON keeps its native types. An absent field
 * reports `undefined` (an empty multipart part is treated as absent) so
 * validation can reject it instead of a seeded value filling the gap.
 */
interface PostedFields {
  get(name: string): unknown;
}

function postedFields(request: Request): PostedFields {
  const text = request.postData() ?? "";

  if (isMultipart(request)) {
    return {
      get(name) {
        const value = multipartField(text, name);
        return value === "" ? undefined : value;
      },
    };
  }

  const body = safeJson(text);
  return {
    get(name) {
      if (!body) return undefined;
      return Object.prototype.hasOwnProperty.call(body, name)
        ? body[name]
        : undefined;
    },
  };
}

/** Filename the create attached as the receipt, or `""`. */
function postedReceiptName(request: Request, fields: PostedFields): string {
  if (isMultipart(request)) {
    return multipartFilename(request.postData() ?? "");
  }
  const value = fields.get("receipt");
  return typeof value === "string" ? value : "";
}

function receiptExtensionAllowed(filename: string): boolean {
  const match = /\.([a-z0-9]+)$/i.exec(filename);
  if (!match?.[1]) return false;
  return match[1].toLowerCase() in RECEIPT_MIME_BY_EXTENSION;
}

/**
 * Validate a `kaheeta_transactions` create against the live collection schema.
 * Mirrors the required fields, ranges, selects, file mime types and
 * `@request.body.user = @request.auth.id` create rule.
 */
function validateTransactionCreate(
  request: Request,
  fields: PostedFields,
): FieldErrors {
  const errors: FieldErrors = {};

  const amountRaw = fields.get("amount");
  if (amountRaw === undefined) {
    errors.amount = required();
  } else {
    const amount = Number(amountRaw);
    if (!Number.isFinite(amount)) {
      errors.amount = invalid("Must be a number.");
    } else if (!Number.isInteger(amount)) {
      errors.amount = invalid("Must be an integer.");
    } else if (amount < 1) {
      errors.amount = minValue(1);
    }
  }

  const descriptionRaw = fields.get("description");
  const description =
    descriptionRaw === undefined ? "" : String(descriptionRaw).trim();
  if (description === "") {
    errors.description = required();
  } else if (description.length > 120) {
    errors.description = maxValue(120, " characters");
  }

  const user = fields.get("user");
  if (user === undefined) errors.user = required();
  else if (user !== AUTH_USER) errors.user = invalid("Invalid user.");

  const clientId = fields.get("client_id");
  if (clientId === undefined || String(clientId).trim() === "") {
    errors.client_id = required();
  }

  const type = fields.get("type");
  if (type === undefined) {
    errors.type = required();
  } else if (!TRANSACTION_TYPES.has(String(type))) {
    errors.type = invalid("Must be one of: expense, income, transfer.");
  }

  const currency = fields.get("currency");
  if (currency === undefined) {
    errors.currency = required();
  } else if (currency !== "PHP") {
    errors.currency = invalid("Only PHP is accepted.");
  }

  if (fields.get("transaction_date") === undefined) {
    errors.transaction_date = required();
  }

  if (fields.get("account") === undefined) {
    errors.account = required();
  }

  const source = fields.get("source");
  if (source === undefined) {
    errors.source = required();
  } else if (!TRANSACTION_SOURCES.has(String(source))) {
    errors.source = invalid("Must be one of: manual, import.");
  }

  const category = fields.get("category");
  if (category !== undefined && String(category).length > 60) {
    errors.category = maxValue(60, " characters");
  }

  const notes = fields.get("notes");
  if (notes !== undefined && String(notes).length > 2000) {
    errors.notes = maxValue(2000, " characters");
  }

  const receipt = postedReceiptName(request, fields);
  if (receipt !== "" && !receiptExtensionAllowed(receipt)) {
    errors.receipt = {
      code: "validation_mime_type",
      message: "Must be a supported image or PDF.",
    };
  }

  return errors;
}

/** A budget create payload as the card posts it (mirrors `MappedBudget`). */
export type MappedBudgetLike = Rec & {
  category?: string;
  period?: "monthly" | "yearly";
  amount?: number;
};

export interface LegacyImportSeed {
  /** `wallecx_expenses` rows (legacy amounts are decimals, e.g. 1234.5). */
  expenses: Rec[];
  /** `wallecx_expense_categories` rows. */
  categories?: Rec[];
  /** `wallecx_expense_budgets` rows. */
  budgets?: Rec[];
  /** `kaheeta_user_settings` record; `null` makes the lookup 404. */
  settings?: Rec | null;
  /** `kaheeta_accounts` rows; defaults to one Cash PHP account. */
  accounts?: Rec[];
  /** Pre-existing `kaheeta_transactions` rows (resume/idempotency tests). */
  transactions?: Rec[];
  /** Status returned by the receipt file URL (default 200). */
  receiptStatus?: number;
  /** Content type returned by the receipt file URL (default `image/webp`). */
  receiptContentType?: string;
  /**
   * Simulate "the create succeeded but its response was lost": rows in
   * `transactions` whose `client_id` is listed here are held back from the
   * initial ledger read, then inserted when that create arrives. The create
   * answers with PocketBase's unique-index 400 and no second row is written.
   */
  lostResponseClientIds?: string[];
}

export interface LegacyImportStore {
  /** Live `kaheeta_transactions` rows: seeded + created by the card. */
  transactions: Rec[];
  /** Live `kaheeta_categories` rows created by the card. */
  categories: Rec[];
  /** POST bodies the card sent to `kaheeta_budgets`. */
  budgetCreates: MappedBudgetLike[];
  /** POST bodies the card sent to `kaheeta_accounts`. */
  accountCreates: Rec[];
  /** Live `kaheeta_accounts` rows (seeded + created by the card). */
  accounts: Rec[];
  /** PATCH bodies sent to `kaheeta_user_settings` (the import flags). */
  flagPatches: Rec[];
  /** POST bodies sent to `kaheeta_user_settings` (no record existed). */
  flagCreates: Rec[];
}

function defaultSettings(): Rec {
  return {
    id: "set1",
    collectionId: "kaheeta_user_settings",
    collectionName: "kaheeta_user_settings",
    user: AUTH_USER,
    note_encryption_salt: "e2e-salt",
    legacy_expenses_imported_at: "",
    legacy_budgets_imported_at: "",
    created: stamp(0),
    updated: stamp(0),
  };
}

function defaultAccount(): Rec {
  return {
    id: "acc-cash",
    collectionId: "kaheeta_accounts",
    collectionName: "kaheeta_accounts",
    user: AUTH_USER,
    name: "Cash",
    type: "cash",
    currency: "PHP",
    opening_balance: 795_950,
    credit_limit: 0,
    color: "",
    icon: "",
    archived: false,
    sort_order: 0,
    created: stamp(0),
    updated: stamp(0),
  };
}

function normalizeExpense(row: Rec, index: number): Rec {
  return {
    id: `le-seed-${index + 1}`,
    collectionId: "wallecx_expenses",
    collectionName: "wallecx_expenses",
    user: AUTH_USER,
    amount: 0,
    // Real PocketBase shape: `date` fields round-trip with a time suffix.
    expense_date: "2026-11-01 00:00:00.000Z",
    category: "",
    description: "",
    notes: "",
    receipt: "",
    payment_mode: "cash",
    created: stamp(index + 1),
    updated: stamp(index + 1),
    ...row,
  };
}

function normalizeColumn(row: Rec, index: number, collection: string): Rec {
  return {
    id: `${collection}-seed-${index + 1}`,
    collectionId: collection,
    collectionName: collection,
    user: AUTH_USER,
    created: stamp(index + 1),
    updated: stamp(index + 1),
    ...row,
  };
}

function normalizeTransaction(row: Rec, index: number): Rec {
  return {
    id: `seed-tx-${index + 1}`,
    collectionId: "kaheeta_transactions",
    collectionName: "kaheeta_transactions",
    user: AUTH_USER,
    account: "acc-cash",
    transfer_account: "",
    type: "expense",
    amount: 0,
    currency: "PHP",
    category: "",
    description: "",
    notes: "",
    transaction_date: "2026-11-01",
    source: "import",
    client_id: "",
    legacy_id: "",
    receipt: "",
    deleted_at: "",
    created: stamp(index + 1),
    updated: stamp(index + 1),
    ...row,
  };
}

/**
 * Build the stored row from what the request actually sent. Fields the card
 * omitted stay absent (only `receipt`/`deleted_at`/`transfer_account` default to
 * their empty value, matching an optional PocketBase field). `amount` is the
 * posted minor-unit number verbatim — never recomputed from the seed.
 */
function transactionRow(
  request: Request,
  fields: PostedFields,
  id: string,
  index: number,
): Rec {
  const row: Rec = {
    id,
    collectionId: "kaheeta_transactions",
    collectionName: "kaheeta_transactions",
    deleted_at: "",
    transfer_account: "",
    receipt: "",
    created: stamp(index),
    updated: stamp(index),
  };

  const copy = (field: string, asNumber = false): void => {
    const value = fields.get(field);
    if (value === undefined) return;
    row[field] = asNumber ? Number(value) : value;
  };

  copy("user");
  copy("account");
  copy("type");
  copy("amount", true);
  copy("currency");
  copy("category");
  copy("description");
  copy("notes");
  copy("transaction_date");
  copy("source");
  copy("client_id");
  copy("legacy_id");
  copy("deleted_at");
  copy("transfer_account");

  const receipt = postedReceiptName(request, fields);
  if (receipt !== "") row.receipt = receipt;

  return row;
}

/**
 * Loose `kaheeta_transactions` filter evaluator.
 *
 * The card relies on `legacy_id != ''` (already-imported lookup + verification)
 * and the Transactions list sends `deleted_at = ""`. Unknown clauses are ignored,
 * so the mock never hides a row the UI expects to see.
 */
function filterTransactions(rows: Rec[], filter: string): Rec[] {
  let result = rows.filter((row) => !row.deleted_at);

  if (/legacy_id\s*!=\s*(?:''|"")/.test(filter)) {
    result = result.filter((row) => String(row.legacy_id ?? "") !== "");
  }

  const clientId = filter.match(/client_id\s*=\s*['"]([^'"]+)['"]/)?.[1];
  if (clientId) result = result.filter((row) => row.client_id === clientId);

  return result;
}

export async function mockLegacyImport(
  page: Page,
  seed: LegacyImportSeed,
): Promise<LegacyImportStore> {
  const legacyExpenses = seed.expenses.map(normalizeExpense);
  const legacyCategories = (seed.categories ?? []).map((row, index) =>
    normalizeColumn(row, index, "wallecx_expense_categories"),
  );
  const legacyBudgets = (seed.budgets ?? []).map((row, index) =>
    normalizeColumn(row, index, "wallecx_expense_budgets"),
  );

  // Rows whose create "succeeded but the response was lost" are not visible to
  // the pre-scan; they appear when the duplicate create lands.
  const lostResponseClientIds = new Set(seed.lostResponseClientIds ?? []);
  const lostResponses = new Map<string, Rec>();
  const transactions: Rec[] = [];
  for (const [index, row] of (seed.transactions ?? []).entries()) {
    const normalized = normalizeTransaction(row, index);
    const clientId = String(normalized.client_id ?? "");
    if (clientId !== "" && lostResponseClientIds.has(clientId)) {
      lostResponses.set(clientId, normalized);
    } else {
      transactions.push(normalized);
    }
  }

  const categories: Rec[] = [];
  const budgets: Rec[] = [];
  const budgetCreates: MappedBudgetLike[] = [];
  const accountCreates: Rec[] = [];
  const flagPatches: Rec[] = [];
  const flagCreates: Rec[] = [];
  const accounts: Rec[] = seed.accounts?.length
    ? [...seed.accounts]
    : [defaultAccount()];

  const store: LegacyImportStore = {
    transactions,
    categories,
    budgetCreates,
    accountCreates,
    accounts,
    flagPatches,
    flagCreates,
  };

  let settings: Rec | null =
    seed.settings === undefined
      ? defaultSettings()
      : seed.settings === null
        ? null
        : seed.settings;
  let seq = 0;
  const nextId = (prefix: string): string => `${prefix}${(seq += 1)}`;

  // --- Legacy (wallecx_*) reads ---------------------------------------------
  await page.route("**/api/collections/wallecx_expenses/records**", (route) =>
    json(route, 200, listBody(legacyExpenses, route.request().url())),
  );
  await page.route(
    "**/api/collections/wallecx_expense_categories/records**",
    (route) =>
      json(route, 200, listBody(legacyCategories, route.request().url())),
  );
  await page.route(
    "**/api/collections/wallecx_expense_budgets/records**",
    (route) => json(route, 200, listBody(legacyBudgets, route.request().url())),
  );

  // --- Accounts (read + the card's on-demand "Legacy history" create) --------
  await page.route("**/api/collections/kaheeta_accounts/records**", (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;

    if (method === "GET")
      return json(route, 200, listBody(accounts, request.url()));

    if (method === "POST" && path.endsWith("/records")) {
      const body = safeJson(request.postData()) ?? {};
      const created = { ...defaultAccount(), ...body, id: nextId("acc") };
      accountCreates.push(body);
      accounts.push(created);
      return json(route, 200, created);
    }

    const id = path.match(/\/records\/([^/]+)$/)?.[1];
    const existing = accounts.find((item) => item.id === id);
    if (!existing)
      return json(route, 404, {
        message: "The requested resource wasn't found.",
      });
    if (method === "PATCH")
      Object.assign(existing, safeJson(request.postData()) ?? {});
    return json(route, 200, existing);
  });

  // --- Ledger ---------------------------------------------------------------
  await page.route(
    "**/api/collections/kaheeta_transactions/records**",
    async (route) => {
      const request = route.request();
      const method = request.method();
      const path = new URL(request.url()).pathname;

      if (method === "GET") {
        const url = new URL(request.url());
        const filter = url.searchParams.get("filter") ?? "";
        return json(
          route,
          200,
          listBody(filterTransactions(transactions, filter), request.url()),
        );
      }

      if (method === "POST" && path.endsWith("/records")) {
        const fields = postedFields(request);
        const errors = validateTransactionCreate(request, fields);
        if (Object.keys(errors).length > 0) {
          return validationError(route, errors);
        }

        const clientId = String(fields.get("client_id"));

        // The `(user, client_id)` unique index fired. In the lost-response race
        // the row was written by the earlier attempt, so surface it now instead
        // of writing a duplicate.
        const held = lostResponses.get(clientId);
        if (held) {
          lostResponses.delete(clientId);
          transactions.push(held);
          return validationError(route, {
            client_id: notUnique("The client id is already in use."),
          });
        }

        if (transactions.some((row) => row.client_id === clientId)) {
          return validationError(route, {
            client_id: notUnique("The client id is already in use."),
          });
        }

        const index = 100 + transactions.length;
        const draft = transactionRow(request, fields, nextId("tx"), index);
        transactions.push(draft);
        return json(route, 200, draft);
      }

      const id = path.match(/\/records\/([^/]+)$/)?.[1];
      const existing = transactions.find((row) => row.id === id);
      if (!existing)
        return json(route, 404, {
          message: "The requested resource wasn't found.",
        });

      if (method === "PATCH") {
        if (isMultipart(request)) {
          const filename = multipartFilename(request.postData() ?? "");
          if (filename) existing.receipt = filename;
        } else {
          Object.assign(existing, safeJson(request.postData()) ?? {});
        }
        existing.updated = stamp(200 + transactions.length);
        return json(route, 200, existing);
      }
      if (method === "DELETE") {
        const index = transactions.indexOf(existing);
        if (index >= 0) transactions.splice(index, 1);
        return json(route, 200, {});
      }
      return json(route, 200, existing);
    },
  );

  // --- Categories -----------------------------------------------------------
  await page.route(
    "**/api/collections/kaheeta_categories/records**",
    (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = safeJson(request.postData()) ?? {};
        const errors: FieldErrors = {};

        if (body.user === undefined) errors.user = required();
        else if (body.user !== AUTH_USER)
          errors.user = invalid("Invalid user.");

        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (name === "") errors.name = required();
        else if (name.length > 60) errors.name = maxValue(60, " characters");

        if (body.kind === undefined) errors.kind = required();
        else if (!CATEGORY_KINDS.has(String(body.kind))) {
          errors.kind = invalid("Must be one of: expense, income.");
        }

        if (Object.keys(errors).length > 0) {
          return validationError(route, errors);
        }

        const index = 100 + categories.length;
        const created = {
          id: nextId("cat"),
          collectionId: "kaheeta_categories",
          collectionName: "kaheeta_categories",
          archived: false,
          created: stamp(index),
          updated: stamp(index),
          ...body,
        };
        categories.push(created);
        return json(route, 200, created);
      }
      return json(route, 200, listBody(categories, request.url()));
    },
  );

  // --- Budgets --------------------------------------------------------------
  await page.route("**/api/collections/kaheeta_budgets/records**", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = safeJson(request.postData()) ?? {};
      const errors: FieldErrors = {};

      if (body.user === undefined) errors.user = required();
      else if (body.user !== AUTH_USER) errors.user = invalid("Invalid user.");

      const category =
        typeof body.category === "string" ? body.category.trim() : "";
      if (category === "") errors.category = required();
      else if (category.length > 200)
        errors.category = maxValue(200, " characters");

      if (body.period === undefined) errors.period = required();
      else if (!BUDGET_PERIODS.has(String(body.period))) {
        errors.period = invalid("Must be one of: monthly, yearly.");
      }

      if (body.amount === undefined) {
        errors.amount = required();
      } else {
        const amount = Number(body.amount);
        if (!Number.isFinite(amount)) errors.amount = invalid("Must be a number.");
        else if (!Number.isInteger(amount))
          errors.amount = invalid("Must be an integer.");
        else if (amount < 1) errors.amount = minValue(1);
      }

      const currency =
        typeof body.currency === "string" ? body.currency : "";
      if (currency.length !== 3) {
        errors.currency = invalid("Must be 3 characters.");
      } else if (!/^[A-Z]{3}$/.test(currency)) {
        errors.currency = invalid("Must be a 3-letter uppercase currency code.");
      }

      if (
        !errors.category &&
        !errors.period &&
        budgets.some(
          (row) =>
            row.category === category &&
            row.period === body.period,
        )
      ) {
        errors.category = notUnique("The category is already in use.");
      }

      if (Object.keys(errors).length > 0) {
        return validationError(route, errors);
      }

      budgetCreates.push(body as MappedBudgetLike);
      const index = 100 + budgets.length;
      const created = {
        id: nextId("budget"),
        collectionId: "kaheeta_budgets",
        collectionName: "kaheeta_budgets",
        created: stamp(index),
        updated: stamp(index),
        ...body,
      };
      budgets.push(created);
      return json(route, 200, created);
    }
    return json(route, 200, listBody(budgets, request.url()));
  });

  // --- User settings (the import flags) -------------------------------------
  await page.route(
    "**/api/collections/kaheeta_user_settings/records**",
    (route) => {
      const request = route.request();
      const method = request.method();
      const path = new URL(request.url()).pathname;
      const id = path.match(/\/records\/([^/]+)$/)?.[1];

      if (method === "GET") {
        if (!settings) {
          return json(route, 404, {
            status: 404,
            message: "The requested resource wasn't found.",
            data: {},
          });
        }
        if (id) return json(route, 200, settings);
        return json(route, 200, listBody([settings], request.url()));
      }

      if (method === "POST" && path.endsWith("/records")) {
        const body = safeJson(request.postData()) ?? {};
        flagCreates.push(body);
        settings = {
          id: nextId("set"),
          collectionId: "kaheeta_user_settings",
          collectionName: "kaheeta_user_settings",
          user: AUTH_USER,
          note_encryption_salt: "",
          legacy_expenses_imported_at: "",
          legacy_budgets_imported_at: "",
          created: stamp(300),
          updated: stamp(300),
          ...body,
        };
        return json(route, 200, settings);
      }

      if (method === "PATCH" && id) {
        const body = safeJson(request.postData()) ?? {};
        flagPatches.push(body);
        settings = {
          ...(settings ?? { id, user: AUTH_USER }),
          ...body,
          id,
          updated: stamp(300 + flagPatches.length),
        };
        return json(route, 200, settings);
      }

      return json(route, 200, settings ?? {});
    },
  );

  // --- Receipts -------------------------------------------------------------
  await page.route("**/api/files/token", (route) =>
    json(route, 200, { token: "e2e-token" }),
  );
  await page.route("**/api/files/wallecx_expenses/**", (route) =>
    route.fulfill({
      status: seed.receiptStatus ?? 200,
      contentType: seed.receiptContentType ?? "image/webp",
      // "RIFF" — enough for `response.blob()` to produce a webp-like Blob.
      body: Buffer.from([0x52, 0x49, 0x46, 0x46]),
    }),
  );

  return store;
}

/**
 * Click "Start import" and let the run finish. The card preselects an account
 * (preferring "Legacy history"), so no explicit account choice is required.
 */
export async function startLegacyImport(page: Page): Promise<void> {
  const start = page.locator('[data-testid="legacy-import-start"]');
  await expect(start).toBeVisible();
  await expect(start).toBeEnabled();
  await start.click();
}
