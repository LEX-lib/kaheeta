import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";
import { mockSplitsApi } from "./helpers/splits";

/**
 * Visual/UI coverage for the Settle up balance picker (SPL-H-7).
 *
 * The picker used to be a PrimeVue single-select Listbox, which emits `null`
 * when the selected option is clicked again. A double-tap on "X owes you Pxxx"
 * therefore cleared the selection and the dialog swapped its whole form for
 * "You're all settled up." These tests assert the picker's UI contract at both
 * breakpoints (desktop Dialog + mobile Drawer): every balance is reachable, the
 * pre-selected one survives re-click / double-tap, rows keep the 44px touch
 * floor, and the form stays intact.
 *
 * Screenshot assertions run locally only: Playwright stores baselines per OS
 * (…-chromium-darwin.png), so CI would look for a `-linux` baseline that is not
 * committed. Regenerate with `npx playwright test e2e/settle-up-visual.spec.ts
 * --update-snapshots`. The `en-US` locale keeps Intl currency formatting
 * (₱50.00) stable across machines.
 */
test.use({ locale: "en-US" });

/** Deterministic ledger: Bob paid 100.00, Carol paid 60.00, both split with you. */
async function seedTwoBalances(page: Page): Promise<void> {
  await mockSplitsApi(page, {
    expenses: [
      {
        id: "d1",
        group: "g1",
        paid_by: "u_bob",
        added_by: "u_bob",
        name: "Dinner",
        amount: 10000,
        currency: "PHP",
        split_type: "equal",
        expense_date: "2026-06-01",
      },
      {
        id: "d2",
        group: "g1",
        paid_by: "u_carol",
        added_by: "u_carol",
        name: "Tickets",
        amount: 6000,
        currency: "PHP",
        split_type: "equal",
        expense_date: "2026-06-02",
      },
    ],
    shares: [
      { id: "sh_a", expense: "d1", user: "e2e_user", amount: 5000 },
      { id: "sh_b", expense: "d1", user: "u_bob", amount: 5000 },
      { id: "sh_c", expense: "d2", user: "e2e_user", amount: 3000 },
      { id: "sh_d", expense: "d2", user: "u_carol", amount: 3000 },
    ],
  });
}

async function openSettleUp(page: Page): Promise<void> {
  await page.goto("/wallet");
  await page.getByRole("tab", { name: /groups/i }).click();
  await page.getByText("Trip", { exact: true }).first().click();
  await page.getByRole("button", { name: "Settle up" }).click();
}

/** Assert the picker's stable UI contract inside the given overlay. */
async function expectPickerUi(overlay: import("@playwright/test").Locator): Promise<void> {
  await expect(overlay).toContainText("Settle up");
  await expect(overlay.getByText("Balance", { exact: true })).toBeVisible();

  const group = overlay.getByRole("radiogroup", { name: "Balance" });
  await expect(group).toBeVisible();

  const bob = overlay.getByRole("radio", { name: /You owe Bob/ });
  const carol = overlay.getByRole("radio", { name: /You owe Carol/ });
  await expect(bob).toBeChecked();
  await expect(carol).not.toBeChecked();

  // Amount is prefilled to Bob's full balance and the footer action is ready.
  await expect(overlay.getByRole("spinbutton")).toHaveValue("50.00");
  await expect(overlay.getByText(/Outstanding: .*50\.00/)).toBeVisible();
  await expect(overlay.locator('button[form="settle-up-form"]')).toBeEnabled();

  // Mobile-first 44px touch-target floor (wallecx-overrides.css). Poll: the
  // desktop Dialog scales in via the overlay mask's enter animation, so an
  // immediate measurement can read ~42.5px for a 44px row.
  const rows = group.locator(":scope > div");
  await expect(rows).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect
      .poll(async () => (await rows.nth(i).boundingBox())?.height ?? 0, {
        message: `balance row ${i} height`,
      })
      .toBeGreaterThanOrEqual(44);
  }
}

test.describe("Settle up — desktop dialog", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await stubPocketBase(page);
    await seedTwoBalances(page);
    await openSettleUp(page);
  });

  test("balance picker renders and survives re-click", async ({ page }) => {
    const dialog = page.locator(".p-dialog");
    await expect(dialog).toBeVisible();
    await expectPickerUi(dialog);

    const bob = dialog.getByRole("radio", { name: /You owe Bob/ });
    await bob.click();
    await bob.dblclick();

    await expect(dialog.getByText(/all settled up/i)).toHaveCount(0);
    await expect(bob).toBeChecked();
    await expect(dialog.getByRole("radio", { name: /You owe Carol/ })).not.toBeChecked();
    await expect(dialog.getByRole("spinbutton")).toHaveValue("50.00");
    await expect(dialog.locator('button[form="settle-up-form"]')).toBeEnabled();

    if (!process.env.CI) {
      await page.evaluate(() => document.fonts.ready);
      await expect(dialog).toHaveScreenshot("settle-up-dialog-desktop.png", {
        animations: "disabled",
      });
    }
  });
});

test.describe("Settle up — mobile drawer", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  // iPhone 13-class touch device without `devices[...]`'s `defaultBrowserType`,
  // which Playwright refuses inside a describe block.
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await stubPocketBase(page);
    await seedTwoBalances(page);
    await openSettleUp(page);
  });

  test("double-tapping the selected balance keeps the form (SPL-H-7)", async ({ page }) => {
    const drawer = page.locator(".p-drawer");
    await expect(drawer).toBeVisible();
    await expectPickerUi(drawer);

    const bob = drawer.getByRole("radio", { name: /You owe Bob/ });
    await bob.tap();
    await bob.tap();

    await expect(drawer.getByText(/all settled up/i)).toHaveCount(0);
    await expect(bob).toBeChecked();
    await expect(drawer.getByRole("radio", { name: /You owe Carol/ })).not.toBeChecked();
    await expect(drawer.getByRole("spinbutton")).toHaveValue("50.00");

    if (!process.env.CI) {
      await page.evaluate(() => document.fonts.ready);
      await expect(drawer).toHaveScreenshot("settle-up-drawer-mobile.png", {
        animations: "disabled",
      });
    }
  });
});
