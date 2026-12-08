import { test, expect } from "@playwright/test";
import { seedAuth, stubPocketBase } from "./helpers/pwa";
import { mockSplitsApi } from "./helpers/splits";

type Rec = Record<string, unknown>;

/**
 * Large-ledger rendering for the group detail feed.
 *
 * The first 100 rows render; older rows are behind an explicit "Show older
 * expenses" button. Balances are always computed from the full ledger, not the
 * rendered chunk. Desktop rows also use content-visibility windowing.
 */

const SOLO_COUNT = 100;
const SHARED_COUNT = 50;
const TOTAL = SOLO_COUNT + SHARED_COUNT;

function buildSeed(): { expenses: Rec[]; shares: Rec[] } {
  const expenses: Rec[] = [];
  const shares: Rec[] = [];

  for (let i = 0; i < TOTAL; i += 1) {
    const id = `e${i + 1}`;
    const day = String((i % 28) + 1).padStart(2, "0");
    expenses.push({
      id,
      group: "g1",
      paid_by: "e2e_user",
      added_by: "e2e_user",
      name: `Expense ${String(i + 1).padStart(3, "0")}`,
      amount: 1000,
      currency: "PHP",
      split_type: "equal",
      expense_date: `2026-06-${day}`,
      notes: "",
      payment_mode: "",
      receipt: "",
      created: `2026-06-${day} 00:00:00.000Z`,
      updated: `2026-06-${day} 00:00:00.000Z`,
    });

    if (i < SOLO_COUNT) {
      shares.push({ id: `s${i + 1}`, expense: id, user: "e2e_user", amount: 1000 });
    } else {
      shares.push(
        { id: `s${i + 1}a`, expense: id, user: "e2e_user", amount: 500 },
        { id: `s${i + 1}b`, expense: id, user: "u_bob", amount: 500 },
      );
    }
  }

  return { expenses, shares };
}

test.describe("Group detail — large ledger", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");
  test.use({ viewport: { width: 1280, height: 900 } });

  test("renders 100 rows first, keeps full-ledger balances, then loads more", async ({
    page,
  }) => {
    await seedAuth(page);
    await stubPocketBase(page);
    const seed = buildSeed();
    await mockSplitsApi(page, seed);

    await page.goto("/wallet/groups");
    await page.getByText("Trip", { exact: true }).first().click();

    const rows = page.locator(".gd-month-rows .sx-wrap");
    await expect(rows).toHaveCount(100);

    // Balances use all 150 records even though only 100 rows are mounted.
    await expect(page.locator(".gd-balance-label")).toContainText("Bob owes you");
    await expect(page.locator(".gd-balance-amount")).toContainText(/250[.,]00/);

    // Desktop windowing is active on the rows.
    const visibility = await rows.first().evaluate(
      (el) => getComputedStyle(el).contentVisibility,
    );
    expect(visibility).toBe("auto");

    const more = page.getByRole("button", { name: /Show older expenses/ });
    await expect(more).toBeVisible();
    await expect(more).toContainText(String(SHARED_COUNT));

    await more.click();
    await expect(rows).toHaveCount(TOTAL);
    await expect(more).toBeHidden();
  });

  test("small ledgers render without the load-more control", async ({ page }) => {
    await seedAuth(page);
    await stubPocketBase(page);
    await mockSplitsApi(page, {
      expenses: [
        {
          id: "e1",
          group: "g1",
          paid_by: "e2e_user",
          added_by: "e2e_user",
          name: "Small dinner",
          amount: 1000,
          currency: "PHP",
          split_type: "equal",
          expense_date: "2026-06-01",
          notes: "",
          created: "2026-06-01 00:00:00.000Z",
          updated: "2026-06-01 00:00:00.000Z",
        },
      ],
      shares: [{ id: "s1", expense: "e1", user: "e2e_user", amount: 1000 }],
    });

    await page.goto("/wallet/groups");
    await page.getByText("Trip", { exact: true }).first().click();

    await expect(page.locator(".gd-month-rows .sx-wrap")).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: /Show older expenses/ }),
    ).toHaveCount(0);
  });
});
