import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Release smoke walk (v2 runbook, Block 3).
 *
 * Visits every route at mobile (360px) and desktop (1280px) width, in both
 * themes, against a stubbed backend. Fails on:
 *   - an uncaught page error (a real JS crash)
 *   - horizontal overflow of the document (the mobile scroll regression class)
 *
 * Console `error` output is collected and attached to the test report rather
 * than asserted, so ambient third-party noise (iconify fetches) can't make the
 * gate flaky — review the attachment when the walk is used as a release gate.
 */

const ROUTES = [
  "/",
  "/login",
  "/wallet",
  "/wallet/accounts",
  "/wallet/transactions",
  "/wallet/transactions?view=reports",
  "/wallet/budgets",
  "/wallet/forecast",
  "/wallet/insights",
  "/wallet/groups",
  "/wallet/notes",
  "/wallet/vaccinations",
  "/wallet/memberships",
  "/wallet/checklists",
] as const;

const VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 800 },
  { name: "desktop-1280", width: 1280, height: 900 },
] as const;

const THEMES = ["light", "dark"] as const;

interface WalkResult {
  path: string;
  viewport: string;
  theme: string;
  docWidth: number;
  innerWidth: number;
  consoleErrors: string[];
}

async function walk(
  page: Page,
  path: string,
  viewport: (typeof VIEWPORTS)[number],
  theme: (typeof THEMES)[number],
): Promise<WalkResult> {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.addInitScript((t) => localStorage.setItem("kaheeta:theme", t), theme);

  await page.goto(path, { waitUntil: "load" });
  // Let the route-level Suspense fallback swap in and charts/sidebar settle.
  await page.waitForSelector("main, #app > *", { timeout: 15_000 });
  await page.waitForTimeout(600);

  const { docWidth, innerWidth } = await page.evaluate(() => ({
    docWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));

  return {
    path,
    viewport: viewport.name,
    theme,
    docWidth,
    innerWidth,
    consoleErrors,
  };
}

test.describe("release route walk", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`walks every route — ${viewport.name}, ${theme}`, async ({ page }) => {
        const pageErrors: string[] = [];
        page.on("pageerror", (err) => pageErrors.push(`${err.name}: ${err.message}`));

        const results: WalkResult[] = [];

        for (const path of ROUTES) {
          // `/` and `/login` are public; the rest need a session to render.
          if (path.startsWith("/wallet")) {
            await seedAuth(page);
            await stubPocketBase(page);
          }
          results.push(await walk(page, path, viewport, theme));
        }

        await test.info().attach(`walk-${viewport.name}-${theme}.json`, {
          body: JSON.stringify(results, null, 2),
          contentType: "application/json",
        });

        const noise = results.flatMap((r) =>
          r.consoleErrors.map((msg) => `${r.path} [${msg}]`),
        );
        if (noise.length) {
          console.log(`console errors during walk:\n${noise.join("\n")}`);
        }

        expect(pageErrors, `uncaught JS errors:\n${pageErrors.join("\n")}`).toEqual([]);

        const overflowing = results.filter((r) => r.docWidth > r.innerWidth + 1);
        expect(
          overflowing.map((r) => `${r.path} → ${r.docWidth}px > ${r.innerWidth}px`),
          "routes with horizontal overflow",
        ).toEqual([]);
      });
    }
  }
});
