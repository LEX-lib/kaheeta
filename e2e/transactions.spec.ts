import { test, expect, type Page, type Route } from '@playwright/test'
import { seedAuth, stubPocketBase } from './helpers/pwa'

/**
 * Phase 3 ledger e2e: CRUD, account balances, net-worth math, soft delete,
 * the legacy redirect, and the deep-link action. The backend is a small
 * stateful mock so the assertions are deterministic.
 */

type Rec = Record<string, unknown>

const AUTH_USER = 'e2e_user'
const NOW = '2026-12-07 00:00:00.000Z'
const TODAY = new Date().toISOString().slice(0, 10)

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
  type: 'cash' | 'bank' | 'credit',
  opening: number,
  creditLimit = 0,
): Rec {
  return {
    id,
    collectionId: 'kaheeta_accounts',
    collectionName: 'kaheeta_accounts',
    user: AUTH_USER,
    name,
    type,
    currency: 'PHP',
    opening_balance: opening,
    credit_limit: creditLimit,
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
    account: 'acc-cash',
    transfer_account: '',
    type: 'expense',
    amount: 0,
    currency: 'PHP',
    category: '',
    description: '',
    notes: '',
    transaction_date: TODAY,
    source: 'manual',
    client_id: 'client-seed',
    legacy_id: '',
    deleted_at: '',
    created: NOW,
    updated: NOW,
    ...overrides,
  }
}

async function mockLedger(page: Page, seed: { transactions?: Rec[] } = {}): Promise<void> {
  const accounts: Rec[] = [
    account('acc-cash', 'Cash', 'cash', 50_000),
    account('acc-bank', 'Bank', 'bank', 100_000),
    account('acc-card', 'Credit card', 'credit', -32_000, 100_000),
  ]
  const categories: Rec[] = [
    {
      id: 'cat-food',
      collectionId: 'kaheeta_categories',
      collectionName: 'kaheeta_categories',
      user: AUTH_USER,
      name: 'Food',
      kind: 'expense',
      icon: '',
      color: '',
      archived: false,
      created: NOW,
      updated: NOW,
    },
    {
      id: 'cat-salary',
      collectionId: 'kaheeta_categories',
      collectionName: 'kaheeta_categories',
      user: AUTH_USER,
      name: 'Salary',
      kind: 'income',
      icon: '',
      color: '',
      archived: false,
      created: NOW,
      updated: NOW,
    },
  ]
  const budgets: Rec[] = []
  const transactions: Rec[] = [...(seed.transactions ?? [])]
  let seq = 0
  const nextId = (prefix: string) => `${prefix}${(seq += 1)}`

  // --- transactions ---
  await page.route(/\/api\/collections\/kaheeta_transactions\/records/, async (route) => {
    const request = route.request()
    const method = request.method()
    const path = new URL(request.url()).pathname

    if (method === 'GET') {
      const url = new URL(request.url())
      const filter = url.searchParams.get('filter') ?? ''
      const from = filter.match(/transaction_date >= '([^']+)'/)?.[1]
      const to = filter.match(/transaction_date <= '([^']+)'/)?.[1]
      const live = transactions.filter((tx) => {
        if (tx.deleted_at) return false
        const raw = String(tx.transaction_date ?? '')
        if (from && raw < from) return false
        // Compare the raw value (PocketBase appends a time part) to the bound.
        if (to && raw > to) return false
        return true
      })
      return fulfill(route, 200, listBody(live, request.url()))
    }

    if (method === 'POST' && path.endsWith('/records')) {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      const created = transaction({
        ...body,
        id: nextId('tx'),
        user: AUTH_USER,
        source: 'manual',
        created: NOW,
        updated: NOW,
      })
      transactions.push(created)
      return fulfill(route, 200, created)
    }

    const id = path.match(/\/records\/([^/]+)$/)?.[1]
    const existing = transactions.find((tx) => tx.id === id)
    if (!existing) return fulfill(route, 404, { message: 'not found' })

    if (method === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      Object.assign(existing, body, { updated: NOW })
      return fulfill(route, 200, existing)
    }
    if (method === 'DELETE') {
      const index = transactions.indexOf(existing)
      if (index >= 0) transactions.splice(index, 1)
      return fulfill(route, 200, {})
    }
    return fulfill(route, 200, existing)
  })

  // --- accounts ---
  await page.route(/\/api\/collections\/kaheeta_accounts\/records/, async (route) => {
    const request = route.request()
    const method = request.method()
    const path = new URL(request.url()).pathname

    if (method === 'GET') {
      return fulfill(route, 200, listBody(accounts, request.url()))
    }
    const id = path.match(/\/records\/([^/]+)$/)?.[1]
    const existing = accounts.find((item) => item.id === id)
    if (method === 'DELETE' && existing) {
      const index = accounts.indexOf(existing)
      if (index >= 0) accounts.splice(index, 1)
      return fulfill(route, 200, {})
    }
    if (method === 'PATCH' && existing) {
      Object.assign(existing, JSON.parse(request.postData() ?? '{}'))
      return fulfill(route, 200, existing)
    }
    return fulfill(route, 200, existing ?? {})
  })

  // --- categories ---
  await page.route(/\/api\/collections\/kaheeta_categories\/records/, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      const created = { ...body, id: nextId('cat'), created: NOW, updated: NOW }
      categories.push(created)
      return fulfill(route, 200, created)
    }
    return fulfill(route, 200, listBody(categories, request.url()))
  })

  // --- budgets ---
  await page.route(/\/api\/collections\/kaheeta_budgets\/records/, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Rec
      const created = { ...body, id: nextId('budget'), created: NOW, updated: NOW }
      budgets.push(created)
      return fulfill(route, 200, created)
    }
    return fulfill(route, 200, listBody(budgets, request.url()))
  })
}

async function openLedger(page: Page): Promise<void> {
  await page.goto('/wallet/transactions')
  await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible()
}

async function openAddDialog(page: Page) {
  await page.getByRole('button', { name: 'Add transaction' }).first().click()
  const form = page.locator('#manage-transaction-form')
  await expect(form).toBeVisible()
  return form
}

async function chooseOption(page: Page, name: string): Promise<void> {
  // PrimeVue keeps closed Select overlays in the DOM. The select opened last is
  // the destination overlay, so pick the last matching visible option.
  await page.getByRole('option', { name, exact: true }).last().click()
}

async function chooseAccount(
  page: Page,
  form: ReturnType<Page['locator']>,
  currentLabel: string,
  nextLabel: string,
): Promise<void> {
  await form.getByText(currentLabel, { exact: true }).click()
  await chooseOption(page, nextLabel)
}

async function saveTransaction(page: Page, form: ReturnType<Page['locator']>): Promise<void> {
  await page.getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(form).toBeHidden()
}

async function expectAccountBalance(
  page: Page,
  accountName: string,
  expected: RegExp,
): Promise<void> {
  const card = page.locator('article.account-card', {
    has: page.getByRole('heading', { name: accountName, exact: true }),
  })
  await expect(card.getByText(expected)).toBeVisible()
}

test.describe('transactions ledger', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only')
  test.use({ viewport: { width: 1280, height: 900 } })

  test.beforeEach(async ({ page }) => {
    await seedAuth(page)
    await stubPocketBase(page)
  })

  test('legacy /wallet/expenses redirects and the add-expense deep link opens the form', async ({
    page,
  }) => {
    await mockLedger(page)

    await page.goto('/wallet/expenses')
    await expect(page).toHaveURL(/\/wallet\/transactions$/)
    await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible()

    await page.goto('/wallet/transactions?action=add-expense')
    await expect(page.locator('#manage-transaction-form')).toBeVisible()
    await expect(page).toHaveURL(/\/wallet\/transactions$/)
  })

  test('an expense lowers the cash balance and net worth', async ({ page }) => {
    await mockLedger(page)
    await openLedger(page)

    const form = await openAddDialog(page)
    await page.locator('#tx-amount').fill('100')
    await page.locator('#tx-description').fill('Coffee')
    await saveTransaction(page, form)

    await expect(page.getByText('Coffee', { exact: true })).toBeVisible()

    await page.goto('/wallet/accounts')
    await expectAccountBalance(page, 'Cash', /400\.00/)
    await expect(page.locator('.networth-value')).toContainText('1,080.00')

    await page.goto('/wallet')
    await expect(page.locator('.nw-value')).toContainText('1,080.00')
  })

  test('income increases the selected account balance', async ({ page }) => {
    await mockLedger(page)
    await openLedger(page)

    const form = await openAddDialog(page)
    await form.getByText('Income', { exact: true }).click()
    await chooseAccount(page, form, 'Cash · PHP', 'Bank · PHP')
    await page.locator('#tx-amount').fill('250')
    await page.locator('#tx-description').fill('Paycheck')
    await saveTransaction(page, form)

    await expect(page.getByText('Paycheck', { exact: true })).toBeVisible()

    await page.goto('/wallet/accounts')
    await expectAccountBalance(page, 'Bank', /1,250\.00/)
  })

  test('a transfer is net-worth neutral and lowers the credit owed', async ({ page }) => {
    await mockLedger(page)
    await openLedger(page)

    const form = await openAddDialog(page)
    await form.getByText('Transfer', { exact: true }).click()
    await chooseAccount(page, form, 'Cash · PHP', 'Bank · PHP')
    await form.getByText('Select a destination', { exact: true }).click()
    await chooseOption(page, 'Credit card · PHP')
    await page.locator('#tx-amount').fill('100')
    await page.locator('#tx-description').fill('Card payment')
    await saveTransaction(page, form)

    await expect(page.getByText('Card payment', { exact: true })).toBeVisible()

    await page.goto('/wallet/accounts')
    await expectAccountBalance(page, 'Bank', /900\.00/)
    await expectAccountBalance(page, 'Credit card', /220\.00/)
    // 500 cash + 900 bank - 220 owed = 1,180 (unchanged from the opening state).
    await expect(page.locator('.networth-value')).toContainText('1,180.00')
  })

  test('soft delete removes the row and reverts the balance', async ({ page }) => {
    await mockLedger(page)
    await openLedger(page)

    const form = await openAddDialog(page)
    await page.locator('#tx-amount').fill('100')
    await page.locator('#tx-description').fill('Temporary')
    await saveTransaction(page, form)
    await expect(page.getByText('Temporary', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Delete Temporary' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()

    await expect(page.getByText('Temporary', { exact: true })).toBeHidden()

    await page.goto('/wallet/accounts')
    await expectAccountBalance(page, 'Cash', /500\.00/)
  })

  test('the Reports sub-tab reflects the ledger totals', async ({ page }) => {
    await mockLedger(page)
    await openLedger(page)

    const form = await openAddDialog(page)
    await page.locator('#tx-amount').fill('100')
    await page.locator('#tx-description').fill('Lunch')
    await saveTransaction(page, form)
    await expect(page.getByText('Lunch', { exact: true })).toBeVisible()

    await page.getByRole('tab', { name: 'Reports', exact: true }).click()
    await expect(page.locator('.summary-card').first()).toBeVisible()
    const spend = page.locator('.summary-card', { hasText: 'Spend' })
    await expect(spend.getByText(/100\.00/)).toBeVisible()
    const net = page.locator('.summary-card', { hasText: 'Net' })
    await expect(net.getByText(/100\.00/)).toBeVisible()
  })
})
