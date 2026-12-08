import { test, expect, type Page } from "@playwright/test";
import { mockLegacyImport, startLegacyImport } from "./helpers/legacyImport";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Phase 3B — legacy `wallecx_expenses` → `kaheeta_transactions` import.
 *
 * The card only appears when the user has legacy expenses and neither import
 * flag is set. Every write is mocked in memory (helpers/legacyImport.ts), so
 * the assertions can inspect exactly what the card posted. The mock validates
 * each create against the real PocketBase schema, so an invalid body surfaces
 * as the 400 production would return instead of being silently accepted.
 */

type Rec = Record<string, unknown>;

const NOW = "2026-12-07 00:00:00.000Z";
const CARD = '[data-testid="legacy-import-card"]';
const SUMMARY = '[data-testid="legacy-import-summary"]';
const ERROR = '[data-testid="legacy-import-error"]';

function legacyExpense(
  id: string,
  amount: number,
  description: string,
  extra: Partial<Rec> = {},
): Rec {
  return {
    id,
    user: "e2e_user",
    amount,
    // PocketBase `date` fields round-trip with a time suffix; the import must
    // normalize this to a bare day before it reaches `kaheeta_transactions`.
    expense_date: "2026-11-15 00:00:00.000Z",
    category: "Food",
    description,
    notes: "",
    receipt: "",
    payment_mode: "cash",
    ...extra,
  };
}

function legacyCategory(id: string, name: string): Rec {
  return { id, user: "e2e_user", name };
}

function settings(overrides: Partial<Rec> = {}): Rec {
  return {
    id: "set1",
    user: "e2e_user",
    note_encryption_salt: "abc",
    legacy_expenses_imported_at: "",
    legacy_budgets_imported_at: "",
    created: NOW,
    updated: NOW,
    ...overrides,
  };
}

const TWO_CATEGORIES: Rec[] = [
  legacyCategory("lc1", "Food"),
  legacyCategory("lc2", "Transportation"),
];

async function openTransactions(page: Page): Promise<void> {
  await page.goto("/wallet/transactions");
  await expect(
    page.getByRole("heading", { name: "Transactions", exact: true }),
  ).toBeVisible();
}

test.describe("Phase 3B — legacy import", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await stubPocketBase(page);
  });

  test("imports once and sets the flags", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [
        legacyExpense("le1", 1234.5, "Groceries", {
          receipt: "receipt-groceries.webp",
        }),
        legacyExpense("le2", 25, "Jeepney fare", {
          category: "Transportation",
        }),
      ],
      categories: TWO_CATEGORIES,
      budgets: [],
      settings: settings(),
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    await expect(page.locator(SUMMARY)).toBeVisible();

    expect(store.transactions).toHaveLength(2);
    const imported = new Map(
      store.transactions.map((tx) => [String(tx.client_id), tx]),
    );
    expect(imported.get("legacy-le1")).toMatchObject({
      source: "import",
      amount: 123450,
      description: "Groceries",
      category: "Food",
      transaction_date: "2026-11-15",
      receipt: expect.stringMatching(/\.webp$/),
    });
    expect(imported.get("legacy-le2")).toMatchObject({
      source: "import",
      amount: 2500,
      description: "Jeepney fare",
      category: "Transportation",
      transaction_date: "2026-11-15",
    });

    const names = store.categories.map((category) => category.name);
    expect(names).toEqual(expect.arrayContaining(["Food", "Transportation"]));

    expect(store.flagPatches).toHaveLength(1);
    const patch = store.flagPatches[0] ?? {};
    expect(patch.legacy_expenses_imported_at).toBeTruthy();
    expect(patch.legacy_budgets_imported_at).toBeTruthy();
    expect(patch).not.toHaveProperty("note_encryption_salt");
    expect(store.flagCreates).toHaveLength(0);

    // The mock PATCH updates the stored settings row, so a reload sees the
    // completed flags and the card no longer renders.
    await page.reload();
    await expect(page.locator(CARD)).not.toBeVisible();
  });

  test("self-heals when the flag is set but nothing was imported", async ({ page }) => {
    // A run can stamp the flags while writing nothing (the date-format bug did).
    // The card must come back instead of staying hidden forever.
    const store = await mockLegacyImport(page, {
      expenses: [legacyExpense("le1", 1234.5, "Groceries")],
      categories: TWO_CATEGORIES,
      settings: settings({
        legacy_expenses_imported_at: NOW,
        legacy_budgets_imported_at: NOW,
      }),
      transactions: [],
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    await expect(page.locator(SUMMARY)).toBeVisible();

    expect(store.transactions).toHaveLength(1);
    expect(store.transactions[0]?.transaction_date).toBe("2026-11-15");
  });

  test("re-running is a no-op", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [
        legacyExpense("le1", 1234.5, "Groceries"),
        legacyExpense("le2", 25, "Jeepney fare", {
          category: "Transportation",
        }),
      ],
      categories: TWO_CATEGORIES,
      settings: settings(),
      transactions: [
        {
          id: "tx-seed",
          client_id: "legacy-le1",
          legacy_id: "le1",
          amount: 123450,
          description: "Groceries",
          source: "import",
        },
      ],
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);

    const summary = page.locator(SUMMARY);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(
      /imported[^0-9]{0,24}1|1[^0-9]{0,24}imported/i,
    );
    await expect(summary).toContainText(
      /skipped[^0-9]{0,24}1|1[^0-9]{0,24}skipped/i,
    );

    // le1 already existed; only le2 was created.
    expect(store.transactions).toHaveLength(2);
    const created = store.transactions.filter(
      (tx) => tx.client_id !== "legacy-le1",
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      client_id: "legacy-le2",
      amount: 2500,
      source: "import",
    });
    expect(store.flagPatches).toHaveLength(1);
  });

  test("receipt failure aborts and leaves flags unset", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [
        legacyExpense("le1", 1234.5, "Groceries", {
          receipt: "receipt-groceries.webp",
        }),
      ],
      categories: [legacyCategory("lc1", "Food")],
      settings: settings(),
      receiptStatus: 500,
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    await expect(page.locator(ERROR)).toBeVisible();

    expect(store.flagPatches).toHaveLength(0);
    expect(store.flagCreates).toHaveLength(0);
    expect(store.transactions).toHaveLength(0);
  });

  test("Not now dismisses for the session only", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [legacyExpense("le1", 1234.5, "Groceries")],
      categories: [legacyCategory("lc1", "Food")],
      settings: settings(),
    });

    await openTransactions(page);
    const card = page.locator(CARD);
    await expect(card).toBeVisible();

    await page.locator('[data-testid="legacy-import-dismiss"]').click();
    await expect(card).not.toBeVisible();

    // Dismissal is in-memory only: nothing is flagged or created.
    expect(store.flagPatches).toHaveLength(0);
    expect(store.flagCreates).toHaveLength(0);
  });

  test("Existing accounts are not touched", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [legacyExpense("le1", 1234.5, "Groceries")],
      categories: [legacyCategory("lc1", "Food")],
      settings: settings(),
    });

    // Registered after the mock, so it intercepts first. READs fall back to the
    // mock; any write is recorded (and would fail the assertion below).
    const accountWrites: string[] = [];
    await page.route(
      "**/api/collections/kaheeta_accounts/records**",
      (route) => {
        if (route.request().method() === "GET") return route.fallback();
        accountWrites.push(
          `${route.request().method()} ${new URL(route.request().url()).pathname}`,
        );
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "{}",
        });
      },
    );

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    await expect(page.locator(SUMMARY)).toBeVisible();

    expect(store.transactions).toHaveLength(1);
    expect(store.accountCreates).toHaveLength(0);
    expect(accountWrites).toEqual([]);
  });

  test("imports legacy budgets", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [legacyExpense("le1", 10, "Coffee")],
      categories: [legacyCategory("lc1", "Food")],
      budgets: [
        {
          id: "lb1",
          user: "e2e_user",
          category: "Food",
          budget_type: "monthly",
          amount: 5000,
        },
      ],
      settings: settings(),
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    const summary = page.locator(SUMMARY);
    await expect(summary).toBeVisible();

    expect(store.budgetCreates).toHaveLength(1);
    expect(store.budgetCreates[0]).toMatchObject({
      category: "Food",
      period: "monthly",
      amount: 500000,
      currency: "PHP",
      legacy_id: "lb1",
      user: "e2e_user",
    });

    await expect(
      summary
        .locator(".li-summary-cell", { hasText: "Budgets created" })
        .locator("dd"),
    ).toHaveText("1");
  });

  test("creates the settings record when none exists", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [legacyExpense("le1", 1234.5, "Groceries")],
      categories: [legacyCategory("lc1", "Food")],
      settings: null,
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    await expect(page.locator(SUMMARY)).toBeVisible();

    expect(store.flagPatches).toHaveLength(0);
    expect(store.flagCreates).toHaveLength(1);

    const created = store.flagCreates[0] ?? {};
    expect(created.user).toBe("e2e_user");
    expect(created.legacy_expenses_imported_at).toBeTruthy();
    expect(created.legacy_budgets_imported_at).toBeTruthy();
    expect(created).not.toHaveProperty("note_encryption_salt");
  });

  test("creates the Legacy history account on demand", async ({ page }) => {
    const store = await mockLegacyImport(page, {
      expenses: [
        legacyExpense("le1", 1000, "Rent"),
        legacyExpense("le2", 259.5, "Fare"),
      ],
      categories: [legacyCategory("lc1", "Food")],
      settings: settings(),
      accounts: [
        {
          id: "acc-cash",
          user: "e2e_user",
          name: "Everyday cash",
          type: "cash",
          currency: "PHP",
          opening_balance: 0,
          credit_limit: 0,
          color: "",
          icon: "",
          archived: false,
          sort_order: 0,
        },
      ],
    });

    await openTransactions(page);
    const card = page.locator(CARD);
    await expect(card).toBeVisible();

    const createAccount = page.locator(
      '[data-testid="legacy-import-create-account"]',
    );
    await expect(createAccount).toBeVisible();
    await createAccount.click();

    // The parent reloads its account lookups, so the fresh account becomes the
    // selected option (opening balance = the ₱1,259.50 still pending).
    await expect(card.locator(".p-select-label").first()).toHaveText(
      "Legacy history",
    );

    expect(store.accountCreates).toHaveLength(1);
    expect(store.accountCreates[0]).toMatchObject({
      name: "Legacy history",
      type: "cash",
      currency: "PHP",
      opening_balance: 125950,
      archived: false,
      user: "e2e_user",
    });

    const createdAccount = store.accounts.find(
      (account) => account.name === "Legacy history",
    );
    expect(createdAccount).toBeTruthy();

    await startLegacyImport(page);
    await expect(page.locator(SUMMARY)).toBeVisible();

    expect(store.transactions).toHaveLength(2);
    for (const transaction of store.transactions) {
      expect(transaction.account).toBe(createdAccount?.id);
    }
  });

  test("rejects an unsupported receipt type instead of aborting blind", async ({
    page,
  }) => {
    const store = await mockLegacyImport(page, {
      expenses: [
        legacyExpense("le1", 1234.5, "Groceries", { receipt: "scan.heic" }),
      ],
      categories: [legacyCategory("lc1", "Food")],
      settings: settings(),
      receiptContentType: "application/octet-stream",
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);

    const error = page.locator(ERROR);
    await expect(error).toBeVisible();
    await expect(error).toContainText(/not a supported image or PDF/i);

    expect(store.transactions).toHaveLength(0);
    expect(store.flagPatches).toHaveLength(0);
    expect(store.flagCreates).toHaveLength(0);
  });

  test("a duplicate client_id from a lost response is treated as imported", async ({
    page,
  }) => {
    const store = await mockLegacyImport(page, {
      expenses: [
        legacyExpense("le1", 1234.5, "Groceries"),
        legacyExpense("le2", 25, "Jeepney fare", {
          category: "Transportation",
        }),
      ],
      categories: TWO_CATEGORIES,
      settings: settings(),
      // Written by an earlier attempt whose response never reached the client.
      transactions: [
        {
          id: "tx-lost",
          client_id: "legacy-le1",
          legacy_id: "le1",
          amount: 123450,
          description: "Groceries",
          source: "import",
        },
      ],
      lostResponseClientIds: ["legacy-le1"],
    });

    await openTransactions(page);
    await expect(page.locator(CARD)).toBeVisible();

    await startLegacyImport(page);
    await expect(page.locator(SUMMARY)).toBeVisible();
    await expect(page.locator(ERROR)).not.toBeVisible();

    // le1's duplicate 400 was swallowed as "already imported"; le2 was created.
    expect(store.transactions).toHaveLength(2);
    expect(
      store.transactions.filter((tx) => tx.client_id === "legacy-le1"),
    ).toHaveLength(1);
    expect(
      store.transactions.find((tx) => tx.client_id === "legacy-le2"),
    ).toMatchObject({ amount: 2500, source: "import" });
  });
});
