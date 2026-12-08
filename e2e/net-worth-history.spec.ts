import { test, expect, type Page, type Route } from '@playwright/test'
import dayjs from 'dayjs'
import { seedAuth, stubPocketBase } from './helpers/pwa'

/**
 * Phase 6 e2e: `/wallet/insights` — net-worth history.
 *
 * The backend is a small read-only mock (same approach as
 * `budgets-forecast.spec.ts`): `page.route` answers the two finance collections
 * the page reads and `stubPocketBase` stays registered underneath as the
 * catch-all for every other collection (settings, recurring rules, …).
 *
 * Dates are derived from `dayjs().startOf('month')`, so the monthly point
 * counts stay exact whenever the suite runs:
 * - the history has one point per calendar month, inclusive of the current
 *   month, and starts at the earliest non-archived account's `created` month;
 * - 18 points therefore mean the account was created in the month 17 months
 *   before this one — an 18-month span.
 */

type Rec = Record<string, unknown>

const AUTH_USER = 'e2e_user'

const HISTORY_POINTS = 18
const FIRST_MONTH = dayjs().startOf('month').subtract(HISTORY_POINTS - 1, 'month')
// The app buckets accounts by the leading `YYYY-MM` of `created`, so the time
// part never shifts the month; noon UTC also keeps a plain `new Date` parse on
// the same calendar day in every timezone the suite might run in.
const ACCOUNT_CREATED = `${FIRST_MONTH.format('YYYY-MM-DD')} 12:00:00.000Z`

/** `YYYY-MM-01` for the month `offset` months after the first history month. */
function monthDate(offset: number): string {
  return FIRST_MONTH.add(offset, 'month').format('YYYY-MM-01')
}

/**
 * Same formatter the page uses (`formatMinorUnits` → Intl `en-PH`), so the
 * expectations follow the runtime's CLDR data instead of hardcoding the glyph.
 */
const formatters = new Map<string, Intl.NumberFormat>()

function money(minorUnits: number, currency = 'PHP'): string {
  let formatter = formatters.get(currency)
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-PH', { style: 'currency', currency })
    formatters.set(currency, formatter)
  }
  return formatter.format(minorUnits / 100)
}

function listBody(items: Rec[], url = 'http://localhost/'): string {
  const params = new URL(url).searchParams
  const page = Math.max(1, Number(params.get('page') ?? 1))
  const perPage = Math.max(1, Number(params.get('perPage') ?? 200))
  const start = (page - 1) * perPage
  return JSON.stringify({
    page,
    perPage,
    totalItems: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / perPage)),
    items: items.slice(start, start + perPage),
  })
}

function fulfill(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

/** Serve every list read from a fixed in-memory store; mutations are no-ops. */
async function mockCollection(page: Page, collection: string, store: Rec[]): Promise<void> {
  const pattern = new RegExp(`/api/collections/${collection}/records(?:\\?|$)`)

  await page.route(pattern, (route) => {
    if (route.request().method() !== 'GET') return fulfill(route, 200, {})
    return fulfill(route, 200, listBody(store, route.request().url()))
  })
}

interface LedgerSeed {
  accounts: Rec[]
  transactions: Rec[]
}

function account(
  id: string,
  name: string,
  type: 'cash' | 'bank' | 'ewallet' | 'credit' | 'investment',
  openingBalance: number,
  options: { currency?: string; creditLimit?: number } = {},
): Rec {
  return {
    id,
    collectionId: 'kaheeta_accounts',
    collectionName: 'kaheeta_accounts',
    user: AUTH_USER,
    name,
    type,
    currency: options.currency ?? 'PHP',
    opening_balance: openingBalance,
    credit_limit: options.creditLimit ?? 0,
    color: '',
    icon: '',
    archived: false,
    sort_order: 0,
    created: ACCOUNT_CREATED,
    updated: ACCOUNT_CREATED,
  }
}

function transaction(
  id: string,
  accountId: string,
  type: 'expense' | 'income' | 'transfer',
  amount: number,
  date: string,
  options: { transferAccount?: string; description?: string } = {},
): Rec {
  return {
    id,
    collectionId: 'kaheeta_transactions',
    collectionName: 'kaheeta_transactions',
    user: AUTH_USER,
    account: accountId,
    transfer_account: options.transferAccount ?? '',
    type,
    amount,
    currency: 'PHP',
    category: '',
    description: options.description ?? id,
    notes: '',
    transaction_date: date,
    source: 'manual',
    client_id: `seed-${id}`,
    legacy_id: '',
    deleted_at: '',
    created: `${date} 00:00:00.000Z`,
    updated: `${date} 00:00:00.000Z`,
  }
}

const SEED_AMOUNTS = {
  salary: 20_000, // ₱200.00 in, to the bank, every month
  groceries: 5_000, // ₱50.00 out of cash, every month
  cardPurchase: 10_000, // ₱100.00 added to the card, three months
  transfer: 25_000, // bank → cash, net-worth neutral
} as const

const CARD_PURCHASE_MONTHS = [5, 11, 16]
const TRANSFER_MONTH = 6

/**
 * Fixed 18-month ledger: three PHP accounts (one credit) plus monthly activity,
 * so the series has 18 points and more than one distinct value.
 */
function seedLedger(options: { usd?: boolean } = {}): LedgerSeed {
  const accounts: Rec[] = [
    account('acc-cash', 'Cash', 'cash', 100_000),
    account('acc-bank', 'Bank', 'bank', 500_000),
    account('acc-card', 'Credit card', 'credit', -50_000, { creditLimit: 200_000 }),
  ]
  const transactions: Rec[] = []

  for (let offset = 0; offset < HISTORY_POINTS; offset += 1) {
    const date = monthDate(offset)
    transactions.push(
      transaction(`tx-salary-${offset}`, 'acc-bank', 'income', SEED_AMOUNTS.salary, date, {
        description: 'Salary',
      }),
      transaction(
        `tx-groceries-${offset}`,
        'acc-cash',
        'expense',
        SEED_AMOUNTS.groceries,
        date,
        { description: 'Groceries' },
      ),
    )

    if (CARD_PURCHASE_MONTHS.includes(offset)) {
      transactions.push(
        transaction(`tx-card-${offset}`, 'acc-card', 'expense', SEED_AMOUNTS.cardPurchase, date, {
          description: 'Card purchase',
        }),
      )
    }

    if (offset === TRANSFER_MONTH) {
      transactions.push(
        transaction('tx-transfer', 'acc-bank', 'transfer', SEED_AMOUNTS.transfer, date, {
          transferAccount: 'acc-cash',
          description: 'Move to cash',
        }),
      )
    }
  }

  if (options.usd) {
    // A second currency, so the page has to render its currency selector.
    accounts.push(account('acc-usd', 'Dollar account', 'bank', 10_000, { currency: 'USD' }))
  }

  return { accounts, transactions }
}

/**
 * Last (current) month figures implied by `seedLedger()`:
 *   cash   100_000 - 18 * 5_000 + 25_000 =   35_000
 *   bank   500_000 + 18 * 20_000 - 25_000 = 835_000
 *   card   -50_000 - 3 * 10_000          = -80_000
 * ⇒ net 790_000, liabilities 80_000, assets 870_000 (assets − liabilities = net).
 */
const FINAL = { assets: 870_000, liabilities: 80_000, net: 790_000 } as const
const USD_OPENING_BALANCE = 10_000

async function mockLedger(page: Page, seed: LedgerSeed): Promise<void> {
  await mockCollection(page, 'kaheeta_accounts', seed.accounts)
  await mockCollection(page, 'kaheeta_transactions', seed.transactions)
}

async function boot(page: Page): Promise<void> {
  await seedAuth(page)
  await stubPocketBase(page)
}

function historyRows(page: Page) {
  return page.locator('[data-testid="net-worth-history-row"]')
}

function breakdown(page: Page) {
  return page.locator('[data-testid="net-worth-breakdown"]')
}

test.describe('insights — net worth history', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')
  test.use({ viewport: { width: 1280, height: 900 } })

  test.beforeEach(async ({ page }) => boot(page))

  test('defaults to 6M and shows the current month net worth in the breakdown', async ({
    page,
  }) => {
    await mockLedger(page, seedLedger())
    await page.goto('/wallet/insights')

    await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible()

    const panel = breakdown(page)
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('Assets')
    await expect(panel).toContainText(money(FINAL.assets))
    await expect(panel).toContainText('Liabilities')
    await expect(panel).toContainText(money(FINAL.liabilities))
    await expect(panel).toContainText(money(FINAL.net))

    // 6M is the default range.
    await expect(page.getByRole('button', { name: '6M', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await expect(page.locator('[data-testid="net-worth-history-table"]')).toBeAttached()
    const rows = historyRows(page)
    await expect(rows).toHaveCount(6)
    await expect(rows.first()).toContainText(
      dayjs().subtract(5, 'month').startOf('month').format('MMMM YYYY'),
    )

    // The accessible table's last row is the snapshot the breakdown shows.
    const lastNetWorth = (await rows.last().locator('td').last().innerText()).trim()
    expect(lastNetWorth).toBe(money(FINAL.net))
    await expect(panel).toContainText(lastNetWorth)
  })

  test('range toggle yields 3, 12, and 18 monthly rows', async ({ page }) => {
    await mockLedger(page, seedLedger())
    await page.goto('/wallet/insights')

    const rows = historyRows(page)
    await expect(rows).toHaveCount(6)

    await page.getByRole('button', { name: '3M', exact: true }).click()
    await expect(rows).toHaveCount(3)

    await page.getByRole('button', { name: '12M', exact: true }).click()
    await expect(rows).toHaveCount(12)

    // "All" spans the whole ledger: one point per month since the account was
    // created (18 months inclusive of the current one).
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await expect(rows).toHaveCount(HISTORY_POINTS)

    // Going back to a finite range trims the same series again.
    await page.getByRole('button', { name: '6M', exact: true }).click()
    await expect(rows).toHaveCount(6)
  })

  test('a single-currency ledger hides the currency selector', async ({ page }) => {
    await mockLedger(page, seedLedger())
    await page.goto('/wallet/insights')

    await expect(historyRows(page)).toHaveCount(6)
    await expect(page.getByRole('combobox', { name: 'Currency' })).toHaveCount(0)
  })

  test('PHP + USD shows the currency selector and switching updates the breakdown', async ({
    page,
  }) => {
    await mockLedger(page, seedLedger({ usd: true }))
    await page.goto('/wallet/insights')

    const panel = breakdown(page)
    const currency = page.getByRole('combobox', { name: 'Currency' })
    await expect(currency).toBeVisible()

    // PHP is the dominant currency, so the breakdown opens in pesos.
    await expect(panel).toContainText(money(FINAL.net))

    await currency.click()
    await page.getByRole('option', { name: 'USD', exact: true }).click()

    await expect(currency).toContainText('USD')
    await expect(panel).toContainText(money(USD_OPENING_BALANCE, 'USD'))
    await expect(panel).not.toContainText(money(FINAL.net))
    // Changing currency re-reads the same monthly buckets.
    await expect(historyRows(page)).toHaveCount(6)
  })

  test('does not overflow horizontally at 360px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await mockLedger(page, seedLedger())
    await page.goto('/wallet/insights')

    await expect(breakdown(page)).toBeVisible()
    await expect(historyRows(page)).toHaveCount(6)

    const overflow = await page.evaluate(() => {
      const doc = document.documentElement
      return doc.scrollWidth - doc.clientWidth
    })
    expect(overflow).toBeLessThanOrEqual(1)
  })

  test('dark mode renders the same breakdown and history table', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('kaheeta:theme', 'dark'))
    await mockLedger(page, seedLedger())
    await page.goto('/wallet/insights')

    await expect(page.locator('html')).toHaveClass(/my-app-dark/)
    await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible()

    const panel = breakdown(page)
    await expect(panel).toBeVisible()
    await expect(panel).toContainText(money(FINAL.net))
    await expect(panel).toContainText(money(FINAL.assets))
    await expect(historyRows(page)).toHaveCount(6)
  })

  test('no accounts shows the empty state with a link to Accounts', async ({ page }) => {
    // No ledger mocks: the default stub returns empty lists for every collection.
    await page.goto('/wallet/insights')

    await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible()
    await expect(page.getByTestId('insights-empty-accounts')).toBeVisible()

    await expect(page.getByRole('link', { name: /go to accounts/i })).toHaveAttribute(
      'href',
      '/wallet/accounts',
    )

    await expect(historyRows(page)).toHaveCount(0)
    await expect(breakdown(page)).toHaveCount(0)
  })
})
