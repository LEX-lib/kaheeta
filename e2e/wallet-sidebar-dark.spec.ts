import { test, expect } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Dark-mode regression for the route-driven wallet shell.
 *
 * Replaces the old tab-scroller regression. Aura paints overlay surfaces from a
 * near-black ramp; `wallecx-overrides.css` remaps the sidebar and Drawer to the
 * navy `--color-surface-card` token so the whole shell reads as one theme.
 */
const NAVY = "rgb(10, 44, 82)"; // #0a2c52 — surface-card (dark)

test.describe("Wallet shell — dark mode", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem("kaheeta:theme", "dark"),
    );
    await seedAuth(page);
    await stubPocketBase(page);
  });

  test("desktop sidebar and cards use the navy surface", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/wallet");
    await expect(page.locator("html")).toHaveClass(/my-app-dark/);

    const sidebarBg = await page
      .locator(".wallet-sidebar")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(sidebarBg).toBe(NAVY);

    await expect(
      page.locator(".wallet-nav-link", { hasText: "Overview" }),
    ).toHaveAttribute("aria-current", "page");

    const cardBg = await page
      .locator(".stat-card")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(cardBg).toBe(NAVY);

    // The collapsed icon rail keeps the same navy surface.
    await page
      .getByRole("button", { name: "Collapse wallet navigation" })
      .click();
    const collapsedBg = await page
      .locator(".wallet-sidebar")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(collapsedBg).toBe(NAVY);
  });

  test("mobile Drawer is navy, not Aura near-black", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/wallet");
    await expect(page.locator("html")).toHaveClass(/my-app-dark/);

    await page.getByRole("button", { name: "Open wallet navigation" }).click();
    const drawer = page.locator(".p-drawer");
    await expect(drawer).toBeVisible();

    const bg = await drawer.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(bg).toBe(NAVY);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });
});
