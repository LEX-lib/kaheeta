import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Release smoke walk (v2 runbook, Block 3).
 *
 * Visits every route at mobile (360px) and desktop (1280px) width, in both
 * themes, against a stubbed backend. Fails on:
 *   - an error HTTP status for the route itself (missing SPA fallback on Vercel
 *     makes every deep link a 404)
 *   - a route that never mounted Vue into `#app`
 *   - an uncaught page error (a real JS crash)
 *   - horizontal overflow of the document (the mobile scroll regression class)
 *
 * Console `error` output is collected and reported rather than asserted, so
 * ambient third-party noise (iconify fetches) can't make the gate flaky.
 *
 * Run locally (`npx playwright test e2e/route-walk.spec.ts`) and again against
 * the deployed preview with `PLAYWRIGHT_BASE_URL=…` — the local `vite preview`
 * has a built-in SPA fallback and cannot detect a broken `vercel.json` rewrite.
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
  status: number;
  title: string;
  appMounted: boolean;
  appChildren: number;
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

  // `commit` resolves once the response headers arrive — exactly the signal this
  // gate exists to check (did the host return 200 or a 404 error page?). Waiting
  // for `load`/`domcontentloaded` couples the gate to module-chunk downloads and
  // the service worker's precache, which intermittently stalls on a remote
  // origin and turns a host-status check into a timeout.
  const response = await page.goto(path, { waitUntil: "commit" });
  const status = response ? response.status() : 0;

  if (status < 400) {
    // Vue mounts into `#app`; a host-level error page (Vercel's 404, for
    // example) also contains a `<main>`, so matching on `main` silently
    // rubber-stamped a 404 during the v2 release. Assert the real mount point.
    await page
      .waitForSelector("#app > *", { timeout: 10_000 })
      .catch(() => undefined);
    // Let the route-level Suspense fallback swap in and charts/sidebar settle.
    await page.waitForTimeout(600);
  }

  const {
    docWidth,
    innerWidth,
    title,
    appChildren,
  } = await page.evaluate(() => {
    const app = document.getElementById("app");
    return {
      docWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      title: document.title,
      appChildren: app ? app.children.length : 0,
    };
  });

  return {
    path,
    viewport: viewport.name,
    theme,
    status,
    title,
    appMounted: appChildren > 0,
    appChildren,
    docWidth,
    innerWidth,
    consoleErrors,
  };
}

test.describe("release route walk", () => {
  // Against a deployed origin every navigation goes through the network (the
  // service worker is blocked in that mode), so the default 30s test budget is
  // far too small for 14 routes. Serial mode also keeps the four configs from
  // racing each other against a shared remote origin.
  test.describe.configure({ mode: "serial", timeout: 240_000 });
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

        // A host-level 404 (missing SPA fallback) serves an error document that
        // carries no `#app`, so these two assertions are what catch a broken
        // deep link on a deployed preview.
        const failedStatuses = results
          .filter((r) => r.status >= 400)
          .map((r) => `${r.path} → HTTP ${r.status}`);
        expect(failedStatuses, "routes returning an error status").toEqual([]);

        const notMounted = results
          .filter((r) => !r.appMounted)
          .map((r) => `${r.path} → #app has ${r.appChildren} children (title: "${r.title}")`);
        expect(notMounted, "routes that never mounted the app").toEqual([]);

        const overflowing = results.filter((r) => r.docWidth > r.innerWidth + 1);
        expect(
          overflowing.map((r) => `${r.path} → ${r.docWidth}px > ${r.innerWidth}px`),
          "routes with horizontal overflow",
        ).toEqual([]);
      });
    }
  }
});
