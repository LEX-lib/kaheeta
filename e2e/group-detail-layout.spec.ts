import { test, expect } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";
import { mockSplitsApi } from "./helpers/splits";

/**
 * Regression for two group-detail layout defects reported from the live app:
 *
 *  1. Phantom padding below the action buttons. PrimeVue's Toolbar renders
 *     `start` + `center` + `end` slot wrappers even when only `start` is used.
 *     GroupDetail forces `.p-toolbar-start` to `flex: 1 1 100%`, so the empty
 *     center/end divs wrap onto a second flex line and the toolbar's 8px gap
 *     reserves space for it — reading as ~15px of padding under the buttons.
 *
 *  2. The Simplify toggle sat ~7px above the vertical center of the 40px
 *     "You're all settled up." Message because `.gd-net-head` aligned items to
 *     the top (`flex-start`) and `.gd-simplify` added a 0.1rem top nudge.
 */
test.describe("Group detail — net row and toolbar layout", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 1280, height: 800 }, locale: "en-US" });

  test.beforeEach(async ({ page }) => {
    await seedAuth(page);
    await stubPocketBase(page);
    // The viewer paid a fully-owned expense → no outstanding balances → the
    // settled-up Message shows on the net row, with the owner's Simplify toggle
    // beside it.
    await mockSplitsApi(page, {
      expenses: [
        {
          id: "d1",
          group: "g1",
          paid_by: "e2e_user",
          added_by: "e2e_user",
          name: "Lunch",
          amount: 1000,
          currency: "PHP",
          split_type: "equal",
          expense_date: "2026-06-01",
        },
      ],
      shares: [{ id: "s1", expense: "d1", user: "e2e_user", amount: 1000 }],
    });
    await page.goto("/wallet");
    await page.getByRole("tab", { name: /groups/i }).click();
    await page.getByText("Trip", { exact: true }).first().click();
    await expect(page.locator(".p-message")).toContainText(/all settled up/i);
    await expect(page.locator(".gd-toolbar")).toBeVisible();
  });

  test("toolbar adds no phantom space below the action buttons", async ({ page }) => {
    const metrics = await page.evaluate(() => {
      const toolbar = document.querySelector(".gd-toolbar")!.getBoundingClientRect();
      const actions = document.querySelector(".gd-actions")!.getBoundingClientRect();
      const display = (selector: string) =>
        getComputedStyle(document.querySelector(selector)!).display;
      return {
        topPad: +(actions.top - toolbar.top).toFixed(2),
        bottomPad: +(toolbar.bottom - actions.bottom).toFixed(2),
        centerSlot: display(".p-toolbar-center"),
        endSlot: display(".p-toolbar-end"),
      };
    });

    // Symmetric insets: no reserved flex line (or gap) below the buttons.
    expect(Math.abs(metrics.topPad - metrics.bottomPad)).toBeLessThanOrEqual(1);
    expect(metrics.centerSlot).toBe("none");
    expect(metrics.endSlot).toBe("none");
  });

  test("Simplify toggle is vertically centered on the net message", async ({ page }) => {
    const centers = await page.evaluate(() => {
      const centerY = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return +(rect.top + rect.height / 2).toFixed(2);
      };
      return { message: centerY(".p-message"), toggle: centerY(".p-toggleswitch") };
    });

    expect(Math.abs(centers.toggle - centers.message)).toBeLessThanOrEqual(1);
  });
});
