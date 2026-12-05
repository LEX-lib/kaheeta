import { test, expect, type Locator, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";
import { mockSplitsApi } from "./helpers/splits";

/**
 * Regression for the mobile "New group" / "Join a group" action bar.
 *
 * Every other manage dialog routes its actions through `<div class="flex gap-2">
 * + fluid buttons` (ManageVaccination, ManageSplitExpense, SettleUpDialog…).
 * GroupsTab rendered the two Buttons bare, so they stayed inline elements
 * separated by a literal whitespace node: unequal, shrink-wrapped buttons with
 * a text space between them instead of the standard 8px flex gap.
 */
async function openGroups(page: Page): Promise<void> {
  await seedAuth(page);
  await stubPocketBase(page);
  await mockSplitsApi(page, {});
  await page.goto("/wallet");
  await page.getByRole("tab", { name: /groups/i }).click();
}

async function expectActionBarLayout(bar: Locator): Promise<void> {
  const cancel = bar.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeVisible();
  await expect(bar.getByRole("button")).toHaveCount(2);

  const metrics = await bar.evaluate((el) => {
    const buttons = Array.from(el.querySelectorAll("button"))
      .map((button) => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, width: rect.width };
      })
      .sort((a, b) => a.left - b.left);
    const rect = el.getBoundingClientRect();
    return { bar: { left: rect.left, right: rect.right }, buttons };
  });

  const [first, second] = metrics.buttons;
  expect(first).toBeDefined();
  expect(second).toBeDefined();

  // Fluid buttons share the row evenly (the inline-text fallback gave wildly
  // unequal, shrink-wrapped widths).
  expect(Math.abs(first!.width - second!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(first!.top - second!.top)).toBeLessThanOrEqual(1);

  // Standard Tailwind gap-2 between them, and the pair spans the bar edge to edge.
  const gap = second!.left - first!.right;
  expect(gap).toBeGreaterThanOrEqual(7);
  expect(gap).toBeLessThanOrEqual(9);
  expect(first!.left - metrics.bar.left).toBeLessThanOrEqual(1);
  expect(metrics.bar.right - second!.right).toBeLessThanOrEqual(1);
}

test.describe("Groups tab — mobile dialog action bars", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 390, height: 844 } });

  test("New group buttons share an even flex row", async ({ page }) => {
    await openGroups(page);
    await page.getByRole("button", { name: "New group" }).click();
    const bar = page.locator(".wallecx-manage-actions");
    await expect(bar).toBeVisible();
    await expectActionBarLayout(bar);
  });

  test("Join group buttons share an even flex row", async ({ page }) => {
    await openGroups(page);
    await page.getByRole("button", { name: "Join group" }).click();
    const bar = page.locator(".wallecx-manage-actions");
    await expect(bar).toBeVisible();
    await expectActionBarLayout(bar);
  });
});
