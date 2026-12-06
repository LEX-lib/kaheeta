import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * UI regression for the /wallet mobile side gutter.
 *
 * The wallet root Card (.p-card-body, Aura body.padding 1.25rem = 20px) and the
 * Tabs panel wrapper (.p-tabpanels, Aura tabpanel.padding 1.125rem = 18px) both
 * padded horizontally, so content sat 38px in from each screen edge — before
 * each tab's own cards added another 20px. On a 390px screen that left ~314px
 * of content width and read as an oversized side gutter (design feedback).
 *
 * wallecx-overrides.css now collapses mobile to a single 16px gutter (card body
 * 1rem, tabpanels 0); desktop keeps Aura's two-level rhythm. These tests seed
 * real vaccination tiles so they assert the visible layout, not just computed
 * style, plus a screenshot per breakpoint.
 *
 * Screenshot assertions run locally only (Playwright stores baselines per OS:
 * …-chromium-darwin.png). Regenerate with
 * `npx playwright test e2e/wallet-mobile-gutter.spec.ts --update-snapshots`.
 */
test.use({ locale: "en-US" });

const VACCINATIONS = [
  {
    id: "v1",
    collectionId: "wallecx_vaccinations",
    collectionName: "wallecx_vaccinations",
    user: "e2e_user",
    vaccine_type: "COVID-19",
    vaccine_name: "Comirnaty",
    date_administered: "2021-09-17 00:00:00.000Z",
    dose_number: 2,
    card: "",
  },
  {
    id: "v2",
    collectionId: "wallecx_vaccinations",
    collectionName: "wallecx_vaccinations",
    user: "e2e_user",
    vaccine_type: "COVID-19",
    vaccine_name: "Comirnaty",
    date_administered: "2021-08-20 00:00:00.000Z",
    dose_number: 1,
    card: "",
  },
  {
    id: "v3",
    collectionId: "wallecx_vaccinations",
    collectionName: "wallecx_vaccinations",
    user: "e2e_user",
    vaccine_type: "Flu",
    vaccine_name: "Fluarix",
    date_administered: "2026-06-27 00:00:00.000Z",
    dose_number: 1,
    card: "",
  },
];

/** Seed deterministic vaccination groups: COVID-19 (2 records) + Flu (1). */
async function seedVaccinations(page: Page): Promise<void> {
  await page.route(
    "**/api/collections/wallecx_vaccinations/records**",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          page: 1,
          perPage: 1000,
          totalItems: VACCINATIONS.length,
          totalPages: 1,
          items: VACCINATIONS,
        }),
      }),
  );
}

async function openVaccinationsTab(page: Page): Promise<void> {
  await seedAuth(page);
  await stubPocketBase(page);
  await seedVaccinations(page); // after stubPocketBase so this route wins
  await page.goto("/wallet");
  // The seeded group tile proves the tab finished loading its records.
  await expect(page.getByText("COVID-19", { exact: true })).toBeVisible();
}

function horizontalPadding(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      return { left: cs.paddingLeft, right: cs.paddingRight };
    });
}

/** Left/right screen inset of an element, measured from the viewport edges. */
async function screenInsets(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  const width = page.viewportSize()!.width;
  if (!box) throw new Error(`No box for ${selector}`);
  return {
    left: Math.round(box.x),
    right: Math.round(width - (box.x + box.width)),
  };
}

test.describe("Wallet mobile gutter", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

  for (const width of [390, 360]) {
    test(`${width}px: content sits on a single 16px gutter`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await openVaccinationsTab(page);

      await expect
        .poll(() => horizontalPadding(page, "main > .p-card > .p-card-body"))
        .toEqual({ left: "16px", right: "16px" });
      await expect
        .poll(() => horizontalPadding(page, ".wallecx-root .p-tabpanels"))
        .toEqual({ left: "0px", right: "0px" });

      // Visible check: the vaccination tiles (and their text) start exactly on
      // the 16px gutter, not 38px in.
      await expect
        .poll(() => screenInsets(page, ".p-tabpanel"))
        .toEqual({
          left: 16,
          right: 16,
        });
      await expect
        .poll(() => screenInsets(page, ".p-tabpanel .p-card"))
        .toEqual({
          left: 16,
          right: 16,
        });
      await expect(page.getByText("2 records", { exact: true })).toBeVisible();
      await expect(
        page.getByText("Last: 17 Sep 2021", { exact: true }),
      ).toBeVisible();

      // No horizontal overflow introduced by the tighter gutter.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      if (!process.env.CI) {
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator(".wallecx-root")).toHaveScreenshot(
          `wallet-gutter-${width}.png`,
          { animations: "disabled" },
        );
      }
    });
  }

  test("desktop keeps Aura's 20px card + 18px panel padding", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 844 });
    await openVaccinationsTab(page);

    await expect
      .poll(() => horizontalPadding(page, "main > .p-card > .p-card-body"))
      .toEqual({ left: "20px", right: "20px" });
    await expect
      .poll(() => horizontalPadding(page, ".wallecx-root .p-tabpanels"))
      .toEqual({ left: "18px", right: "18px" });

    // Content starts 38px in on desktop — the mobile override must not leak.
    // (Tiles sit in a 2-column grid here, so only the left edge is meaningful.)
    await expect
      .poll(() => screenInsets(page, ".p-tabpanel"))
      .toEqual({
        left: 38,
        right: 38,
      });
    await expect
      .poll(
        async () =>
          (await page.locator(".p-tabpanel .p-card").first().boundingBox())?.x,
      )
      .toBe(38);

    if (!process.env.CI) {
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator(".wallecx-root")).toHaveScreenshot(
        "wallet-gutter-desktop.png",
        { animations: "disabled" },
      );
    }
  });
});
