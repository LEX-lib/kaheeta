import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const LOCAL_BASE_URL = `http://localhost:${PORT}`;

/**
 * Deployed smoke mode: set `PLAYWRIGHT_BASE_URL` to run the suite against a real
 * deployment (Vercel preview or production) instead of building locally. This is
 * the only mode that can catch host-level behaviour — the SPA fallback in
 * `vercel.json` (a missing rewrite makes every deep link 404), Vercel headers,
 * and the real service-worker lifecycle. `vite preview` always serves
 * `index.html` for unknown paths, so it can never reproduce those defects.
 *
 *   PLAYWRIGHT_BASE_URL=https://<deployment> npx playwright test e2e/route-walk.spec.ts
 */
const DEPLOYED_BASE_URL = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = DEPLOYED_BASE_URL ?? LOCAL_BASE_URL;

/**
 * PWA e2e config.
 *
 * The service worker is disabled in `npm run dev` (vite.config.ts → devOptions.enabled
 * is false), so every PWA assertion must run against a PRODUCTION build served by
 * `vite preview`. The webServer below builds first, then previews, so the SW and
 * generated manifest are real.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "on-first-retry",
    // Deployed runs must not go through the service worker: Playwright cannot
    // intercept requests the SW serves, and navigating while a route handler is
    // registered intermittently hangs until the test times out. Blocking it also
    // makes the walk assert the thing it exists to assert — the host's SPA
    // fallback — instead of a cached shell. Block 7 opts back in with PW_SW=allow
    // because it has no route handlers and must verify the real SW lifecycle.
    serviceWorkers: DEPLOYED_BASE_URL && process.env.PW_SW !== "allow" ? "block" : "allow",
  },
  webServer: DEPLOYED_BASE_URL
    ? undefined
    : {
        command: "npm run build && npm run preview -- --port 4173 --strictPort",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      // iOS banner is a WebKit/iPhone concern — covered by the webkit-iphone project.
      testIgnore: "**/pwa-install-ios.spec.ts",
    },
    {
      name: "webkit-iphone",
      use: { ...devices["iPhone 13"] },
      testMatch: "**/pwa-install-ios.spec.ts",
    },
  ],
});
