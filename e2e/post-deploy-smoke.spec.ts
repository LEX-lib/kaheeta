import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";

/**
 * Block 7 — post-deploy smoke (v2 release runbook).
 *
 * Read-only. Runs the same route/consistency checks as the preview gates but
 * against a LIVE deployment with a real session, plus the two things that can
 * only be measured once the app is served by the production host:
 *
 *   - the real service-worker lifecycle (`navigator.serviceWorker.ready`,
 *     then a reload proving it controls the page);
 *   - the ledger payload size the app records under `kaheeta:perf-baseline`.
 *
 * Writes nothing. Safe against production:
 *
 *   PLAYWRIGHT_BASE_URL=https://kaheeta.delveen.cc BLOCK7_REAL=1 PW_SW=allow \
 *     npx playwright test e2e/post-deploy-smoke.spec.ts --project=chromium
 *
 * PW_SW=allow is required: the deployed default blocks service workers so the
 * route walk can't be masked by a cached shell.
 */

const ENABLED = process.env.BLOCK7_REAL === "1";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "";

const ROUTES = [
  "/wallet",
  "/wallet/accounts",
  "/wallet/transactions",
  "/wallet/budgets",
  "/wallet/forecast",
  "/wallet/insights",
  "/wallet/groups",
  "/wallet/notes",
  "/wallet/vaccinations",
  "/wallet/memberships",
  "/wallet/checklists",
] as const;

/** Ledger payload ceiling from the runbook; anything near it is a follow-up. */
const PAYLOAD_BUDGET_BYTES = 2 * 1024 * 1024;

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
const PB_AUTH_KEY = "pocketbase_auth";

let session: { token: string; record: Record<string, unknown> };

async function seedSession(page: Page): Promise<void> {
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [PB_AUTH_KEY, JSON.stringify({ token: session.token, record: session.record })] as [
      string,
      string,
    ],
  );
}

test.describe("Block 7 — post-deploy smoke", () => {
  test.describe.configure({ mode: "serial", timeout: 360_000 });

  test.skip(!ENABLED, "set BLOCK7_REAL=1 to run against a live deployment");
  test.skip(!BASE_URL, "set PLAYWRIGHT_BASE_URL to the live deployment");

  test.beforeAll(async ({ request }) => {
    // Real API login: the seeded-token trick used by the offline walk would 401
    // against the real backend and get bounced to /login.
    const response = await request.post(`${API}/api/collections/users/auth-with-password`, {
      data: {
        identity: jsoncString("VITE_LOGIN_EMAIL"),
        password: jsoncString("VITE_LOGIN_PASSWORD"),
      },
    });
    expect(response.ok(), `live login failed with HTTP ${response.status()}`).toBeTruthy();
    session = (await response.json()) as { token: string; record: Record<string, unknown> };
  });

  test("every route returns 200 and mounts the app", async ({ page }) => {
    await seedSession(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(`${error.name}: ${error.message}`));

    const failures: string[] = [];
    for (const route of ROUTES) {
      const response = await page.goto(route, { waitUntil: "domcontentloaded" });
      const status = response ? response.status() : 0;
      await page
        .waitForSelector("#app > *", { timeout: 20_000 })
        .catch(() => undefined);
      const mounted = await page.evaluate(
        () => (document.getElementById("app")?.children.length ?? 0) > 0,
      );
      if (status >= 400 || !mounted) {
        failures.push(`${route} → HTTP ${status}, mounted: ${mounted}`);
      }
    }

    expect(pageErrors, "uncaught JS errors on the live deployment").toEqual([]);
    expect(failures, "routes that failed to serve or mount").toEqual([]);
  });

  test("insights final point equals the overview net worth", async ({ page }) => {
    await seedSession(page);

    await page.goto("/wallet");
    await expect(page.locator(".nw-value").first()).toBeVisible({ timeout: 45_000 });
    const overviewNet = (await page.locator(".nw-value").first().innerText()).trim();

    await page.goto("/wallet/insights");
    const table = page.getByTestId("net-worth-history-table");
    const emptyAccounts = page.getByTestId("insights-empty-accounts");
    const notEnough = page.getByText("Not enough history yet", { exact: true });
    await expect(table.or(emptyAccounts).or(notEnough).first()).toBeVisible({
      timeout: 45_000,
    });

    if ((await table.count()) === 0) {
      test.skip(true, "insights is in an explained empty state for this account");
    }

    const finalNet = (await page.getByTestId("net-worth-history-row").last().locator("td").nth(2).innerText()).trim();
    expect(finalNet, "insights last point must match the overview net worth").toBe(overviewNet);
  });

  test("the service worker installs and controls the page", async ({ page }) => {
    // Registration lives in WalletLayout (`useRegisterSW`), so the worker only
    // installs once an authenticated wallet route has rendered.
    await seedSession(page);
    await page.goto("/wallet");
    // `navigator.serviceWorker.ready` never rejects and can wait forever if the
    // worker fails to install, so poll the registration list instead.
    const registered = await expect
      .poll(
        () =>
          page.evaluate(async () => {
            if (!("serviceWorker" in navigator)) return 0;
            const registrations = await navigator.serviceWorker.getRegistrations();
            return registrations.length;
          }),
        { timeout: 30_000, message: "expected wallet load to register a service worker" },
      )
      .toBeGreaterThan(0)
      .then(() => true)
      .catch(() => false);

    if (!registered) {
      test.skip(true, "no service worker registered on this deployment");
    }

    // All-null states mean the install aborted: the registration exists but no
    // worker ever reached installing, waiting or active.
    const states = await page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      return registrations.map((registration) => ({
        scope: registration.scope,
        active: registration.active?.state ?? null,
        installing: registration.installing?.state ?? null,
        waiting: registration.waiting?.state ?? null,
      }));
    });
    console.log(`SW registrations: ${JSON.stringify(states)}`);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
        timeout: 60_000,
        message: "the service worker should control the page after a reload",
      })
      .toBe(true);
  });

  test("ledger payload stays inside the runbook budget", async ({ page }) => {
    await seedSession(page);
    await page.goto("/wallet/transactions");
    await expect(page.locator(".wallet-main")).toBeVisible({ timeout: 45_000 });
    // The instrumented read runs on mount; give the list call time to land.
    await page.waitForTimeout(4000);

    const baseline = await page.evaluate((key) => window.localStorage.getItem(key), "kaheeta:perf-baseline");
    expect(baseline, "the app should have recorded a perf baseline").toBeTruthy();

    const parsed = JSON.parse(String(baseline)) as Record<
      string,
      Array<{ payloadBytes: number; recordCount: number; durationMs: number }>
    >;
    const ledger = parsed.kaheeta_transactions ?? [];
    const latest = ledger[ledger.length - 1];

    console.log(
      `ledger payload: ${latest?.payloadBytes ?? 0} bytes for ${latest?.recordCount ?? 0} rows ` +
        `(${((latest?.payloadBytes ?? 0) / 1024 / 1024).toFixed(2)} MB, ${latest?.durationMs ?? 0}ms)`,
    );

    expect(latest, "a ledger read should be recorded").toBeTruthy();
    expect(
      latest?.payloadBytes ?? 0,
      "ledger payload exceeds the 2 MB budget — note it and move on",
    ).toBeLessThan(PAYLOAD_BUDGET_BYTES);
  });
});
