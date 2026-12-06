import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";
import { mockSplitsApi } from "./helpers/splits";

/**
 * UI regression for the "You're all settled up." banner in a group.
 *
 * Aura draws the Message border as `outline: 1px solid`, which paints OUTSIDE
 * the border box. The banner is flush with `.groups-layout`, which sets
 * `overflow-x: clip` so the mobile pane-slide transitions cannot create a
 * horizontal scrollbar — that clip shaved the banner's left border off
 * entirely, so the green pill looked "cut off" on its left edge.
 *
 * wallecx-overrides.css now sets `outline-offset: -1px` on Wallecx messages, so
 * the 1px border paints inside the box (visually identical, unclippable). The
 * screenshot baseline encodes the visible left edge.
 *
 * Baselines are committed per OS (…-chromium-darwin.png) and only asserted
 * locally, matching the settle-up visual spec. Regenerate with
 * `npx playwright test e2e/group-detail-settled.spec.ts --update-snapshots`.
 */
test.use({ locale: "en-US" });

/** Open the mock "Trip" group with no expenses → balances empty → settled. */
async function openSettledGroup(page: Page): Promise<void> {
  await seedAuth(page);
  await stubPocketBase(page);
  await mockSplitsApi(page, {});
  await page.goto("/wallet");
  await page.getByRole("tab", { name: /groups/i }).click();
  await page.getByText("Trip", { exact: true }).first().click();
  await expect(page.getByText("You're all settled up.")).toBeVisible();
}

test.describe("Group detail — settled-up banner", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 375, height: 667 } });

  test("left border is drawn inside the box (not clipped)", async ({
    page,
  }) => {
    await openSettledGroup(page);

    const message = page.locator(".p-message");
    // Aura's default outline-offset is 0px, which painted the border outside the
    // box where `.groups-layout`'s overflow-x: clip removed it.
    await expect
      .poll(() => message.evaluate((el) => getComputedStyle(el).outlineOffset))
      .toBe("-1px");

    if (!process.env.CI) {
      await page.evaluate(() => document.fonts.ready);
      // Wait for the Message enter animation (grid-template-rows 0fr → 1fr).
      await expect
        .poll(() => message.evaluate((el) => el.getBoundingClientRect().height))
        .toBeGreaterThan(30);
      await expect(page.locator(".gd-net-head")).toHaveScreenshot(
        "group-settled-banner.png",
        { animations: "disabled" },
      );
    }
  });
});
