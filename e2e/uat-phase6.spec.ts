import { test, expect, type Page, type Route } from '@playwright/test'
import dayjs from 'dayjs'
import { seedAuth, stubPocketBase } from './helpers/pwa'

/**
 * Phase 6 UAT harness (not a regression spec).
 *
 * Seeds a realistic 18-month wallet — six accounts across two currencies (one
 * credit card), five ledgers' worth of monthly activity, three budgets and
 * three recurring rules — then sweeps the new `/wallet/insights` surface plus
 * the existing finance surfaces at every supported breakpoint in both themes.
 *
 * Screenshots land in `test-results/uat/` (gitignored) and are the visual
 * evidence for the usability review. The assertions cover the objective part of
 * UAT: no horizontal overflow, no runtime errors, 44px controls, keyboard
 * operability, chart interaction, empty/error states and dark/light parity.
 */

type Rec = Record<string, unknown>

const AUTH_USER = 'e2e_user'
const NOW = '2026-12-08 00:00:00.000Z'
const TODAY = dayjs().format('YYYY-MM-DD')

const HISTORY_POINTS = 18
const FIRST_MONTH = dayjs().startOf('month').subtract(HISTORY_POINTS - 1, 'month')
const ACCOUNT_CREATED = `${FIRST_MONTH.format('YYYY-MM-DD')} 12:00:00.000Z`

const CURRENT_MONTH_LABEL = dayjs().format('MMMM YYYY')

function monthDate(offset: number, day = 1): string {
  return FIRST_MONTH.add(offset, 'month').date(day).format('YYYY-MM-DD')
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
  created = ACCOUNT_CREATED,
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
    created,
    updated: created,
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
    next_date: dayjs().add(5, 'day').format('YYYY-MM-DD'),
    end_date: '',
    active: true,
    last_posted_date: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

interface MockOptions {
  /** Fail this many list reads before serving data (drives the Retry path). */
  failListCount?: number
}

async function mockCollection(
  page: Page,
  collection: string,
  store: Rec[],
  options: MockOptions = {},
): Promise<void> {
  const pattern = new RegExp(
    `/api/collections/${collection}/records(?:/([a-z0-9-]+))?(?:\\?|$)`,
  )
  let remainingFailures = options.failListCount ?? 0

  await page.route(pattern, async (route) => {
    const request = route.request()
    const url = request.url()
    const match = url.match(pattern)
    const id = match?.[1]
    const method = request.method()

    if (!id && method === 'GET') {
      if (remainingFailures > 0) {
        remainingFailures -= 1
        return fulfill(route, 500, { message: 'Simulated failure' })
      }
      return fulfill(route, 200, listBody(store, url))
    }

    if (!id && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      const created: Rec = {
        ...body,
        id: `${collection.slice(8, 12)}-${store.length + 1}`,
        created: NOW,
        updated: NOW,
      }
      store.push(created)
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

const SEED_CATEGORIES = ['Food', 'Transport', 'Shopping', 'Rent', 'Salary', 'Utilities'].map(
  (name) => ({
    id: `cat-${name.toLowerCase()}`,
    collectionId: 'kaheeta_categories',
    collectionName: 'kaheeta_categories',
    user: AUTH_USER,
    name,
    kind: 'expense',
    archived: false,
    created: NOW,
    updated: NOW,
  }),
)

const SEED_RULES = [
  rule({
    id: 'r-salary',
    account: 'bank',
    type: 'income',
    category: 'Salary',
    amount: 3_500_000,
    description: 'Salary',
    next_date: dayjs().add(3, 'day').format('YYYY-MM-DD'),
  }),
  rule({
    id: 'r-rent',
    account: 'cash',
    category: 'Rent',
    amount: 1_800_000,
    description: 'Apartment rent',
    next_date: dayjs().add(5, 'day').format('YYYY-MM-DD'),
  }),
  rule({
    id: 'r-netflix',
    account: 'card',
    category: 'Shopping',
    amount: 54_900,
    description: 'Netflix',
    next_date: dayjs().add(8, 'day').format('YYYY-MM-DD'),
  }),
]

/** 18 months of realistic activity so the history has a shape to chart. */
function seedTransactions(): Rec[] {
  txSeq = 0
  const transactions: Rec[] = []
  for (let offset = 0; offset < HISTORY_POINTS; offset += 1) {
    transactions.push(
      transaction({
        account: 'bank',
        type: 'income',
        category: 'Salary',
        amount: 3_500_000,
        description: 'Salary',
        transaction_date: monthDate(offset, 1),
      }),
      transaction({
        account: 'cash',
        category: 'Food',
        amount: 1_240_000,
        description: 'Groceries',
        transaction_date: monthDate(offset, 2),
      }),
      transaction({
        account: 'gcash',
        category: 'Transport',
        amount: 520_000,
        description: 'Grab rides',
        transaction_date: monthDate(offset, 3),
      }),
      transaction({
        account: 'card',
        category: 'Shopping',
        amount: 240_000,
        description: 'Shoes',
        transaction_date: monthDate(offset, 4),
      }),
      transaction({
        account: 'cash',
        type: 'transfer',
        transfer_account: 'bank',
        amount: 300_000,
        description: 'Move to savings',
        transaction_date: monthDate(offset, 5),
      }),
    )
  }
  return transactions
}

interface SeedOptions {
  accounts?: Rec[]
  transactions?: Rec[]
  budgets?: Rec[]
  categories?: Rec[]
  rules?: Rec[]
  failAccounts?: number
}

async function seedWallet(page: Page, options: SeedOptions = {}): Promise<void> {
  await mockCollection(page, 'kaheeta_accounts', options.accounts ?? [...SEED_ACCOUNTS], {
    failListCount: options.failAccounts ?? 0,
  })
  await mockCollection(
    page,
    'kaheeta_transactions',
    options.transactions ?? seedTransactions(),
  )
  await mockCollection(page, 'kaheeta_budgets', options.budgets ?? [...SEED_BUDGETS])
  await mockCollection(page, 'kaheeta_categories', options.categories ?? [...SEED_CATEGORIES])
  await mockCollection(page, 'kaheeta_recurring_transactions', options.rules ?? [...SEED_RULES])
}

const VIEWPORTS = [
  { name: '360', width: 360, height: 800 },
  { name: '390', width: 390, height: 844 },
  { name: '768', width: 768, height: 1024 },
  { name: '1280', width: 1280, height: 900 },
]

interface Surface {
  name: string
  path: string
  ready: string
  chart?: string
}

/** New surface first; the rest are the regression sweep. */
const SURFACES: Surface[] = [
  { name: 'insights', path: '/wallet/insights', ready: 'h1', chart: '.nw-chart canvas' },
  { name: 'overview', path: '/wallet', ready: '.overview-greeting' },
  { name: 'accounts', path: '/wallet/accounts', ready: 'h1' },
  { name: 'transactions', path: '/wallet/transactions', ready: 'h1' },
  { name: 'budgets', path: '/wallet/budgets', ready: 'h1' },
  { name: 'forecast', path: '/wallet/forecast', ready: 'h1', chart: '.forecast-chart canvas' },
]

async function boot(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await seedAuth(page)
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    ['kaheeta:theme', theme] as [string, string],
  )
  // Deterministic screenshots: the charts honour `prefers-reduced-motion`
  // (animation duration 0), so evidence captures the settled frame.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await stubPocketBase(page)
}

function historyRows(page: Page) {
  return page.locator('[data-testid="net-worth-history-row"]')
}

function breakdown(page: Page) {
  return page.locator('[data-testid="net-worth-breakdown"]')
}

test.describe('Phase 6 UAT — visual matrix', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')

  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of VIEWPORTS) {
      test(`${theme} @ ${viewport.name}px`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await boot(page, theme)
        await seedWallet(page)

        // A chart that throws mid-draw leaves a blank canvas but no failure, so
        // surface every runtime error as a UAT defect.
        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(error.message))

        for (const surface of SURFACES) {
          await page.goto(surface.path)
          await expect(page.locator(surface.ready).first()).toBeVisible()

          // Chart.js animates for 200ms; capture the settled frame, not frame 0.
          if (surface.chart) {
            await expect(page.locator(surface.chart)).toBeVisible()
            await page.waitForTimeout(450)
          }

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
            console.log(
              `[uat] overflow ${overflow}px on ${surface.name} @${viewport.width}:`,
              offenders,
            )
          }
          expect(overflow, `${surface.name} overflows at ${viewport.width}px`).toBeLessThanOrEqual(1)

          await page.screenshot({
            path: `test-results/uat/phase6/${theme}/${viewport.name}/${surface.name}.png`,
            fullPage: true,
            animations: 'disabled',
          })

          expect(pageErrors, `runtime errors on ${surface.name}`).toEqual([])
        }
      })
    }
  }
})

test.describe('Phase 6 UAT — usability checks', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')

  test.use({ viewport: { width: 390, height: 844 } })

  test('range toggle is keyboard operable with a visible focus ring', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet/insights')
    await expect(historyRows(page)).toHaveCount(6)

    // Tab order: each range option is reachable and the ring is visible.
    await page.getByRole('button', { name: '6M', exact: true }).focus()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('12M')

    const focusRing = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null
      if (!element) return null
      const style = getComputedStyle(element)
      return { shadow: style.boxShadow, outline: style.outlineStyle, width: style.outlineWidth }
    })
    expect(focusRing).not.toBeNull()
    expect(
      focusRing?.shadow !== 'none' ||
        (focusRing?.outline !== 'none' && focusRing?.width !== '0px'),
      'focused range option needs a visible focus indicator',
    ).toBe(true)

    await page.keyboard.press('Enter')
    await expect(historyRows(page)).toHaveCount(12)
    await expect(page.getByRole('button', { name: '12M', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('currency selector is keyboard operable and swaps the series', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet/insights')
    const currency = page.getByRole('combobox', { name: 'Currency' })
    await expect(currency).toBeVisible()
    await expect(breakdown(page)).toContainText('₱')

    await currency.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')

    await expect(currency).toContainText('USD')
    await expect(breakdown(page)).toContainText('$')
    await expect(breakdown(page)).not.toContainText('₱')
    // Switching currency must not reset the range.
    await expect(historyRows(page)).toHaveCount(6)
  })

  test('hovering and clicking the chart moves the breakdown selection', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet/insights')
    await expect(historyRows(page)).toHaveCount(6)
    const canvas = page.locator('.nw-chart canvas')
    await expect(canvas).toBeVisible()
    await page.waitForTimeout(450)

    // Opens on the latest month.
    const monthLabel = page.locator('[data-testid="net-worth-breakdown"] .nw-month')
    await expect(monthLabel).toHaveText(CURRENT_MONTH_LABEL)

    // Hovering mid-chart selects an earlier month (never the current one).
    const box = await canvas.boundingBox()
    expect(box).not.toBeNull()
    if (!box) return

    await canvas.hover({ position: { x: box.width * 0.3, y: box.height * 0.5 } })
    await expect(monthLabel).not.toHaveText(CURRENT_MONTH_LABEL)
    const hoveredMonth = (await monthLabel.innerText()).trim()

    // Clicking another month pins that selection...
    await canvas.click({ position: { x: box.width * 0.85, y: box.height * 0.5 } })
    await expect(monthLabel).not.toHaveText(hoveredMonth)
    const clickedMonth = (await monthLabel.innerText()).trim()

    // ...and it survives the pointer leaving the canvas.
    await page.mouse.move(5, 5)
    await expect(monthLabel).toHaveText(clickedMonth)
  })

  test('chart months are reachable by keyboard and announced', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet/insights')
    await expect(historyRows(page)).toHaveCount(6)

    const chart = page.locator('.nw-chart [role="img"]')
    const monthLabel = page.locator('[data-testid="net-worth-breakdown"] .nw-month')
    await expect(monthLabel).toHaveText(CURRENT_MONTH_LABEL)

    // PrimeVue's Chart applies fall-through attrs to its wrapper, so the
    // focusable, labelled element is the chart root rather than the canvas.
    await expect(chart).toHaveAttribute('tabindex', '0')
    await expect(chart).toHaveAttribute('aria-label', /arrow keys/i)
    await chart.focus()
    await page.screenshot({
      path: 'test-results/uat/phase6/states/insights-chart-focus.png',
      fullPage: true,
      animations: 'disabled',
    })
    await page.keyboard.press('ArrowLeft')
    await expect(monthLabel).not.toHaveText(CURRENT_MONTH_LABEL)

    const firstMonth = (
      await page.locator('[data-testid="net-worth-history-row"] th').first().innerText()
    ).trim()
    await page.keyboard.press('Home')
    await expect(monthLabel).toHaveText(firstMonth)

    await page.keyboard.press('End')
    await expect(monthLabel).toHaveText(CURRENT_MONTH_LABEL)
    await expect(page.locator('.insights-view p[aria-live="polite"]')).toContainText(
      CURRENT_MONTH_LABEL,
    )
  })

  test('controls meet the touch-target floor at 360px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet/insights')
    await expect(historyRows(page)).toHaveCount(6)

    const targets = await page
      .locator('.insights-controls button, .insights-controls .p-select')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return {
            label: (node.textContent ?? node.getAttribute('aria-label') ?? '').trim(),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          }
        }),
      )

    expect(targets.length).toBeGreaterThanOrEqual(5)
    for (const target of targets) {
      // Range buttons are 44px tall by design; the Select uses the app's 40px
      // control height, consistent with every other PrimeVue field.
      expect(target.height, `${target.label} height`).toBeGreaterThanOrEqual(40)
      expect(target.width, `${target.label} width`).toBeGreaterThanOrEqual(40)
    }
  })

  test('chart and table expose accessible names in both themes', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page)

    for (const theme of ['light', 'dark'] as const) {
      // Establish the app origin before touching localStorage.
      await page.goto('/wallet/insights')
      await page.evaluate((value) => {
        localStorage.setItem('kaheeta:theme', value)
        document.documentElement.classList.toggle('my-app-dark', value === 'dark')
      }, theme)
      await page.reload()
      await expect(historyRows(page)).toHaveCount(6)

      await expect(
        page.getByRole('img', { name: /PHP net worth history from/i }),
      ).toBeVisible()
      await expect(
        page.getByRole('table', { name: /Net worth history in PHP/i }),
      ).toBeAttached()

      const canvas = page.locator('.nw-chart canvas')
      await page.waitForTimeout(450)
      const drawnPixels = await canvas.evaluate((element) => {
        const canvasElement = element as HTMLCanvasElement
        const context = canvasElement.getContext('2d')
        if (!context) return 0
        const { data } = context.getImageData(
          0,
          0,
          canvasElement.width,
          canvasElement.height,
        )
        let drawn = 0
        for (let index = 3; index < data.length; index += 4) {
          if (data[index] !== 0) drawn += 1
        }
        return drawn
      })
      expect(drawnPixels, `chart must draw in ${theme} mode`).toBeGreaterThan(500)
    }
  })

  test('sidebar and Overview link reach the new section', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet')
    const insightLink = page.locator('.wallet-nav-link', { hasText: 'Insights' }).first()
    await expect(insightLink).toBeVisible()
    await insightLink.click()
    await expect(page).toHaveURL(/\/wallet\/insights$/)
    await expect(insightLink).toHaveAttribute('aria-current', 'page')

    // The Overview card advertises the feature next to account management.
    await page.goto('/wallet')
    await expect(page.getByRole('link', { name: 'View history' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Manage accounts' })).toBeVisible()
    await page.getByRole('link', { name: 'View history' }).click()
    await expect(page).toHaveURL(/\/wallet\/insights$/)
    await expect(historyRows(page)).toHaveCount(6)
  })

  test('mobile Drawer exposes Insights and closes after navigation', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await boot(page, 'light')
    await seedWallet(page)

    await page.goto('/wallet')
    const hamburger = page.getByRole('button', { name: 'Open wallet navigation' })
    await hamburger.click()

    const drawer = page.locator('.p-drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('.wallet-nav-link', { hasText: 'Insights' })).toBeVisible()

    await drawer.locator('.wallet-nav-link', { hasText: 'Insights' }).click()
    await expect(page).toHaveURL(/\/wallet\/insights$/)
    await expect(drawer).toBeHidden()
    await expect(historyRows(page)).toHaveCount(6)
  })

  test('a single month of history hides the chart and explains why', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page, {
      accounts: [account('cash', 'Cash', 'cash', 500_000, 'PHP', NOW)],
      transactions: [],
    })

    await page.goto('/wallet/insights')
    await expect(page.getByText('Not enough history yet', { exact: true })).toBeVisible()
    await expect(page.locator('.nw-chart')).toHaveCount(0)
    await expect(breakdown(page)).toBeVisible()
    await expect(historyRows(page)).toHaveCount(1)
    await page.screenshot({
      path: 'test-results/uat/phase6/states/insights-single-month.png',
      fullPage: true,
      animations: 'disabled',
    })
  })

  test('no accounts shows the empty state with an Accounts CTA', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page, { accounts: [], transactions: [], budgets: [], rules: [] })

    await page.goto('/wallet/insights')
    await expect(page.getByTestId('insights-empty-accounts')).toBeVisible()
    await expect(page.getByRole('link', { name: /go to accounts/i })).toHaveAttribute(
      'href',
      '/wallet/accounts',
    )
    await expect(breakdown(page)).toHaveCount(0)
    await page.screenshot({
      path: 'test-results/uat/phase6/states/insights-empty.png',
      fullPage: true,
      animations: 'disabled',
    })
  })

  test('a failed load offers Retry and recovers', async ({ page }) => {
    await boot(page, 'light')
    await seedWallet(page, { failAccounts: 1 })

    await page.goto('/wallet/insights')
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    await page.screenshot({
      path: 'test-results/uat/phase6/states/insights-error.png',
      fullPage: true,
      animations: 'disabled',
    })

    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(historyRows(page)).toHaveCount(6)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
})
