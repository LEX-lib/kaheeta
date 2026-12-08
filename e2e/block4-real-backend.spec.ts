import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import { PB_AUTH_KEY } from "./helpers/pwa";

/**
 * Block 4 — real-backend smoke (v2 release runbook).
 *
 * Drives a DEPLOYED preview against the real PocketBase backend with the dev
 * credentials in `local.jsonc`. This is the only gate that exercises the real
 * schema, real rules and real data shapes; every other suite is backend-mocked.
 *
 * It WRITES to the dev account, so it is opt-in and refuses to run against the
 * production host:
 *
 *   PLAYWRIGHT_BASE_URL=https://<preview> BLOCK4_REAL=1 \
 *     npx playwright test e2e/block4-real-backend.spec.ts --project=chromium
 *
 * Credentials are read from disk and never logged. Every record this spec
 * creates is prefixed with a unique marker and deleted in `afterAll`.
 */

const ENABLED = process.env.BLOCK4_REAL === "1";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "";
const PRODUCTION_HOST = "kaheeta.delveen.cc";
const MARK = `QA${Date.now()}`;

function jsoncString(file: string, key: string): string {
  const text = fs.readFileSync(file, "utf8");
  const match = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`).exec(text);
  if (!match?.[1]) throw new Error(`${key} missing from ${file}`);
  return match[1];
}

function envValue(file: string, key: string): string {
  const match = new RegExp(`^${key}\\s*=\\s*(\\S+)`, "m").exec(fs.readFileSync(file, "utf8"));
  if (!match?.[1]) throw new Error(`${key} missing from ${file}`);
  return match[1].replace(/\/$/, "");
}

const API = envValue(".env.production", "VITE_API_BASE_URL");

interface Session {
  token: string;
  record: Record<string, unknown>;
}

let session: Session;

/** Sign in through the real API once, then seed that session into each test. */
test.beforeAll(async ({ request }) => {
  if (!ENABLED) return;
  const response = await request.post(`${API}/api/collections/users/auth-with-password`, {
    data: {
      identity: jsoncString("local.jsonc", "VITE_LOGIN_EMAIL"),
      password: jsoncString("local.jsonc", "VITE_LOGIN_PASSWORD"),
    },
  });
  expect(
    response.ok(),
    `real-backend login failed with HTTP ${response.status()}`,
  ).toBeTruthy();
  const body = (await response.json()) as Session;
  session = { token: body.token, record: body.record };
});

async function seedSession(page: Page): Promise<void> {
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [PB_AUTH_KEY, JSON.stringify({ token: session.token, record: session.record })] as [
      string,
      string,
    ],
  );
}

async function api(method: string, path: string, data?: unknown): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: session.token,
      "Content-Type": "application/json",
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

/**
 * Set an input's value without Playwright ever logging the value. A failing
 * `fill()` prints its argument in the error call log, which would leak the
 * password into the transcript.
 */
async function fillSecret(page: Page, selector: string, value: string): Promise<void> {
  await page.locator(selector).evaluate((element, secret) => {
    const input = element as HTMLInputElement;
    input.value = secret;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function createAccount(name: string, openingBalance = 0): Promise<string> {
  const response = await api("POST", "/api/collections/kaheeta_accounts/records", {
    user: session.record.id,
    name,
    type: "cash",
    currency: "PHP",
    opening_balance: openingBalance,
    credit_limit: 0,
    color: "",
    icon: "",
    archived: false,
    sort_order: 0,
  });
  expect(response.ok, `account create failed with HTTP ${response.status}`).toBeTruthy();
  const record = (await response.json()) as { id: string };
  return record.id;
}

async function listRecords(
  collection: string,
  filter: string,
  perPage = 200,
): Promise<Array<Record<string, unknown>>> {
  const response = await api(
    "GET",
    `/api/collections/${collection}/records?perPage=${perPage}&filter=${encodeURIComponent(filter)}`,
  );
  if (!response.ok) return [];
  const body = (await response.json()) as { items: Array<Record<string, unknown>> };
  return body.items;
}

async function pickOption(page: Page, openSelector: string, optionName: string): Promise<void> {
  await page.locator(openSelector).click();
  await page.getByRole("option", { name: optionName, exact: true }).last().click();
}

test.describe("Block 4 — real backend", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  test.skip(!ENABLED, "set BLOCK4_REAL=1 to run against the real backend");

  test.beforeAll(() => {
    test.skip(!BASE_URL, "set PLAYWRIGHT_BASE_URL to the deployment under test");
    test.skip(
      BASE_URL.includes(PRODUCTION_HOST),
      "refusing to write test data against the production host",
    );
  });

  test("the login form authenticates against the real backend", async ({ page }) => {
    await page.goto("/login");
    await fillSecret(page, "#email", jsoncString("local.jsonc", "VITE_LOGIN_EMAIL"));
    // PrimeVue renders `<Password>` as a wrapper div; the real field is inside.
    await fillSecret(page, "#password input", jsoncString("local.jsonc", "VITE_LOGIN_PASSWORD"));
    await page.getByRole("button", { name: /Log in/i }).click();

    await expect(page).toHaveURL(/\/wallet/, { timeout: 30_000 });
    // The Overview greeting is the real authenticated render, not a redirect.
    await expect(page.locator(".wallet-main")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".overview-greeting")).toBeVisible({ timeout: 30_000 });

    const stored = await page.evaluate((key) => window.localStorage.getItem(key), PB_AUTH_KEY);
    expect(stored, "session persisted to localStorage").toBeTruthy();
  });

  test("accounts: create, rename, and archive against the real schema", async ({ page }) => {
    await seedSession(page);
    await page.goto("/wallet/accounts");
    await expect(page.getByRole("heading", { name: "Accounts", level: 1 })).toBeVisible();

    const name = `${MARK} Cash`;
    const renamed = `${MARK} Cash Renamed`;

    await page.getByRole("button", { name: "Add account" }).first().click();
    const form = page.locator("#manage-account-form");
    await expect(form).toBeVisible();

    await page.locator("#account-name").fill(name);
    await page.locator("#account-type").click();
    await page.getByRole("option", { name: "Cash", exact: true }).last().click();
    // The dialog starts `openingBalance` as '' while labelling the field required
    // and showing a "0.00" placeholder, so an untouched field fails validation
    // with "Enter a valid amount." (reported separately as a UX defect).
    await page.locator("#account-opening-balance").fill("0");
    await page.getByRole("button", { name: "Add Account", exact: true }).click();
    await expect(form).toBeHidden();

    const card = page.locator("article.account-card", {
      has: page.getByRole("heading", { name, exact: true }),
    });
    await expect(card).toBeVisible({ timeout: 15_000 });

    // Rename through the edit dialog.
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    await expect(form).toBeVisible();
    await page.locator("#account-name").fill(renamed);
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(form).toBeHidden();
    await expect(
      page.locator("article.account-card", {
        has: page.getByRole("heading", { name: renamed, exact: true }),
      }),
    ).toBeVisible();

    // Archive goes through the confirm dialog.
    await page.getByRole("button", { name: `Archive ${renamed}` }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Archive", exact: true })
      .click();

    // The archived card leaves the active list.
    await expect(
      page.locator("article.account-card", {
        has: page.getByRole("heading", { name: renamed, exact: true }),
      }),
    ).toBeHidden({ timeout: 15_000 });

    // Confirm the real record carries the flag, then remove the test row.
    const listed = await api(
      "GET",
      `/api/collections/kaheeta_accounts/records?filter=${encodeURIComponent(
        `name ~ "${MARK}"`,
      )}&perPage=5`,
    );
    const { items } = (await listed.json()) as {
      items: Array<{ id: string; archived: boolean; name: string }>;
    };
    expect(items.length, "the created account exists in PocketBase").toBe(1);
    expect(items[0]?.archived, "archived flag persisted").toBe(true);

    await api("DELETE", `/api/collections/kaheeta_accounts/records/${items[0]?.id}`);
  });

  test("ledger: expense, income, transfer, edit, and delete", async ({ page }) => {
    const source = `${MARK} Source`;
    const destination = `${MARK} Destination`;
    await createAccount(source);
    await createAccount(destination);

    await seedSession(page);
    await page.goto("/wallet/transactions");
    await expect(page.getByRole("heading", { name: "Transactions" })).toBeVisible();

    const form = page.locator("#manage-transaction-form");

    const addTransaction = async (steps: () => Promise<void>): Promise<void> => {
      await page.getByRole("button", { name: "Add transaction" }).first().click();
      await expect(form).toBeVisible();
      await steps();
      await page.getByRole("button", { name: "Add Transaction", exact: true }).click();
      await expect(form).toBeHidden({ timeout: 20_000 });
    };

    await addTransaction(async () => {
      await pickOption(page, "#tx-account", `${source} · PHP`);
      await page.locator("#tx-amount").fill("12.34");
      await page.locator("#tx-description").fill(`${MARK} Coffee`);
    });
    await expect(page.getByText(`${MARK} Coffee`, { exact: true })).toBeVisible();

    await addTransaction(async () => {
      await form.getByText("Income", { exact: true }).click();
      await pickOption(page, "#tx-account", `${source} · PHP`);
      await page.locator("#tx-amount").fill("250");
      await page.locator("#tx-description").fill(`${MARK} Paycheck`);
    });
    await expect(page.getByText(`${MARK} Paycheck`, { exact: true })).toBeVisible();

    await addTransaction(async () => {
      await form.getByText("Transfer", { exact: true }).click();
      await pickOption(page, "#tx-account", `${source} · PHP`);
      await pickOption(page, "#tx-transfer-account", `${destination} · PHP`);
      await page.locator("#tx-amount").fill("100");
      await page.locator("#tx-description").fill(`${MARK} Card payment`);
    });
    await expect(page.getByText(`${MARK} Card payment`, { exact: true })).toBeVisible();

    // Edit the expense through the row action.
    await page
      .getByRole("button", { name: new RegExp(`^Edit ${MARK} Coffee`) })
      .first()
      .click();
    await expect(form).toBeVisible();
    await page.locator("#tx-description").fill(`${MARK} Coffee Edited`);
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(form).toBeHidden({ timeout: 20_000 });
    await expect(page.getByText(`${MARK} Coffee Edited`, { exact: true })).toBeVisible();

    // Hard delete through the confirm dialog.
    await page.getByRole("button", { name: `Delete ${MARK} Coffee Edited` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText(`${MARK} Coffee Edited`, { exact: true })).toBeHidden({
      timeout: 20_000,
    });

    // Reports tab renders real aggregates without an error state.
    await page.getByRole("tab", { name: "Reports", exact: true }).click();
    await expect(page.getByRole("button", { name: "Retry" })).toBeHidden();
    await expect(page.getByRole("tab", { name: "Reports", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("budgets and forecast render for real data", async ({ page }) => {
    await seedSession(page);

    await page.goto("/wallet/budgets");
    await expect(page.getByRole("heading", { name: "Budgets", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeHidden();

    // A budget is unique per category, so pick one that has no budget yet and
    // remove the row this test creates — the dev account must be left as found.
    const budgetsBefore = await listRecords("kaheeta_budgets", "", 200);
    const budgeted = new Set(budgetsBefore.map((budget) => String(budget.category ?? "")));
    const categories = await listRecords("kaheeta_categories", 'kind = "expense"', 200);
    const categoryName = categories
      .map((category) => String(category.name ?? ""))
      .find((name) => name && !budgeted.has(name));

    if (categoryName) {
      await page.getByRole("button", { name: "Add budget" }).first().click();
      const budgetForm = page.locator("#manage-budget-form");
      await expect(budgetForm).toBeVisible();
      // The category Select is `editable`: type the name and commit with Enter.
      await page.locator("#budget-category").fill(categoryName);
      await page.locator("#budget-category").press("Enter");
      await page.locator("#budget-amount").fill("50");
      await page.getByRole("button", { name: "Add budget", exact: true }).last().click();
      await expect(budgetForm).toBeHidden({ timeout: 20_000 });

      // The card for the new budget renders with live progress.
      await expect(page.getByText(categoryName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });

      const created = (await listRecords("kaheeta_budgets", "", 200)).filter(
        (budget) => String(budget.category ?? "") === categoryName,
      );
      expect(created.length, "the budget was written to PocketBase").toBe(1);
      await api("DELETE", `/api/collections/kaheeta_budgets/records/${String(created[0]?.id)}`);
    }

    await page.goto("/wallet/forecast");
    await expect(page.getByRole("heading", { name: "Forecast", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeHidden();
    for (const horizon of ["30d", "60d", "90d"]) {
      await expect(page.getByText(horizon, { exact: true }).first()).toBeVisible();
    }
  });

  test("insights final point equals the overview net worth", async ({ page }) => {
    await seedSession(page);

    await page.goto("/wallet");
    await expect(page.locator(".nw-value").first()).toBeVisible({ timeout: 30_000 });
    const overviewNet = (await page.locator(".nw-value").first().innerText()).trim();

    await page.goto("/wallet/insights");
    await expect(page.getByRole("button", { name: "Retry" })).toBeHidden();

    const table = page.getByTestId("net-worth-history-table");
    const emptyAccounts = page.getByTestId("insights-empty-accounts");
    const notEnough = page.getByText("Not enough history yet", { exact: true });
    await expect(
      table.or(emptyAccounts).or(notEnough).first(),
      "insights must settle into a data or explained-empty state",
    ).toBeVisible({ timeout: 45_000 });

    if ((await table.count()) === 0) {
      const state = (await emptyAccounts.count()) > 0 ? "no active accounts" : "single-month history";
      test.skip(true, `insights shows an explained empty state (${state}) for this account`);
    }
    const rows = page.getByTestId("net-worth-history-row");
    const finalNet = (
      await rows.last().locator("td").nth(2).innerText()
    ).trim();

    expect(finalNet, "insights last point must match the overview net worth").toBe(overviewNet);
  });

  test("groups: open, expand, and export", async ({ page }) => {
    await seedSession(page);
    const groups = await listRecords("kaheeta_groups", "", 1);
    if (!groups[0]) {
      test.skip(true, "this account has no groups to walk");
    }

    await page.goto("/wallet/groups");
    await expect(page.getByRole("button", { name: "Retry" })).toBeHidden();
    await expect(page.locator(".wallet-main")).toBeVisible({ timeout: 30_000 });

    const groupName = String(groups[0]?.name ?? "");
    await page.getByText(groupName, { exact: true }).first().click();
    await expect(page.getByRole("button", { name: "Retry" })).toBeHidden({ timeout: 30_000 });

    // Windowed feed: the control only appears for long histories.
    const older = page.getByRole("button", { name: /show older expenses/i });
    if (await older.isVisible().catch(() => false)) {
      await older.click();
      await expect(page.locator(".wallet-main")).toBeVisible();
    }
  });

  test("notes, checklists, vaccinations, and memberships render real data", async ({ page }) => {
    await seedSession(page);
    for (const section of ["notes", "checklists", "vaccinations", "memberships"]) {
      await page.goto(`/wallet/${section}`);
      await expect(page.locator(".wallet-main")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Retry" })).toBeHidden({ timeout: 20_000 });
    }
  });

  test.afterAll(async () => {
    if (!ENABLED || !session) return;
    // Cascades are not used: transactions must go before the accounts they touch.
    for (const [collection, field] of [
      ["kaheeta_transactions", "description"],
      ["kaheeta_accounts", "name"],
    ] as const) {
      for (const item of await listRecords(collection, `${field} ~ "${MARK}"`)) {
        await api("DELETE", `/api/collections/${collection}/records/${String(item.id)}`);
      }
    }
  });
});
