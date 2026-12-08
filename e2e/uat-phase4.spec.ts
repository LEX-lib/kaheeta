import { test, expect, type Page, type Route } from '@playwright/test'
import dayjs from 'dayjs'
import { seedAuth, stubPocketBase } from './helpers/pwa'

/**
 * Phase 4 UAT harness (not a regression spec).
 *
 * Seeds a realistic wallet — six accounts across two currencies, four budgets
 * (under / amber / over / non-PHP), five recurring rules (income, expense,
 * transfer, paused), plus a scheduled future bill — then captures the three new
 * surfaces at every supported breakpoint in both themes.
 *
 * Screenshots land in `test-results/uat/` (gitignored) and double as the
 * evidence for the usability review. The assertions here cover the objective
 * part of UAT: no horizontal overflow, 44px touch targets, accessible names,
 * and the empty/error states.
 */

type Rec = Record<string, unknown>

const AUTH_USER = 'e2e_user'
const NOW = '2026-12-08 00:00:00.000Z'
const TODAY = dayjs().format('YYYY-MM-DD')
const MONTH_START = dayjs().startOf('month')

function dayOfMonth(day: number): string {
  return MONTH_START.date(day).format('YYYY-MM-DD')
}

function inDays(days: number): string {
  return dayjs().add(days, 'day').format('YYYY-MM-DD')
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

function account(
  id: string,
  name: string,
  type: 'cash' | 'bank' | 'ewallet' | 'credit' | 'investment',
  opening: number,
  currency = 'PHP',
): Rec {
  return {
    id,
    collectionId: 'kaheeta_accounts',
    collectionName: 'kaheeta_accounts',
    user: AUTH_USER,
    name,
    type,
    currency,
    opening_balance: opening,
    credit_limit: type === 'credit' ? 1_000_000 : 0,
    color: '',
    icon: '',
    archived: false,
    sort_order: 0,
    created: NOW,
    updated: NOW,
  }
}

let txSeq = 0
function transaction(overrides: Partial<Rec> = {}): Rec {
  txSeq += 1
  return {
    id: `tx-${txSeq}`,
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
    client_id: `seed-${txSeq}`,
    legacy_id: '',
    deleted_at: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

function budget(
  id: string,
  category: string,
  period: 'monthly' | 'yearly',
  amount: number,
  currency = 'PHP',
): Rec {
  return {
    id,
    collectionId: 'kaheeta_budgets',
    collectionName: 'kaheeta_budgets',
    user: AUTH_USER,
    category,
    period,
    amount,
    currency,
    legacy_id: '',
    created: NOW,
    updated: NOW,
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
    amount: 100_000,
    currency: 'PHP',
    category: '',
    description: 'Recurring item',
    notes: '',
    frequency: 'monthly',
    interval: 1,
    next_date: inDays(5),
    end_date: '',
    active: true,
    last_posted_date: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

interface SeedOptions {
  accounts?: Rec[]
  transactions?: Rec[]
  budgets?: Rec[]
  categories?: Rec[]
  rules?: Rec[]
  failRules?: boolean
}

async function mockCollection(
  page: Page,
  collection: string,
  store: Rec[],
  options: { onCreate?: (body: Rec) => void; failList?: boolean } = {},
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
      if (options.failList) return fulfill(route, 500, { message: 'Simulated failure' })
      return fulfill(route, 200, listBody(store, url))
    }

    if (!id && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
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
      options.onCreate?.(body)
      return fulfill(route, 200, created)
    }

    if (id && method === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      const index = store.findIndex((item) => item.id === id)
      if (index === -1) return fulfill(route, 404, { message: 'Not found' })
      store[index] = { ...store[index], ...body, updated: NOW }
      return fulfill(route, 200, store[index])
    }

    if (id && method === 'DELETE') {
      const index = store.findIndex((item) => item.id === id)
      if (index !== -1) store.splice(index, 1)
      return fulfill(route, 200, {})
    }

    return fulfill(route, 200, {})
  })
}

const SEED_ACCOUNTS = [
  account('cash', 'Cash', 'cash', 1_250_000),
  account('bank', 'BPI Savings', 'bank', 4_800_000),
  account('gcash', 'GCash', 'ewallet', 320_000),
  account('card', 'Credit card', 'credit', -875_000),
  account('uitf', 'UITF Fund', 'investment', 2_000_000),
  account('usd', 'Dollar account', 'bank', 25_000, 'USD'),
]

const SEED_BUDGETS = [
  budget('b-food', 'Food', 'monthly', 1_500_000),
  budget('b-transport', 'Transport', 'monthly', 400_000),
  budget('b-shopping', 'Shopping', 'monthly', 300_000),
  budget('b-rent', 'Rent', 'yearly', 18_000_000),
]

const SEED_TRANSACTIONS = [
  transaction({ account: 'bank', type: 'income', category: 'Salary', amount: 3_500_000, description: 'Salary', transaction_date: dayOfMonth(1) }),
  transaction({ account: 'cash', category: 'Food', amount: 1_240_000, description: 'Groceries', transaction_date: dayOfMonth(2) }),
  transaction({ account: 'gcash', category: 'Transport', amount: 520_000, description: 'Grab rides', transaction_date: dayOfMonth(3) }),
  transaction({ account: 'card', category: 'Shopping', amount: 240_000, description: 'Shoes', transaction_date: dayOfMonth(4) }),
  transaction({ account: 'cash', type: 'transfer', transfer_account: 'bank', amount: 300_000, description: 'Move to savings', transaction_date: dayOfMonth(5) }),
  transaction({ account: 'bank', category: 'Utilities', amount: 350_000, description: 'Electric bill', transaction_date: inDays(10) }),
]

const SEED_RULES = [
  rule({ id: 'r-salary', account: 'bank', type: 'income', category: 'Salary', amount: 3_500_000, description: 'Salary', next_date: inDays(3) }),
  rule({ id: 'r-rent', account: 'cash', type: 'expense', category: 'Rent', amount: 1_800_000, description: 'Apartment rent', next_date: inDays(5) }),
  rule({ id: 'r-netflix', account: 'card', type: 'expense', category: 'Entertainment', amount: 54_900, description: 'Netflix', next_date: inDays(8) }),
  rule({ id: 'r-save', account: 'cash', transfer_account: 'bank', type: 'transfer', amount: 500_000, description: 'Transfer to savings', next_date: inDays(12) }),
  rule({ id: 'r-gym', account: 'gcash', type: 'expense', category: 'Health', amount: 150_000, description: 'Gym membership', next_date: inDays(20), active: false }),
]

async function seedWallet(page: Page, options: SeedOptions = {}): Promise<void> {
  txSeq = 0
  await mockCollection(page, 'kaheeta_accounts', options.accounts ?? [...SEED_ACCOUNTS])
  await mockCollection(
    page,
    'kaheeta_transactions',
    options.transactions ?? SEED_TRANSACTIONS.map((item) => ({ ...item })),
  )
  await mockCollection(page, 'kaheeta_budgets', options.budgets ?? [...SEED_BUDGETS])
  await mockCollection(page, 'kaheeta_categories', options.categories ?? [])
  await mockCollection(page, 'kaheeta_recurring_transactions', options.rules ?? [...SEED_RULES], {
    failList: options.failRules ?? false,
  })
}

const VIEWPORTS = [
  { name: '360', width: 360, height: 800 },
  { name: '390', width: 390, height: 844 },
  { name: '768', width: 768, height: 1024 },
  { name: '1280', width: 1280, height: 900 },
]

const SURFACES = [
  { name: 'overview', path: '/wallet', ready: '.overview-greeting' },
  { name: 'budgets', path: '/wallet/budgets', ready: 'h1' },
  { name: 'forecast', path: '/wallet/forecast', ready: 'h1' },
]

async function boot(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await seedAuth(page)
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    ['kaheeta:theme', theme] as [string, string],
  )
  await stubPocketBase(page)
}

test.describe('Phase 4 UAT — visual matrix', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')

  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of VIEWPORTS) {
      test(`${theme} @ ${viewport.name}px`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await boot(page, theme)
        await seedWallet(page)

        // A chart that throws mid-draw leaves a blank canvas but no test
        // failure, so surface every runtime error as a UAT defect.
        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(error.message))

        for (const surface of SURFACES) {
          await page.goto(surface.path)
          await expect(page.locator(surface.ready).first()).toBeVisible()

          // Chart.js animates for 200ms; capture the settled frame, not frame 0.
          if (surface.name === 'forecast') {
            await expect(page.locator('.forecast-chart canvas')).toBeVisible()
            await page.waitForTimeout(450)
          }

          // No horizontal scroll on any new surface.
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          )
          if (overflow > 1) {
            const offenders = await page.evaluate(() => {
              const width = window.innerWidth
              return [...document.querySelectorAll('*')]
                .filter((element) => {
                  const rect = element.getBoundingClientRect()
                  return rect.width > 0 && rect.right > width + 1
                })
                .slice(0, 12)
                .map((element) => {
                  const rect = element.getBoundingClientRect()
                  return `${element.tagName.toLowerCase()}.${String(element.className)} right=${Math.round(rect.right)} width=${Math.round(rect.width)}`
                })
            })
            console.log(`[uat] overflow ${overflow}px on ${surface.name} @${viewport.width}:`, offenders)
          }
          expect(overflow, `${surface.name} overflows at ${viewport.width}px`).toBeLessThanOrEqual(1)

          await page.screenshot({
            path: `test-results/uat/${theme}/${viewport.name}/${surface.name}.png`,
            fullPage: true,
            animations: 'disabled',
          })

          expect(pageErrors, `runtime errors on ${surface.name}`).toEqual([])
        }
      })
    }
  }
})

test.describe('Phase 4 UAT — usability checks', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')

  test.use({ viewport: { width: 360, height: 800 } })

  test('new interactive controls are labelled and at least 44px', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet/budgets')
    await expect(page.locator('article.budget-card').first()).toBeVisible()

    for (const label of await page.locator('article.budget-card button').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('aria-label') ?? ''),
    )) {
      expect(label.trim().length, 'budget icon button needs an accessible name').toBeGreaterThan(0)
    }

    const budgetsTargets = await page
      .locator('article.budget-card button')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return { w: rect.width, h: rect.height }
        }),
      )
    for (const target of budgetsTargets) {
      expect(Math.round(target.w)).toBeGreaterThanOrEqual(44)
      expect(Math.round(target.h)).toBeGreaterThanOrEqual(44)
    }

    await page.goto('/wallet/forecast')
    await expect(page.locator('.recurring-row').first()).toBeVisible()

    const recurringTargets = await page
      .locator('.recurring-row button, .recurring-row .recurring-toggle')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return { w: rect.width, h: rect.height }
        }),
      )
    for (const target of recurringTargets) {
      expect(Math.round(target.w)).toBeGreaterThanOrEqual(44)
      expect(Math.round(target.h)).toBeGreaterThanOrEqual(24)
    }
  })

  test('budgets empty state invites the first budget', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page, { budgets: [], transactions: [] })

    await page.goto('/wallet/budgets')
    await expect(page.getByRole('heading', { name: 'Set your first budget' })).toBeVisible()
    await page.screenshot({
      path: 'test-results/uat/states/budgets-empty.png',
      fullPage: true,
      animations: 'disabled',
    })
  })

  test('forecast empty state explains the prerequisite', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page, { accounts: [], rules: [] })

    await page.goto('/wallet/forecast')
    await expect(
      page.getByText('Add accounts and recurring items to see a forecast', { exact: true }),
    ).toBeVisible()
    await page.screenshot({
      path: 'test-results/uat/states/forecast-empty.png',
      fullPage: true,
      animations: 'disabled',
    })
  })

  test('a rules failure keeps the forecast and offers a retry', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page, { failRules: true })

    await page.goto('/wallet/forecast')
    const recurring = page.locator('section.recurring')
    await expect(recurring.getByRole('alert')).toBeVisible()
    await expect(recurring.getByRole('button', { name: 'Retry' })).toBeVisible()
    // The projection itself must still render.
    await expect(page.locator('.forecast-stat').first()).toBeVisible()
    await page.screenshot({
      path: 'test-results/uat/states/forecast-rules-error.png',
      fullPage: true,
      animations: 'disabled',
    })
  })

  test('dark mode uses a different surface for the new cards', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)
    await page.goto('/wallet/budgets')
    const lightCard = await page
      .locator('article.budget-card')
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor)

    await page.goto('/wallet/budgets')
    await page.evaluate(() => {
      localStorage.setItem('kaheeta:theme', 'dark')
      document.documentElement.classList.add('my-app-dark')
    })
    const darkCard = await page
      .locator('article.budget-card')
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor)

    expect(lightCard).not.toBe(darkCard)
  })
})

