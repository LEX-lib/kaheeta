import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Overview dashboard against deterministic ledger rows.
 *
 * Dates are generated relative to "today" so the current/previous-month math
 * holds whenever the suite runs. Amounts are integer minor units (centavos).
 * The currency formatter is en-PH, so assertions match on the amount digits
 * rather than a fragile ₱ glyph/space combination.
 */

type Rec = Record<string, unknown>;

function isoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthDate(offset: number, day: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, day);
  return isoDate(d.getFullYear(), d.getMonth(), d.getDate());
}

function transaction(
  id: string,
  date: string,
  category: string,
  amountMinor: number,
  description: string,
  type: "expense" | "income" | "transfer" = "expense",
): Rec {
  return {
    id,
    collectionId: "kaheeta_transactions",
    collectionName: "kaheeta_transactions",
    user: "e2e_user",
    account: "acc-cash",
    transfer_account: "",
    type,
    amount: amountMinor,
    currency: "PHP",
    category,
    description,
    notes: "",
    transaction_date: date,
    source: "manual",
    client_id: `client-${id}`,
    legacy_id: "",
    deleted_at: "",
    created: `${date} 00:00:00.000Z`,
    updated: `${date} 00:00:00.000Z`,
  };
}

function budget(
  id: string,
  category: string,
  amountMinor: number,
  period: "monthly" | "yearly" = "monthly",
): Rec {
  return {
    id,
    collectionId: "kaheeta_budgets",
    collectionName: "kaheeta_budgets",
    user: "e2e_user",
    category,
    period,
    amount: amountMinor,
    currency: "PHP",
    legacy_id: "",
    created: "2026-01-01 00:00:00.000Z",
    updated: "2026-01-01 00:00:00.000Z",
  };
}

function listResponse(items: Rec[]): string {
  return JSON.stringify({
    page: 1,
    perPage: 500,
    totalItems: items.length,
    totalPages: 1,
    items,
  });
}

async function stubOverview(
  page: Page,
  options: {
    transactions?: Rec[];
    budgets?: Rec[];
    accounts?: Rec[];
    transactionsStatus?: number;
  } = {},
): Promise<void> {
  const transactions = options.transactions ?? [];
  const budgets = options.budgets ?? [];
  const accounts = options.accounts ?? [];

  await page.route(
    /\/api\/collections\/kaheeta_transactions\/records/,
    (route) => {
      if (options.transactionsStatus && options.transactionsStatus !== 200) {
        return route.fulfill({
          status: options.transactionsStatus,
          contentType: "application/json",
          body: JSON.stringify({
            status: options.transactionsStatus,
            message: "boom",
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: listResponse(transactions),
      });
    },
  );

  await page.route(/\/api\/collections\/kaheeta_budgets\/records/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: listResponse(budgets),
    }),
  );

  await page.route(/\/api\/collections\/kaheeta_accounts\/records/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: listResponse(accounts),
    }),
  );
}

const CURRENT_DAY = 10;
const PREVIOUS_DAY = 20;

const SEED_TRANSACTIONS = [
  transaction("x1", monthDate(0, 5), "Food", 10_000, "Groceries"),
  transaction("x2", monthDate(0, CURRENT_DAY), "Transport", 5_000, "Bus pass"),
  transaction("x3", monthDate(-1, PREVIOUS_DAY), "Food", 8_000, "Dinner"),
];

const SEED_BUDGETS = [budget("b1", "Food", 20_000)];

async function boot(page: Page): Promise<void> {
  await seedAuth(page);
  await stubPocketBase(page);
}

test.describe("Wallet overview", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ page }) => boot(page));

  test("shows month spend, delta, budget remaining, and recent activity", async ({
    page,
  }) => {
    await stubOverview(page, {
      transactions: SEED_TRANSACTIONS,
      budgets: SEED_BUDGETS,
    });
    await page.goto("/wallet");

    const spendCard = page
      .locator(".stat-card")
      .filter({ hasText: "Spend this month" });
    await expect(spendCard).toContainText(/150[.,]00/);
    await expect(spendCard).toContainText("+87.5% vs last month");

    const budgetCard = page.locator(".stat-card").filter({ hasText: "Budget left" });
    await expect(budgetCard).toContainText(/100[.,]00/);
    await expect(budgetCard).toContainText(/of .*200[.,]00 budget/);

    // Recent activity is newest-first.
    await expect(page.locator(".recent-description")).toHaveText([
      "Bus pass",
      "Groceries",
      "Dinner",
    ]);

    await expect(page.locator(".trend-body canvas")).toBeVisible();
  });

  test("empty state prompts the first transaction", async ({ page }) => {
    await stubOverview(page, { transactions: [], budgets: [] });
    await page.goto("/wallet");

    await expect(page.getByText("No transactions yet")).toBeVisible();
    await expect(page.getByText("No budget set")).toBeVisible();
    await expect(page.getByRole("button", { name: "Set up a budget", exact: true })).toBeVisible();
  });

  test("over-budget state is flagged on the budget card", async ({ page }) => {
    await stubOverview(page, {
      transactions: SEED_TRANSACTIONS,
      budgets: [budget("b-small", "Food", 5_000)],
    });
    await page.goto("/wallet");

    const budgetCard = page
      .locator(".stat-card")
      .filter({ hasText: "Budget left" });
    await expect(budgetCard).toContainText(/Over by/);
    await expect(budgetCard.locator(".budget-progress-fill")).toHaveClass(
      /is-over/,
    );
  });

  test("a failed fetch shows an error with Retry", async ({ page }) => {
    await stubOverview(page, { transactionsStatus: 500 });
    await page.goto("/wallet");

    await expect(page.getByRole("alert")).toContainText(
      "Couldn't load your overview.",
    );
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("quick action opens the transaction dialog", async ({ page }) => {
    await stubOverview(page, { transactions: [], budgets: [] });
    await page.goto("/wallet");

    await page
      .locator(".quick-action")
      .filter({ hasText: "Add expense" })
      .click();

    await expect(page).toHaveURL(/\/wallet\/transactions$/);
    await expect(page.locator(".p-dialog")).toBeVisible();
  });

  test("dark mode keeps overview cards on the navy surface", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem("kaheeta:theme", "dark"),
    );
    await stubOverview(page, {
      transactions: SEED_TRANSACTIONS,
      budgets: SEED_BUDGETS,
    });
    await page.goto("/wallet");

    const bg = await page
      .locator(".stat-card")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgb(10, 44, 82)");
  });
});
