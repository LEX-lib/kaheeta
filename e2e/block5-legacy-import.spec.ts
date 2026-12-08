import { test, expect } from "@playwright/test";
import fs from "node:fs";

/**
 * Block 5 — legacy import, end to end (v2 release runbook).
 *
 * The dev account has already imported its legacy rows, so `LegacyImportCard`
 * will never appear for it again. This spec provisions a DISPOSABLE user with
 * `wallecx_expenses` rows, drives the real import through the UI as that user,
 * verifies the migration output against PocketBase, then deletes everything.
 *
 * Opt-in and destructive to its own fixture only:
 *
 *   PLAYWRIGHT_BASE_URL=https://<preview> BLOCK5_REAL=1 \
 *     npx playwright test e2e/block5-legacy-import.spec.ts --project=chromium
 *
 * Requires `PB_SUPERUSER_EMAIL` + `PB_SUPERUSER_PASSWORD` in `local.jsonc`.
 */

const ENABLED = process.env.BLOCK5_REAL === "1";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "";
const PRODUCTION_HOST = "kaheeta.delveen.cc";

function jsoncString(key: string): string {
  const text = fs.readFileSync("local.jsonc", "utf8");
  const match = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`).exec(text);
  if (!match?.[1]) throw new Error(`${key} missing from local.jsonc`);
  return match[1];
}

function envValue(file: string, key: string): string {
  const text = fs.readFileSync(file, "utf8");
  const match = new RegExp(`^${key}\\s*=\\s*(\\S+)`, "m").exec(text);
  if (!match?.[1]) throw new Error(`${key} missing from ${file}`);
  return match[1].replace(/\/$/, "");
}

const API = envValue(".env.production", "VITE_API_BASE_URL");
const STAMP = Date.now();
const EMAIL = `qa-legacy-${STAMP}@example.com`;
const PASSWORD = `Qa${STAMP}x9!`;
const MARK = `QA${STAMP}`;

/** 1×1 PNG — enough to prove the receipt blob round-trips. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface LegacyRow {
  localId: string;
  amount: number;
  category: string;
  description: string;
  date: string;
  receipt?: boolean;
}

const LEGACY_ROWS: LegacyRow[] = [
  {
    localId: "",
    amount: 7959.5,
    category: "Groceries",
    description: `${MARK} Weekly shop`,
    date: "2026-11-02",
  },
  {
    localId: "",
    amount: 12.34,
    category: "Transport",
    description: `${MARK} Fare`,
    date: "2026-11-15",
  },
  {
    localId: "",
    amount: 100,
    category: "Groceries",
    description: `${MARK} Receipt row`,
    date: "2026-11-20",
    receipt: true,
  },
];

let superToken = "";
let userId = "";

async function asSuper(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: superToken,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function listAll(
  collection: string,
  filter: string,
): Promise<Array<Record<string, unknown>>> {
  const response = await asSuper(
    "GET",
    `/api/collections/${collection}/records?perPage=200&filter=${encodeURIComponent(filter)}`,
  );
  if (!response.ok) return [];
  const body = (await response.json()) as { items: Array<Record<string, unknown>> };
  return body.items;
}

test.describe("Block 5 — legacy import card", () => {
  test.describe.configure({ mode: "serial", timeout: 240_000 });

  test.skip(!ENABLED, "set BLOCK5_REAL=1 to run the legacy-import card flow");
  test.skip(!BASE_URL, "set PLAYWRIGHT_BASE_URL to the deployment under test");
  test.skip(
    BASE_URL.includes(PRODUCTION_HOST),
    "refusing to provision test users against the production host",
  );

  test.beforeAll(async ({ request }) => {
    const auth = await request.post(`${API}/api/collections/_superusers/auth-with-password`, {
      data: {
        identity: jsoncString("PB_SUPERUSER_EMAIL"),
        password: jsoncString("PB_SUPERUSER_PASSWORD"),
      },
    });
    expect(auth.ok(), `superuser auth failed with HTTP ${auth.status()}`).toBeTruthy();
    superToken = ((await auth.json()) as { token: string }).token;

    const user = await asSuper("POST", "/api/collections/users/records", {
      email: EMAIL,
      password: PASSWORD,
      passwordConfirm: PASSWORD,
      verified: true,
      name: `${MARK} Legacy Tester`,
    });
    expect(user.ok, `user create failed with HTTP ${user.status}`).toBeTruthy();
    userId = ((await user.json()) as { id: string }).id;

    // The card only offers "Create Legacy history account" once the user has an
    // account to import into, so provision one plain PHP account.
    const account = await asSuper("POST", "/api/collections/kaheeta_accounts/records", {
      user: userId,
      name: `${MARK} Wallet`,
      type: "cash",
      currency: "PHP",
      opening_balance: 0,
      credit_limit: 0,
      color: "",
      icon: "",
      archived: false,
      sort_order: 0,
    });
    expect(account.ok, `account create failed with HTTP ${account.status}`).toBeTruthy();

    for (const row of LEGACY_ROWS) {
      const form = new FormData();
      form.set("user", userId);
      form.set("amount", String(row.amount));
      form.set("expense_date", row.date);
      form.set("category", row.category);
      form.set("description", row.description);
      form.set("payment_mode", "cash");
      if (row.receipt) {
        form.set("receipt", new Blob([PNG], { type: "image/png" }), `${MARK}-receipt.png`);
      }
      const created = await fetch(`${API}/api/collections/wallecx_expenses/records`, {
        method: "POST",
        headers: { Authorization: superToken },
        body: form,
      });
      expect(created.ok, `legacy row create failed with HTTP ${created.status}`).toBeTruthy();
      row.localId = ((await created.json()) as { id: string }).id;
    }

    const budget = await asSuper("POST", "/api/collections/wallecx_expense_budgets/records", {
      user: userId,
      category: "Groceries",
      budget_type: "monthly",
      amount: 5000,
    });
    expect(budget.ok, `legacy budget create failed with HTTP ${budget.status}`).toBeTruthy();
  });

  test("the card imports the fixture and then disappears", async ({ page }) => {
    // The card only exists for a user with legacy rows and empty flags.
    await page.goto("/login");
    await page.locator("#email").evaluate((el, v) => {
      (el as HTMLInputElement).value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, EMAIL);
    await page.locator("#password input").evaluate((el, v) => {
      (el as HTMLInputElement).value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, PASSWORD);
    await page.getByRole("button", { name: /Log in/i }).click();
    await expect(page).toHaveURL(/\/wallet/, { timeout: 30_000 });

    await page.goto("/wallet/transactions");
    const card = page.getByRole("region", { name: "Import old expenses" });
    const cardFallback = page.getByRole("heading", { name: "Import old expenses" });
    await expect(card.or(cardFallback).first()).toBeVisible({ timeout: 30_000 });

    // A fresh user has no accounts yet, and "Start import" stays disabled until
    // one exists. The card offers to create the dedicated Legacy history account.
    const start = page.getByRole("button", { name: "Start import" });
    if (!(await start.isEnabled().catch(() => false))) {
      const createAccount = page.getByRole("button", { name: /Legacy history/i });
      await expect(createAccount).toBeVisible({ timeout: 20_000 });
      await createAccount.click();
    }
    await expect(start).toBeEnabled({ timeout: 45_000 });
    await start.click();

    // The card reports the run and only then sets the flags.
    await expect(page.getByRole("button", { name: "Done" })).toBeVisible({ timeout: 90_000 });
    await page.getByRole("button", { name: "Done" }).click();

    // --- Migration output, verified against PocketBase ---------------------
    const transactions = await listAll("kaheeta_transactions", `user = "${userId}"`);
    const imported = transactions.filter((row) => row.source === "import");
    expect(imported.length, "every valid legacy row becomes a ledger row").toBe(
      LEGACY_ROWS.length,
    );

    for (const row of LEGACY_ROWS) {
      const target = imported.find(
        (candidate) => candidate.client_id === `legacy-${row.localId}`,
      );
      expect(target, `row ${row.description} must carry its legacy client id`).toBeTruthy();
      // Decimals become integer minor units, never floats.
      expect(target?.amount, `amount for ${row.description}`).toBe(Math.round(row.amount * 100));
      expect(target?.category).toBe(row.category);
      expect(target?.type).toBe("expense");
      if (row.receipt) {
        expect(String(target?.receipt ?? ""), "receipt blob copied").not.toBe("");
      }
    }

    const imports = await listAll("kaheeta_categories", `user = "${userId}"`);
    const names = imports.map((row) => String(row.name ?? ""));
    expect(names, "legacy categories are synthesized by name").toEqual(
      expect.arrayContaining(["Groceries", "Transport"]),
    );

    const budgets = await listAll("kaheeta_budgets", `user = "${userId}"`);
    expect(budgets.length, "legacy budget imported").toBe(1);
    expect(budgets[0]?.category).toBe("Groceries");
    expect(budgets[0]?.amount).toBe(500_000);

    const settings = await listAll("kaheeta_user_settings", `user = "${userId}"`);
    expect(String(settings[0]?.legacy_expenses_imported_at ?? "")).not.toBe("");
    expect(String(settings[0]?.legacy_budgets_imported_at ?? "")).not.toBe("");

    // --- Revisit: the card is gone and the rows survive --------------------
    await page.reload();
    await expect(page.getByRole("heading", { name: "Import old expenses" })).toBeHidden({
      timeout: 30_000,
    });
    await expect(page.getByText(`${MARK} Weekly shop`, { exact: true })).toBeVisible({
      timeout: 30_000,
    });
  });

  test.afterAll(async () => {
    if (!ENABLED || !superToken || !userId) return;
    // The user owns every row this spec created; delete children before the user.
    for (const collection of [
      "kaheeta_transactions",
      "kaheeta_budgets",
      "kaheeta_categories",
      "kaheeta_user_settings",
      "kaheeta_accounts",
      "wallecx_expenses",
      "wallecx_expense_budgets",
      "wallecx_expense_categories",
    ]) {
      for (const row of await listAll(collection, `user = "${userId}"`)) {
        await asSuper("DELETE", `/api/collections/${collection}/records/${String(row.id)}`);
      }
    }
    await asSuper("DELETE", `/api/collections/users/records/${userId}`);
  });
});
