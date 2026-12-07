import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Overview dashboard against deterministic records.
 *
 * Dates are generated relative to "today" so the current/previous-month math
 * holds whenever the suite runs. The currency formatter is en-PH, so assertions
 * match on the amount digits rather than a fragile ₱ glyph/space combination.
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

function expense(
  id: string,
  date: string,
  category: string,
  amount: number,
  description: string,
): Rec {
  return {
    id,
    collectionId: "wallecx_expenses",
    collectionName: "wallecx_expenses",
    user: "e2e_user",
    amount,
    expense_date: date,
    category,
    description,
    notes: "",
    created: `${date} 00:00:00.000Z`,
    updated: `${date} 00:00:00.000Z`,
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
    expenses?: Rec[];
    budgets?: Rec[];
    expensesStatus?: number;
  } = {},
): Promise<void> {
  const expenses = options.expenses ?? [];
  const budgets = options.budgets ?? [];

  await page.route(/\/api\/collections\/wallecx_expenses\/records/, (route) => {
    if (options.expensesStatus && options.expensesStatus !== 200) {
      return route.fulfill({
        status: options.expensesStatus,
        contentType: "application/json",
        body: JSON.stringify({ status: options.expensesStatus, message: "boom" }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: listResponse(expenses),
    });
  });

  await page.route(
    /\/api\/collections\/wallecx_expense_budgets\/records/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: listResponse(budgets),
      }),
  );
}

const CURRENT_DAY = 10;
const PREVIOUS_DAY = 20;

const SEED_EXPENSES = [
  expense(
    "x1",
    monthDate(0, 5),
    "Food",
    100,
    "Groceries",
  ),
  expense(
    "x2",
    monthDate(0, CURRENT_DAY),
    "Transport",
    50,
    "Bus pass",
  ),
  expense(
    "x3",
    monthDate(-1, PREVIOUS_DAY),
    "Food",
    80,
    "Dinner",
  ),
];

const SEED_BUDGETS = [
  {
    id: "b1",
    collectionId: "wallecx_expense_budgets",
    collectionName: "wallecx_expense_budgets",
    user: "e2e_user",
    category: "Food",
    budget_type: "monthly",
    amount: 200,
    created: "2026-01-01 00:00:00.000Z",
    updated: "2026-01-01 00:00:00.000Z",
  },
];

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
    await stubOverview(page, { expenses: SEED_EXPENSES, budgets: SEED_BUDGETS });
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

  test("empty state prompts the first expense", async ({ page }) => {
    await stubOverview(page, { expenses: [], budgets: [] });
    await page.goto("/wallet");

    await expect(page.getByText("No expenses yet")).toBeVisible();
    await expect(page.getByText("No budget set")).toBeVisible();
    await expect(page.getByText("Set up a budget in Reports")).toBeVisible();
  });

  test("over-budget state is flagged on the budget card", async ({ page }) => {
    await stubOverview(page, {
      expenses: SEED_EXPENSES,
      budgets: [
        {
          id: "b-small",
          collectionId: "wallecx_expense_budgets",
          collectionName: "wallecx_expense_budgets",
          user: "e2e_user",
          category: "Food",
          budget_type: "monthly",
          amount: 50,
          created: "2026-01-01 00:00:00.000Z",
          updated: "2026-01-01 00:00:00.000Z",
        },
      ],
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
    await stubOverview(page, { expensesStatus: 500 });
    await page.goto("/wallet");

    await expect(page.getByRole("alert")).toContainText(
      "Couldn't load your overview.",
    );
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("quick action opens the expense dialog", async ({ page }) => {
    await stubOverview(page, { expenses: [], budgets: [] });
    await page.goto("/wallet");

    await page
      .locator(".quick-action")
      .filter({ hasText: "Add expense" })
      .click();

    await expect(page).toHaveURL(/\/wallet\/expenses$/);
    await expect(page.locator(".p-dialog")).toBeVisible();
  });

  test("dark mode keeps overview cards on the navy surface", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem("kaheeta:theme", "dark"),
    );
    await stubOverview(page, { expenses: SEED_EXPENSES, budgets: SEED_BUDGETS });
    await page.goto("/wallet");

    const bg = await page
      .locator(".stat-card")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgb(10, 44, 82)");
  });
});
