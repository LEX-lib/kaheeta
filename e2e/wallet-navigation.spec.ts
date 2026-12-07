import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Route-driven wallet navigation.
 *
 * Replaces the old top-level PrimeVue Tabs: every section has a real URL, the
 * desktop sidebar is persistent above 1024px, and mobile navigation lives in a
 * Drawer opened by the navbar hamburger.
 */
async function boot(page: Page): Promise<void> {
  await seedAuth(page);
  await stubPocketBase(page);
}

const navLink = (page: Page, name: string) =>
  page.locator(".wallet-nav-link", { hasText: name }).first();

test.describe("Wallet navigation — desktop", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ page }) => boot(page));

  test("sidebar links change the URL and the active item", async ({ page }) => {
    await page.goto("/wallet");
    await expect(page.locator(".wallet-sidebar")).toBeVisible();
    await expect(navLink(page, "Overview")).toHaveAttribute(
      "aria-current",
      "page",
    );

    await navLink(page, "Transactions").click();
    await expect(page).toHaveURL(/\/wallet\/transactions$/);
    await expect(navLink(page, "Transactions")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(navLink(page, "Overview")).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await navLink(page, "Groups").click();
    await expect(page).toHaveURL(/\/wallet\/groups$/);
    await expect(navLink(page, "Groups")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("refresh keeps a deep-linked section active", async ({ page }) => {
    await page.goto("/wallet/groups");
    await page.reload();
    await expect(page).toHaveURL(/\/wallet\/groups$/);
    await expect(navLink(page, "Groups")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("desktop sidebar collapses to an icon rail and persists", async ({
    page,
  }) => {
    await page.goto("/wallet");

    const sidebar = page.locator(".wallet-sidebar");
    const width = async () =>
      Math.round((await sidebar.boundingBox())?.width ?? 0);

    await expect(page.getByRole("button", { name: "Collapse wallet navigation" })).toBeVisible();
    await expect.poll(width).toBe(240);

    await page
      .getByRole("button", { name: "Collapse wallet navigation" })
      .click();
    await expect(page.getByRole("button", { name: "Expand wallet navigation" })).toBeVisible();
    await expect.poll(width).toBe(72);

    // Labels are visually hidden, but every link keeps its accessible name.
    await expect(page.locator(".wallet-nav-text").first()).toBeHidden();
    const transactions = page.getByRole("link", {
      name: "Transactions",
      exact: true,
    });
    await expect(transactions).toBeVisible();
    await expect(transactions).toHaveAttribute("title", "Transactions");

    // Navigation still works from the rail.
    await page.getByRole("link", { name: "Groups", exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/groups$/);

    // Preference survives a reload.
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand wallet navigation" })).toBeVisible();
    await expect.poll(width).toBe(72);

    await page.getByRole("button", { name: "Expand wallet navigation" }).click();
    await expect.poll(width).toBe(240);
  });

  test("deep link with an action opens the expense dialog and clears the query", async ({
    page,
  }) => {
    await page.goto("/wallet/transactions?action=add-expense");

    await expect(page.locator(".p-dialog")).toBeVisible();
    await expect(page).toHaveURL(/\/wallet\/transactions$/);
  });

  test("open-reports deep link selects the Reports sub-tab", async ({ page }) => {
    await page.goto("/wallet/transactions?action=open-reports");

    await expect(
      page.getByRole("tab", { name: "Reports", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/\/wallet\/transactions$/);
  });

  test("add-vaccination deep link opens its dialog", async ({ page }) => {
    await page.goto("/wallet/vaccinations?action=add-vaccination");

    await expect(page.locator(".p-dialog")).toBeVisible();
    await expect(page).toHaveURL(/\/wallet\/vaccinations$/);
  });
});

test.describe("Wallet navigation — mobile Drawer", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => boot(page));

  test("hamburger opens the Drawer, a link navigates and closes it", async ({
    page,
  }) => {
    await page.goto("/wallet");
    await expect(page.locator(".wallet-sidebar")).toBeHidden();
    // The desktop-only collapse toggle must not appear on mobile.
    await expect(
      page.getByRole("button", { name: "Collapse wallet navigation" }),
    ).toBeHidden();

    const hamburger = page.getByRole("button", {
      name: "Open wallet navigation",
    });
    await expect(hamburger).toBeVisible();
    await expect(hamburger).toHaveAttribute("aria-expanded", "false");

    await hamburger.click();
    await expect(hamburger).toHaveAttribute("aria-expanded", "true");
    const drawer = page.locator(".p-drawer");
    await expect(drawer).toBeVisible();
    // PrimeVue locks body scroll while a modal overlay is open.
    await expect(page.locator("body")).toHaveClass(/p-overflow-hidden/);

    await drawer.getByRole("link", { name: "Notes", exact: true }).click();
    await expect(page).toHaveURL(/\/wallet\/notes$/);
    await expect(drawer).toBeHidden();
    await expect(page.locator("body")).not.toHaveClass(/p-overflow-hidden/);
  });

  test("Escape closes the Drawer and returns focus to the hamburger", async ({
    page,
  }) => {
    await page.goto("/wallet");
    const hamburger = page.getByRole("button", {
      name: "Open wallet navigation",
    });

    await hamburger.click();
    await expect(page.locator(".p-drawer")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.locator(".p-drawer")).toBeHidden();
    await expect(hamburger).toBeFocused();
  });

  test("an unknown wallet section redirects to Overview", async ({ page }) => {
    await page.goto("/wallet/nope");
    await expect(page).toHaveURL(/\/wallet$/);
  });
});
