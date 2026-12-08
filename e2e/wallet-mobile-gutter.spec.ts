import { test, expect, type Page } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";

/**
 * Layout regression for the route-driven wallet shell.
 *
 * Mobile keeps a single 16px screen gutter (`.wallet-main` padding); the
 * persistent sidebar is hidden below 1024px. Desktop shows the 240px sidebar and
 * keeps a roomy 32px main gutter. These tests seed real vaccination tiles so
 * they assert the visible layout, not just computed style, plus a screenshot per
 * breakpoint.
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

async function openVaccinationsSection(page: Page): Promise<void> {
  await seedAuth(page);
  await stubPocketBase(page);
  await seedVaccinations(page); // after stubPocketBase so this route wins
  await page.goto("/wallet/vaccinations");
  // The seeded group tile proves the section finished loading its records.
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

test.describe("Wallet shell gutter", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

  for (const width of [390, 360]) {
    test(`${width}px: content sits on a single 16px gutter`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await openVaccinationsSection(page);

      await expect
        .poll(() => horizontalPadding(page, ".wallet-main"))
        .toEqual({ left: "16px", right: "16px" });

      // Visible check: the vaccination tiles start exactly on the 16px gutter.
      await expect
        .poll(() => screenInsets(page, ".wallet-main .p-card"))
        .toEqual({ left: 16, right: 16 });
      await expect(page.getByText("2 records", { exact: true })).toBeVisible();
      await expect(
        page.getByText("Last: 17 Sep 2021", { exact: true }),
      ).toBeVisible();

      // The persistent sidebar is hidden on mobile.
      await expect(page.locator(".wallet-sidebar")).toBeHidden();

      // No horizontal overflow introduced by the tighter gutter.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      if (!process.env.CI) {
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator(".wallet-main")).toHaveScreenshot(
          `wallet-shell-${width}.png`,
          { animations: "disabled" },
        );
      }
    });
  }

  test("desktop shows the sidebar and a 32px main gutter", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 844 });
    await openVaccinationsSection(page);

    await expect(page.locator(".wallet-sidebar")).toBeVisible();
    await expect
      .poll(async () => {
        const box = await page.locator(".wallet-sidebar").boundingBox();
        return box ? Math.round(box.width) : 0;
      })
      .toBe(240);

    await expect
      .poll(() => horizontalPadding(page, ".wallet-main"))
      .toEqual({ left: "32px", right: "32px" });

    // Content starts after the 240px sidebar + 32px main padding.
    await expect
      .poll(
        async () =>
          (await page.locator(".wallet-main .p-card").first().boundingBox())?.x,
      )
      .toBe(272);

    if (!process.env.CI) {
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator(".wallet-main")).toHaveScreenshot(
        "wallet-shell-desktop.png",
        { animations: "disabled" },
      );
    }
  });
});
