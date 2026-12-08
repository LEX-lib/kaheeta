import { test, expect, type Page, type Route } from '@playwright/test'
import dayjs from 'dayjs'
import { seedAuth, stubPocketBase } from './helpers/pwa'

/**
 * Phase 4 e2e: budgets, forecast, recurring rules, and auto-post idempotency.
 *
 * The backend is a small stateful mock (same approach as `transactions.spec.ts`)
 * so list reads, creates, patches, and deletes round-trip deterministically.
 * `stubPocketBase` stays registered underneath as the catch-all for every other
 * collection (groups, notes, …).
 */

type Rec = Record<string, unknown>

const AUTH_USER = 'e2e_user'
const NOW = '2026-12-08 00:00:00.000Z'
const TODAY = dayjs().format('YYYY-MM-DD')

function dayKey(offset: number): string {
  return dayjs().add(offset, 'day').format('YYYY-MM-DD')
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

interface Seed {
  accounts?: Rec[]
  transactions?: Rec[]
  budgets?: Rec[]
  categories?: Rec[]
  rules?: Rec[]
}

interface Mock {
  transactionPosts: Rec[]
  transactionPatches: Rec[]
  rulePatches: Rec[]
}

function account(
  id: string,
  name: string,
  options: { type?: 'cash' | 'bank' | 'ewallet' | 'credit' | 'investment'; currency?: string; opening?: number } = {},
): Rec {
  return {
    id,
    collectionId: 'kaheeta_accounts',
    collectionName: 'kaheeta_accounts',
    user: AUTH_USER,
    name,
    type: options.type ?? 'cash',
    currency: options.currency ?? 'PHP',
    opening_balance: options.opening ?? 0,
    credit_limit: 0,
    color: '',
    icon: '',
    archived: false,
    sort_order: 0,
    created: NOW,
    updated: NOW,
  }
}

function transaction(overrides: Partial<Rec> = {}): Rec {
  return {
    id: 'tx-seed',
    collectionId: 'kaheeta_transactions',
    collectionName: 'kaheeta_transactions',
    user: AUTH_USER,
    account: 'cash',
    transfer_account: '',
    type: 'expense',
    amount: 0,
    currency: 'PHP',
    category: '',
    description: '',
    notes: '',
    transaction_date: TODAY,
    source: 'manual',
    client_id: 'seed-1',
    legacy_id: '',
    deleted_at: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

function budget(overrides: Partial<Rec> = {}): Rec {
  return {
    id: 'budget-food',
    collectionId: 'kaheeta_budgets',
    collectionName: 'kaheeta_budgets',
    user: AUTH_USER,
    category: 'Food',
    period: 'monthly',
    amount: 100_000,
    currency: 'PHP',
    legacy_id: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

function rule(overrides: Partial<Rec> = {}): Rec {
  return {
    id: 'r1',
    collectionId: 'kaheeta_recurring_transactions',
    collectionName: 'kaheeta_recurring_transactions',
    user: AUTH_USER,
    account: 'cash',
    transfer_account: '',
    type: 'expense',
    amount: 50_000,
    currency: 'PHP',
    category: 'Rent',
    description: 'Rent',
    notes: '',
    frequency: 'monthly',
    interval: 1,
    next_date: dayKey(5),
    end_date: '',
    active: true,
    last_posted_date: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

/** Register a stateful CRUD mock for one collection. */
async function mockCollection(
  page: Page,
  collection: string,
  store: Rec[],
  hooks: {
    onCreate?: (body: Rec, created: Rec) => void
    onUpdate?: (body: Rec, updated: Rec) => void
    failUpdate?: boolean
  } = {},
): Promise<void> {
  const pattern = new RegExp(
    `/api/collections/${collection}/records(?:/([a-z0-9-]+))?(?:\\?|$)`,
  )

  await page.route(pattern, async (route) => {
    const request = route.request()
    const url = request.url()
    const match = url.match(pattern)
    const id = match?.[1]
    const method = request.method()

    if (!id && method === 'GET') {
      return fulfill(route, 200, listBody(store, url))
    }

    if (!id && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      // Mirror the real createRule: every kaheeta record is user-scoped, so a
      // body without `user` is rejected by PocketBase. Keeping this strict is
      // what makes the auto-post payload regression visible.
      if (!body.user) {
        return fulfill(route, 400, {
          data: { user: { code: 'validation_required', message: 'Missing required value.' } },
        })
      }
      const created: Rec = {
        ...body,
        id: `${collection.slice(8, 12)}-${store.length + 1}`,
        created: NOW,
        updated: NOW,
      }
      store.push(created)
      hooks.onCreate?.(body, created)
      return fulfill(route, 200, created)
    }

    if (id && method === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      const index = store.findIndex((item) => item.id === id)
      if (index === -1) return fulfill(route, 404, { message: 'Not found' })
      const updated: Rec = { ...store[index], ...body, updated: NOW }
      hooks.onUpdate?.(body, updated)
      if (hooks.failUpdate) return fulfill(route, 400, { message: 'Simulated failure' })
      store[index] = updated
      return fulfill(route, 200, updated)
    }

    if (id && method === 'DELETE') {
      const index = store.findIndex((item) => item.id === id)
      if (index !== -1) store.splice(index, 1)
      return fulfill(route, 200, {})
    }

    return fulfill(route, 200, {})
  })
}

async function mockFinance(
  page: Page,
  seed: Seed = {},
  options: { failRulePatches?: boolean } = {},
): Promise<Mock> {
  const accounts = seed.accounts ?? [account('cash', 'Cash', { opening: 100_000 })]
  const transactions = seed.transactions ?? []
  const budgets = seed.budgets ?? []
  const categories = seed.categories ?? []
  const rules = seed.rules ?? []

  const mock: Mock = { transactionPosts: [], transactionPatches: [], rulePatches: [] }

  await mockCollection(page, 'kaheeta_accounts', accounts)
  await mockCollection(page, 'kaheeta_categories', categories)
  await mockCollection(page, 'kaheeta_budgets', budgets)
  await mockCollection(page, 'kaheeta_transactions', transactions, {
    onCreate: (body) => mock.transactionPosts.push(body),
    onUpdate: (body) => mock.transactionPatches.push(body),
  })
  await mockCollection(page, 'kaheeta_recurring_transactions', rules, {
    onUpdate: (body) => mock.rulePatches.push(body),
    failUpdate: options.failRulePatches ?? false,
  })

  return mock
}

async function boot(page: Page): Promise<void> {
  await seedAuth(page)
  await stubPocketBase(page)
}

test.describe('budgets and forecast', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')
  test.use({ viewport: { width: 1280, height: 900 } })

  test.beforeEach(async ({ page }) => boot(page))

  test('budgets list live progress and can be created', async ({ page }) => {
    await mockFinance(page, {
      budgets: [budget()],
      transactions: [
        transaction({ id: 'tx-food', category: 'Food', amount: 85_000 }),
      ],
    })

    await page.goto('/wallet/budgets')
    await expect(page.getByRole('heading', { name: 'Budgets', level: 1 })).toBeVisible()

    const card = page.locator('article.budget-card', { hasText: 'Food' })
    await expect(card).toContainText(/850\.00/)
    await expect(card).toContainText(/1,000\.00/)
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '85')

    await page.getByRole('button', { name: 'Add budget' }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.locator('#budget-category').fill('Travel')
    await dialog.locator('#budget-amount').fill('500')
    await dialog.getByRole('button', { name: 'Add budget', exact: true }).click()

    await expect(page.locator('article.budget-card', { hasText: 'Travel' })).toBeVisible()
  })

  test('an over-budget category is flagged', async ({ page }) => {
    await mockFinance(page, {
      budgets: [budget()],
      transactions: [
        transaction({ id: 'tx-food', category: 'Food', amount: 120_000 }),
      ],
    })

    await page.goto('/wallet/budgets')

    const card = page.locator('article.budget-card', { hasText: 'Food' })
    await expect(card).toHaveClass(/is-over/)
    await expect(card).toContainText(/Over by/)
    await expect(card).toContainText('120%')
    // aria-valuenow is clamped to the scale max; the real percentage is visible.
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  })

  test('forecast renders upcoming bills, safe-to-spend, and the horizon switch', async ({
    page,
  }) => {
    await mockFinance(page, {
      accounts: [account('cash', 'Cash', { opening: 200_000 })],
      rules: [rule({ id: 'r1', description: 'Rent', next_date: dayKey(5) })],
    })

    await page.goto('/wallet/forecast')
    await expect(page.getByRole('heading', { name: 'Forecast', level: 1 })).toBeVisible()

    await expect(page.locator('.forecast-stat', { hasText: 'Safe to spend' })).toBeVisible()
    await expect(page.locator('.forecast-stat', { hasText: 'Lowest projected' })).toBeVisible()
    await expect(page.getByText('Rent', { exact: true }).first()).toBeVisible()

    const rows = page.locator('.forecast-chart table tbody tr')
    await expect(rows).toHaveCount(31)

    await page.getByRole('button', { name: '90d', exact: true }).click()
    await expect(rows).toHaveCount(91)
  })

  test('mixed-currency accounts are excluded from the projection with a label', async ({
    page,
  }) => {
    await mockFinance(page, {
      accounts: [
        account('cash', 'Cash', { opening: 100_000 }),
        account('usd', 'Dollar', { currency: 'USD', opening: 10_000 }),
      ],
      rules: [rule({ id: 'r1', description: 'Rent' })],
    })

    await page.goto('/wallet/forecast')

    await expect(page.locator('.forecast-notice')).toContainText('Excluded: USD')
  })

  test('no accounts shows the forecast empty state', async ({ page }) => {
    await mockFinance(page, { accounts: [] })

    await page.goto('/wallet/forecast')

    await expect(
      page.getByText('Add accounts and recurring items to see a forecast', { exact: true }),
    ).toBeVisible()
  })

  test('a due recurring rule posts exactly once across a reload', async ({ page }) => {
    // The rule PATCH is forced to fail, so `next_date` stays in the past and a
    // second session finds the same occurrence due again. That is what exercises
    // the unique client-id guard rather than the "already advanced" happy path.
    const mock = await mockFinance(
      page,
      {
        accounts: [account('cash', 'Cash', { opening: 100_000 })],
        rules: [
          rule({
            id: 'r1',
            description: 'Rent',
            amount: 50_000,
            next_date: dayKey(-2),
          }),
        ],
      },
      { failRulePatches: true },
    )

    await page.goto('/wallet')
    await expect.poll(() => mock.transactionPosts.length).toBe(1)

    expect(mock.transactionPosts[0]?.client_id).toBe(`recurring-r1-${dayKey(-2)}`)
    expect(mock.transactionPosts[0]?.source).toBe('recurring')
    await expect.poll(() => mock.rulePatches.length).toBeGreaterThanOrEqual(1)

    await page.reload()
    await expect(page.locator('.overview-greeting')).toBeVisible()
    await expect.poll(() => mock.rulePatches.length).toBeGreaterThanOrEqual(2)
    // The occurrence is still due, but its client id already exists.
    expect(mock.transactionPosts.length).toBe(1)
  })
})
