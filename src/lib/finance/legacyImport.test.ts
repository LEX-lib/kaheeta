import { describe, expect, it, vi } from 'vitest'
import type { ExpenseBudget } from '@/types/wallecx/expense-budgets/types'
import type { ExpenseCategories } from '@/types/wallecx/expense-categories/types'
import type { Expenses } from '@/types/wallecx/expenses/types'
import type { FinanceBudget } from '@/types/finance/budgets/types'
import type { FinanceCategory } from '@/types/finance/categories/types'
import type {
  ImportedTransactionRow,
  ImportProgress,
  LegacyImportPorts,
  MappedBudget,
  MappedCategory,
  MappedTransaction,
} from '@/lib/finance/legacyImport'
import {
  IMPORT_CURRENCY,
  RECEIPT_MAX_ATTEMPTS,
  countPresentBudgets,
  countPresentCategories,
  legacyClientId,
  mapLegacyExpense,
  mergeLegacyCategories,
  normalizeLegacyDate,
  planBudgetCreates,
  planCategoryCreates,
  prepareLegacyExpenses,
  runLegacyImport,
  toMinorUnits,
  verifyImport,
} from '@/lib/finance/legacyImport'

function buildExpense(overrides: Partial<Expenses> = {}): Expenses {
  return {
    id: 'exp-1',
    collectionId: 'pbc_wallecx_expenses',
    collectionName: 'wallecx_expenses',
    created: '2025-01-01 00:00:00.000Z',
    updated: '2025-01-01 00:00:00.000Z',
    user: 'user-1',
    amount: 7959.5,
    expense_date: '2025-01-02',
    category: 'Groceries',
    description: 'Weekly market',
    ...overrides,
  }
}

function buildLegacyCategory(overrides: Partial<ExpenseCategories> = {}): ExpenseCategories {
  return {
    id: 'lc-1',
    collectionId: 'pbc_wallecx_expense_categories',
    collectionName: 'wallecx_expense_categories',
    created: '2025-01-01 00:00:00.000Z',
    updated: '2025-01-01 00:00:00.000Z',
    user: 'user-1',
    name: 'Groceries',
    ...overrides,
  }
}

function buildLegacyBudget(overrides: Partial<ExpenseBudget> = {}): ExpenseBudget {
  return {
    id: 'lb-1',
    collectionId: 'pbc_wallecx_expense_budgets',
    collectionName: 'wallecx_expense_budgets',
    created: '2025-01-01 00:00:00.000Z',
    updated: '2025-01-01 00:00:00.000Z',
    user: 'user-1',
    category: 'Groceries',
    budget_type: 'monthly',
    amount: 5000,
    ...overrides,
  }
}

function buildFinanceCategory(overrides: Partial<FinanceCategory> = {}): FinanceCategory {
  return {
    id: 'fc-1',
    collectionId: 'pbc_kaheeta_categories',
    collectionName: 'kaheeta_categories',
    created: '2025-01-01 00:00:00.000Z',
    updated: '2025-01-01 00:00:00.000Z',
    user: 'user-1',
    name: 'Groceries',
    kind: 'expense',
    archived: false,
    ...overrides,
  }
}

function buildFinanceBudget(overrides: Partial<FinanceBudget> = {}): FinanceBudget {
  return {
    id: 'fb-1',
    collectionId: 'pbc_kaheeta_budgets',
    collectionName: 'kaheeta_budgets',
    created: '2025-01-01 00:00:00.000Z',
    updated: '2025-01-01 00:00:00.000Z',
    user: 'user-1',
    category: 'Groceries',
    period: 'monthly',
    amount: 500000,
    currency: 'PHP',
    ...overrides,
  }
}

interface HarnessOptions {
  expenses?: Expenses[]
  categories?: ExpenseCategories[]
  budgets?: ExpenseBudget[]
  existingCategories?: FinanceCategory[]
  existingBudgets?: FinanceBudget[]
  clientIds?: string[]
  /** Ledger rows already present before the run (idempotency / verification). */
  imported?: ImportedTransactionRow[]
  createTransactionError?: (input: MappedTransaction) => Error | null
  createCategoryError?: Error | null
  createBudgetError?: Error | null
  flagsError?: Error | null
  onProgress?: (event: ImportProgress) => void
  /** Whether the optional `loadTargetRows` port is wired (default true). */
  loadTargetPort?: boolean
  /** What the post-run target re-read returns, overriding the harness state. */
  targetRows?: { categories?: FinanceCategory[]; budgets?: FinanceBudget[] }
}

interface Harness {
  ports: LegacyImportPorts
  loads: string[]
  createdCategories: MappedCategory[]
  createdBudgets: MappedBudget[]
  createdTransactions: MappedTransaction[]
  receiptsRead: Expenses[]
  sleeps: number[]
  flagCalls: string[]
  progress: ImportProgress[]
  ledger: ImportedTransactionRow[]
  /** Target-side rows, including everything this run "wrote" to the fake server. */
  targetCategories: FinanceCategory[]
  targetBudgets: FinanceBudget[]
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const loads: string[] = []
  const createdCategories: MappedCategory[] = []
  const createdBudgets: MappedBudget[] = []
  const createdTransactions: MappedTransaction[] = []
  const receiptsRead: Expenses[] = []
  const sleeps: number[] = []
  const flagCalls: string[] = []
  const progress: ImportProgress[] = []
  const ledger: ImportedTransactionRow[] = [...(options.imported ?? [])]
  const targetCategories: FinanceCategory[] = [...(options.existingCategories ?? [])]
  const targetBudgets: FinanceBudget[] = [...(options.existingBudgets ?? [])]

  function readTargetRows(): { categories: FinanceCategory[]; budgets: FinanceBudget[] } {
    return {
      categories: [...(options.targetRows?.categories ?? targetCategories)],
      budgets: [...(options.targetRows?.budgets ?? targetBudgets)],
    }
  }

  const ports: LegacyImportPorts = {
    async loadLegacy() {
      loads.push('legacy')
      return {
        expenses: options.expenses ?? [],
        categories: options.categories ?? [],
        budgets: options.budgets ?? [],
      }
    },
    async loadExisting() {
      loads.push('existing')
      return {
        categories: [...targetCategories],
        budgets: [...targetBudgets],
        clientIds: new Set(options.clientIds ?? []),
      }
    },
    async loadImportedTransactions() {
      loads.push('imported')
      return ledger
    },
    ...(options.loadTargetPort === false
      ? {}
      : {
          async loadTargetRows() {
            loads.push('target')
            return readTargetRows()
          },
        }),
    async createCategory(input) {
      if (options.createCategoryError) throw options.createCategoryError
      createdCategories.push(input)
      targetCategories.push(
        buildFinanceCategory({
          id: `fc-created-${createdCategories.length}`,
          name: input.name,
          kind: input.kind,
        }),
      )
    },
    async createBudget(input) {
      if (options.createBudgetError) throw options.createBudgetError
      createdBudgets.push(input)
      targetBudgets.push(
        buildFinanceBudget({
          id: `fb-created-${createdBudgets.length}`,
          category: input.category,
          period: input.period,
          amount: input.amount,
          currency: input.currency,
        }),
      )
    },
    async createTransaction(input, receipt) {
      const error = options.createTransactionError?.(input) ?? null
      if (error) throw error
      createdTransactions.push(input)
      ledger.push({
        legacy_id: input.legacy_id,
        amount: input.amount,
        account: input.account,
        receipt: receipt ? 'receipt-file' : undefined,
      })
    },
    async readReceipt(record) {
      receiptsRead.push(record)
      return new Blob(['receipt'])
    },
    async setImportedFlags(at) {
      if (options.flagsError) throw options.flagsError
      flagCalls.push(at)
    },
    onProgress(event) {
      progress.push(event)
      options.onProgress?.(event)
    },
    async sleep(ms) {
      sleeps.push(ms)
    },
  }

  return {
    ports,
    loads,
    createdCategories,
    createdBudgets,
    createdTransactions,
    receiptsRead,
    sleeps,
    flagCalls,
    progress,
    ledger,
    targetCategories,
    targetBudgets,
  }
}

/** Three ordered legacy rows, two of which share a category. */
function happyPathExpenses(): Expenses[] {
  return [
    buildExpense({
      id: 'exp-2',
      created: '2025-01-02 00:00:00.000Z',
      category: 'Transport',
      amount: 20,
      description: 'Jeepney',
      expense_date: '2025-01-02',
    }),
    buildExpense({
      id: 'exp-1',
      created: '2025-01-01 00:00:00.000Z',
      category: 'Food',
      amount: 10.5,
      description: 'Lunch',
      expense_date: '2025-01-01',
    }),
    buildExpense({
      id: 'exp-3',
      created: '2025-01-03 00:00:00.000Z',
      category: 'Food',
      amount: 30,
      description: 'Dinner',
      expense_date: '2025-01-03',
    }),
  ]
}

function happyPathCategories(): ExpenseCategories[] {
  return [
    buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
    buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
  ]
}

function happyPathBudgets(): ExpenseBudget[] {
  return [
    buildLegacyBudget({
      id: 'lb-1',
      category: 'Food',
      budget_type: 'monthly',
      amount: 5000,
    }),
  ]
}

describe('toMinorUnits', () => {
  it('converts decimal amounts to rounded integer minor units', () => {
    expect(toMinorUnits(7959.5)).toBe(795950)
    expect(toMinorUnits(79.995)).toBe(8000)
    expect(toMinorUnits(0.1 + 0.2)).toBe(30)
  })

  it('returns 0 for zero, negative and non-finite input', () => {
    expect(toMinorUnits(0)).toBe(0)
    expect(toMinorUnits(-10)).toBe(0)
    expect(toMinorUnits(Number.NaN)).toBe(0)
    expect(toMinorUnits(Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('rounds half away from zero with string math, not float multiplication', () => {
    expect(toMinorUnits(1.005)).toBe(101)
    expect(toMinorUnits(10.075)).toBe(1008)
    expect(toMinorUnits(7959.5)).toBe(795950)
    expect(toMinorUnits(0.1 + 0.2)).toBe(30)
  })

  it('coerces string amounts to numbers', () => {
    expect(toMinorUnits('12.5' as unknown as number)).toBe(1250)
    expect(toMinorUnits('0' as unknown as number)).toBe(0)
  })
})

describe('legacyClientId', () => {
  it('is deterministic and namespaced', () => {
    expect(legacyClientId('abc123')).toBe('legacy-abc123')
    expect(legacyClientId('abc123')).toBe(legacyClientId('abc123'))
  })

  it('differs per legacy id', () => {
    expect(legacyClientId('a')).not.toBe(legacyClientId('b'))
  })
})

describe('mapLegacyExpense', () => {
  it('maps every field onto an imported expense transaction', () => {
    const mapped = mapLegacyExpense(
      buildExpense({
        id: 'exp-9',
        amount: 7959.5,
        expense_date: '2025-02-03',
        category: 'Groceries',
        description: 'Market run',
        notes: 'cash',
        receipt: 'receipt.jpg',
      }),
      'acct-1',
    )

    expect(mapped).toEqual({
      type: 'expense',
      account: 'acct-1',
      amount: 795950,
      currency: IMPORT_CURRENCY,
      category: 'Groceries',
      description: 'Market run',
      notes: 'cash',
      transaction_date: '2025-02-03',
      source: 'import',
      client_id: 'legacy-exp-9',
      legacy_id: 'exp-9',
    })
  })

  it('defaults empty category/notes/description to empty strings', () => {
    const mapped = mapLegacyExpense(
      buildExpense({ category: '', description: '', notes: undefined }),
      'acct-1',
    )

    expect(mapped.category).toBe('')
    expect(mapped.description).toBe('')
    expect(mapped.notes).toBe('')
  })

  it('guards malformed amounts', () => {
    expect(mapLegacyExpense(buildExpense({ amount: 0 }), 'acct-1').amount).toBe(0)
    expect(mapLegacyExpense(buildExpense({ amount: -5 }), 'acct-1').amount).toBe(0)
    expect(mapLegacyExpense(buildExpense({ amount: Number.NaN }), 'acct-1').amount).toBe(0)
  })

  it('posts a bare YYYY-MM-DD day for the timestamp shape PocketBase returns', () => {
    const mapped = mapLegacyExpense(
      buildExpense({ expense_date: '2025-02-03 00:00:00.000Z' }),
      'acct-1',
    )

    expect(mapped.transaction_date).toBe('2025-02-03')
  })

  it('truncates the fields the target schema caps', () => {
    const mapped = mapLegacyExpense(
      buildExpense({
        description: 'd'.repeat(200),
        category: 'c'.repeat(100),
        notes: 'n'.repeat(3000),
      }),
      'acct-1',
    )

    expect(mapped.description).toHaveLength(120)
    expect(mapped.category).toHaveLength(60)
    expect(mapped.notes).toHaveLength(2000)
  })
})

describe('normalizeLegacyDate', () => {
  it('accepts the PocketBase timestamp shape the legacy collection actually returns', () => {
    expect(normalizeLegacyDate('2026-05-24 00:00:00.000Z')).toBe('2026-05-24')
    expect(normalizeLegacyDate('2026-06-21T00:00:00.000Z')).toBe('2026-06-21')
  })

  it('keeps an already-bare day', () => {
    expect(normalizeLegacyDate('2026-05-24')).toBe('2026-05-24')
    expect(normalizeLegacyDate('  2026-05-24  ')).toBe('2026-05-24')
  })

  it('rejects empty, malformed and impossible calendar days', () => {
    expect(normalizeLegacyDate('')).toBeNull()
    expect(normalizeLegacyDate('   ')).toBeNull()
    expect(normalizeLegacyDate('2026-5-24')).toBeNull()
    expect(normalizeLegacyDate('24/05/2026')).toBeNull()
    expect(normalizeLegacyDate('not-a-date')).toBeNull()
    expect(normalizeLegacyDate('2026-02-31')).toBeNull()
    expect(normalizeLegacyDate('2025-13-01')).toBeNull()
  })
})

describe('prepareLegacyExpenses', () => {
  it('drops rows the target schema can never accept', () => {
    const { importable, invalid } = prepareLegacyExpenses([
      buildExpense({ id: 'exp-zero', amount: 0, description: 'Zero' }),
      buildExpense({ id: 'exp-negative', amount: -5, description: 'Negative' }),
      buildExpense({ id: 'exp-nan', amount: Number.NaN, description: 'NaN' }),
      buildExpense({
        id: 'exp-date-shape',
        expense_date: '2025-1-2',
        description: 'Bad shape',
      }),
      buildExpense({
        id: 'exp-date-real',
        expense_date: '2025-13-45',
        description: 'Bad date',
      }),
      buildExpense({ id: 'exp-empty', description: '   ' }),
    ])

    expect(importable).toEqual([])
    expect(invalid.map((failure) => failure.legacyId)).toEqual([
      'exp-zero',
      'exp-negative',
      'exp-nan',
      'exp-date-shape',
      'exp-date-real',
      'exp-empty',
    ])
    expect(invalid[0]).toEqual({
      legacyId: 'exp-zero',
      description: 'Zero',
      message: 'Amount must be greater than zero.',
    })
    expect(invalid[3]?.message).toContain('YYYY-MM-DD')
    expect(invalid[5]?.message).toBe('Description is required.')
  })

  it('accepts the timestamp shape the legacy collection actually returns', () => {
    const { importable, invalid } = prepareLegacyExpenses([
      buildExpense({ id: 'exp-ts', expense_date: '2026-05-24 00:00:00.000Z' }),
      buildExpense({ id: 'exp-iso', expense_date: '2026-06-21T00:00:00.000Z' }),
    ])

    expect(invalid).toEqual([])
    expect(importable.map((record) => record.expense_date)).toEqual(['2026-05-24', '2026-06-21'])
  })

  it('coerces string amounts before validating them', () => {
    const { importable, invalid } = prepareLegacyExpenses([
      buildExpense({ id: 'exp-string', amount: '42.5' as unknown as number }),
    ])

    expect(invalid).toEqual([])
    expect(importable[0]?.amount).toBe(42.5)
  })

  it('truncates over-long description, category and notes silently', () => {
    const { importable, invalid } = prepareLegacyExpenses([
      buildExpense({
        id: 'exp-long',
        description: `  ${'d'.repeat(200)}  `,
        category: 'c'.repeat(100),
        notes: 'n'.repeat(3000),
      }),
    ])

    expect(invalid).toEqual([])
    expect(importable[0]?.description).toHaveLength(120)
    expect(importable[0]?.description.startsWith('d')).toBe(true)
    expect(importable[0]?.category).toHaveLength(60)
    expect(importable[0]?.notes).toHaveLength(2000)
  })

  it('keeps valid rows in their original order', () => {
    const { importable } = prepareLegacyExpenses([
      buildExpense({ id: 'exp-c', created: '2025-01-03 00:00:00.000Z' }),
      buildExpense({ id: 'exp-a', created: '2025-01-01 00:00:00.000Z' }),
      buildExpense({ id: 'exp-b', created: '2025-01-02 00:00:00.000Z' }),
    ])

    expect(importable.map((record) => record.id)).toEqual(['exp-c', 'exp-a', 'exp-b'])
  })

  it('does not mutate the input records', () => {
    const expense = buildExpense({ description: `  ${'d'.repeat(200)}` })
    const original = { ...expense }

    prepareLegacyExpenses([expense])

    expect(expense).toEqual(original)
  })
})

describe('planCategoryCreates', () => {
  it('keeps only names that are missing on the target', () => {
    const plans = planCategoryCreates(
      [
        buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
        buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
      ],
      [buildFinanceCategory({ id: 'fc-1', name: '  groceries ' })],
    )

    expect(plans).toEqual([
      { name: 'Food', kind: 'expense' },
      { name: 'Transport', kind: 'expense' },
    ])
  })

  it('skips existing names case-insensitively and trims them', () => {
    const plans = planCategoryCreates(
      [buildLegacyCategory({ name: 'FOOD ' })],
      [buildFinanceCategory({ name: 'food', kind: 'expense' })],
    )

    expect(plans).toEqual([])
  })

  it('dedupes legacy names case-insensitively and keeps the first spelling', () => {
    const plans = planCategoryCreates(
      [
        buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
        buildLegacyCategory({ id: 'lc-2', name: ' food ' }),
        buildLegacyCategory({ id: 'lc-3', name: 'Transport' }),
      ],
      [],
    )

    expect(plans).toEqual([
      { name: 'Food', kind: 'expense' },
      { name: 'Transport', kind: 'expense' },
    ])
  })

  it('does not treat an income category with the same name as a conflict', () => {
    const plans = planCategoryCreates(
      [buildLegacyCategory({ name: 'Food' })],
      [buildFinanceCategory({ name: 'Food', kind: 'income' })],
    )

    expect(plans).toEqual([{ name: 'Food', kind: 'expense' }])
  })

  it('ignores blank legacy names', () => {
    expect(planCategoryCreates([buildLegacyCategory({ name: '   ' })], [])).toEqual([])
  })
})

describe('mergeLegacyCategories', () => {
  it('adds category names only referenced by expenses', () => {
    const merged = mergeLegacyCategories(
      [buildLegacyCategory({ id: 'lc-1', name: 'Food' })],
      [
        buildExpense({ id: 'exp-1', category: 'Transport' }),
        buildExpense({ id: 'exp-2', category: 'Groceries' }),
      ],
    )

    expect(merged.map((category) => category.name)).toEqual(['Food', 'Transport', 'Groceries'])
    expect(merged[1]).toEqual({
      id: 'legacy-expense-category-transport',
      collectionId: 'pbc_wallecx_expense_categories',
      collectionName: 'wallecx_expense_categories',
      created: '',
      updated: '',
      user: '',
      name: 'Transport',
    })
    expect(merged[0]?.id).toBe('lc-1')
  })

  it('dedupes case-insensitively against the collection and other expenses', () => {
    const merged = mergeLegacyCategories(
      [buildLegacyCategory({ id: 'lc-1', name: 'Food' })],
      [
        buildExpense({ id: 'exp-1', category: ' food ' }),
        buildExpense({ id: 'exp-2', category: 'Transport' }),
        buildExpense({ id: 'exp-3', category: ' TRANSPORT ' }),
      ],
    )

    expect(merged.map((category) => category.name)).toEqual(['Food', 'Transport'])
  })

  it('preserves collection order and synthesizes every used name when it is empty', () => {
    const merged = mergeLegacyCategories(
      [
        buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
        buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
      ],
      [
        buildExpense({ id: 'exp-1', category: 'Groceries' }),
        buildExpense({ id: 'exp-2', category: '' }),
        buildExpense({ id: 'exp-3', category: 'Utilities' }),
      ],
    )

    expect(merged.map((category) => category.name)).toEqual([
      'Transport',
      'Food',
      'Groceries',
      'Utilities',
    ])
  })

  it('returns the collection unchanged when expenses reference nothing new', () => {
    const categories = [buildLegacyCategory({ id: 'lc-1', name: 'Food' })]

    expect(mergeLegacyCategories(categories, [buildExpense({ category: 'Food' })])).toEqual(
      categories,
    )
    expect(mergeLegacyCategories(categories, [])).toEqual(categories)
  })
})

describe('planBudgetCreates', () => {
  it('maps monthly and yearly budgets to minor units, keeping legacy_id', () => {
    const plans = planBudgetCreates(
      [
        buildLegacyBudget({
          id: 'lb-1',
          category: 'Food',
          budget_type: 'monthly',
          amount: 5000.25,
        }),
        buildLegacyBudget({
          id: 'lb-2',
          category: 'Transport',
          budget_type: 'yearly',
          amount: 1200,
        }),
      ],
      [],
    )

    expect(plans).toEqual([
      {
        category: 'Food',
        period: 'monthly',
        amount: 500025,
        currency: IMPORT_CURRENCY,
        legacy_id: 'lb-1',
      },
      {
        category: 'Transport',
        period: 'yearly',
        amount: 120000,
        currency: IMPORT_CURRENCY,
        legacy_id: 'lb-2',
      },
    ])
  })

  it('skips (category, period) pairs that already exist', () => {
    const plans = planBudgetCreates(
      [
        buildLegacyBudget({
          id: 'lb-1',
          category: 'Food',
          budget_type: 'monthly',
        }),
        buildLegacyBudget({
          id: 'lb-2',
          category: ' Food ',
          budget_type: 'yearly',
        }),
      ],
      [buildFinanceBudget({ category: 'food', period: 'monthly' })],
    )

    expect(plans.map((plan) => plan.legacy_id)).toEqual(['lb-2'])
  })

  it('dedupes repeated legacy (category, period) pairs', () => {
    const plans = planBudgetCreates(
      [
        buildLegacyBudget({
          id: 'lb-1',
          category: 'Food',
          budget_type: 'monthly',
        }),
        buildLegacyBudget({
          id: 'lb-2',
          category: 'FOOD',
          budget_type: 'monthly',
        }),
      ],
      [],
    )

    expect(plans.map((plan) => plan.legacy_id)).toEqual(['lb-1'])
  })
})

describe('verifyImport', () => {
  function verificationArgs() {
    const legacy = [
      buildExpense({
        id: 'exp-1',
        amount: 100,
        category: 'Food',
        receipt: 'r1.jpg',
      }),
      buildExpense({ id: 'exp-2', amount: 200.5, category: 'Transport' }),
    ]
    const imported: ImportedTransactionRow[] = [
      { legacy_id: 'exp-1', amount: 10000, receipt: 'r1.jpg' },
      { legacy_id: 'exp-2', amount: 20050 },
    ]

    return {
      legacy,
      imported,
      categoriesCreated: 2,
      budgetsCreated: 1,
      legacyCategories: [
        buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
        buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
      ],
      legacyBudgets: [buildLegacyBudget({ id: 'lb-1', category: 'Food' })],
    }
  }

  it('passes every check for a correct import', () => {
    const verification = verifyImport(verificationArgs())

    expect(verification.ok).toBe(true)
    expect(verification.checks).toHaveLength(5)
    expect(verification.checks.every((check) => check.ok)).toBe(true)
    expect(verification.checks.map((check) => check.key)).toEqual([
      'count',
      'sum',
      'receipts',
      'categories',
      'budgets',
    ])
    expect(verification.checks.map((check) => check.label)).toEqual([
      'Transactions',
      'Amount total',
      'Receipts',
      'Categories',
      'Budgets',
    ])
  })

  it('fails the count check when a legacy row is missing', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      imported: args.imported.slice(0, 1),
    })

    expect(verification.ok).toBe(false)
    expect(verification.checks.find((check) => check.key === 'count')).toMatchObject({
      expected: 2,
      actual: 1,
      ok: false,
    })
  })

  it('fails the sum check when an amount drifted', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      imported: [
        { legacy_id: 'exp-1', amount: 999, receipt: 'r1.jpg' },
        { legacy_id: 'exp-2', amount: 20050 },
      ],
    })

    expect(verification.ok).toBe(false)
    expect(verification.checks.find((check) => check.key === 'sum')).toMatchObject({
      expected: 30050,
      actual: 21049,
      ok: false,
    })
  })

  it('fails the receipts check when a receipt is missing', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      imported: [
        { legacy_id: 'exp-1', amount: 10000 },
        { legacy_id: 'exp-2', amount: 20050 },
      ],
    })

    expect(verification.ok).toBe(false)
    expect(verification.checks.find((check) => check.key === 'receipts')).toMatchObject({
      expected: 1,
      actual: 0,
      ok: false,
    })
  })

  it('fails the categories check when the created count is off', () => {
    const verification = verifyImport({
      ...verificationArgs(),
      categoriesCreated: 3,
    })

    expect(verification.ok).toBe(false)
    expect(verification.checks.find((check) => check.key === 'categories')).toMatchObject({
      expected: 2,
      actual: 3,
      ok: false,
    })
  })

  it('fails the budgets check when the created count is off', () => {
    const verification = verifyImport({
      ...verificationArgs(),
      budgetsCreated: 2,
    })

    expect(verification.ok).toBe(false)
    expect(verification.checks.find((check) => check.key === 'budgets')).toMatchObject({
      expected: 1,
      actual: 2,
      ok: false,
    })
  })

  it('ignores imported rows without a legacy_id', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      imported: [...args.imported, { amount: 50_000, receipt: 'unrelated.jpg' }],
    })

    expect(verification.ok).toBe(true)
  })

  it('ignores a stale legacy_id that is no longer in the legacy set', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      imported: [
        ...args.imported,
        { legacy_id: 'exp-deleted', amount: 50_000, receipt: 'stale.jpg' },
      ],
    })

    expect(verification.ok).toBe(true)
    expect(verification.checks.find((check) => check.key === 'count')).toMatchObject({
      expected: 2,
      actual: 2,
    })
    expect(verification.checks.find((check) => check.key === 'sum')).toMatchObject({
      expected: 30050,
      actual: 30050,
    })
  })

  it('adds an account check only when accountId is provided', () => {
    const args = verificationArgs()

    expect(verifyImport(args).checks.some((check) => check.key === 'account')).toBe(false)

    const verification = verifyImport({
      ...args,
      imported: args.imported.map((row) => ({ ...row, account: 'acct-1' })),
      accountId: 'acct-1',
    })

    expect(verification.ok).toBe(true)
    expect(verification.checks.find((check) => check.key === 'account')).toEqual({
      key: 'account',
      label: 'Imported account',
      expected: 2,
      actual: 2,
      ok: true,
    })
  })

  it('fails the account check when rows landed on another account', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      imported: args.imported.map((row) => ({ ...row, account: 'acct-2' })),
      accountId: 'acct-1',
    })

    expect(verification.ok).toBe(false)
    expect(verification.checks.find((check) => check.key === 'account')).toMatchObject({
      expected: 2,
      actual: 0,
      ok: false,
    })
  })

  it('falls back to expense category names without legacy category rows', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      legacy: args.legacy,
      imported: args.imported,
      categoriesCreated: 2,
      budgetsCreated: 0,
    })

    expect(verification.ok).toBe(true)
    expect(verification.checks.find((check) => check.key === 'budgets')?.expected).toBe(0)
  })

  it('verifies presence on the target instead of this-run creation counts', () => {
    const args = verificationArgs()
    const verification = verifyImport({
      ...args,
      categoriesCreated: 0,
      budgetsCreated: 0,
      targetCategories: args.legacyCategories.map((category) =>
        buildFinanceCategory({ name: category.name, kind: 'expense' }),
      ),
      targetBudgets: args.legacyBudgets?.map((budget) =>
        buildFinanceBudget({ category: budget.category, period: budget.budget_type }),
      ),
    })

    expect(verification.ok).toBe(true)
    expect(verification.checks.find((check) => check.key === 'categories')).toMatchObject({
      expected: 2,
      actual: 2,
    })
    expect(verification.checks.find((check) => check.key === 'budgets')).toMatchObject({
      expected: 1,
      actual: 1,
    })
  })
})

describe('countPresentCategories', () => {
  it('counts deduped legacy names that exist, trimmed and case-insensitive', () => {
    const legacy = [
      buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
      buildLegacyCategory({ id: 'lc-2', name: ' food ' }),
      buildLegacyCategory({ id: 'lc-3', name: 'Transport' }),
    ]
    const target = [buildFinanceCategory({ id: 'fc-1', name: ' FOOD ' })]

    expect(countPresentCategories(legacy, target)).toBe(1)
  })

  it('never counts duplicate target rows twice', () => {
    const legacy = [buildLegacyCategory({ name: 'Food' })]
    const target = [
      buildFinanceCategory({ id: 'fc-1', name: 'Food' }),
      buildFinanceCategory({ id: 'fc-2', name: 'Food' }),
    ]

    expect(countPresentCategories(legacy, target)).toBe(1)
  })

  it('does not count an income category with the same name', () => {
    const legacy = [buildLegacyCategory({ name: 'Food' })]
    const target = [buildFinanceCategory({ name: 'Food', kind: 'income' })]

    expect(countPresentCategories(legacy, target)).toBe(0)
  })

  it('ignores blank legacy names and returns 0 for an empty target', () => {
    expect(countPresentCategories([buildLegacyCategory({ name: '   ' })], [])).toBe(0)
    expect(countPresentCategories([], [buildFinanceCategory({ name: 'Food' })])).toBe(0)
  })
})

describe('countPresentBudgets', () => {
  it('matches (category, period) trimmed and case-insensitively', () => {
    const legacy = [
      buildLegacyBudget({ id: 'lb-1', category: 'Food', budget_type: 'monthly' }),
      buildLegacyBudget({ id: 'lb-2', category: 'Transport', budget_type: 'yearly' }),
    ]
    const target = [buildFinanceBudget({ category: ' food ', period: 'monthly' })]

    expect(countPresentBudgets(legacy, target)).toBe(1)
  })

  it('does not match the same category with a different period', () => {
    const legacy = [buildLegacyBudget({ category: 'Food', budget_type: 'monthly' })]
    const target = [buildFinanceBudget({ category: 'Food', period: 'yearly' })]

    expect(countPresentBudgets(legacy, target)).toBe(0)
  })

  it('dedupes legacy pairs and duplicate target rows', () => {
    const legacy = [
      buildLegacyBudget({ id: 'lb-1', category: 'Food', budget_type: 'monthly' }),
      buildLegacyBudget({ id: 'lb-2', category: 'FOOD', budget_type: 'monthly' }),
    ]
    const target = [
      buildFinanceBudget({ id: 'fb-1', category: 'Food', period: 'monthly' }),
      buildFinanceBudget({ id: 'fb-2', category: 'Food', period: 'monthly' }),
    ]

    expect(countPresentBudgets(legacy, target)).toBe(1)
  })

  it('ignores blank categories and empty targets', () => {
    expect(countPresentBudgets([buildLegacyBudget({ category: '   ' })], [])).toBe(0)
    expect(countPresentBudgets([], [buildFinanceBudget({ category: 'Food' })])).toBe(0)
  })
})

describe('runLegacyImport', () => {
  it('refuses to run without an account and touches no port', async () => {
    const harness = makeHarness()

    const result = await runLegacyImport(harness.ports, '')

    expect(result.ok).toBe(false)
    expect(result.verification).toBeNull()
    expect(result.summary.imported).toBe(0)
    expect(harness.loads).toEqual([])
    expect(harness.createdCategories).toEqual([])
    expect(harness.flagCalls).toEqual([])
    expect(harness.progress).toEqual([])
  })

  it('imports categories, budgets and transactions in created order, then verifies', async () => {
    const progressSpy = vi.fn()
    const expenses = happyPathExpenses()
    const originalOrder = expenses.map((expense) => expense.id)
    const harness = makeHarness({
      expenses,
      categories: happyPathCategories(),
      budgets: happyPathBudgets(),
      onProgress: progressSpy,
    })
    const now = new Date('2026-03-01T00:00:00.000Z')

    const result = await runLegacyImport(harness.ports, 'acct-1', now)

    expect(result.ok).toBe(true)
    expect(result.verification?.ok).toBe(true)
    expect(result.summary).toEqual({
      imported: 3,
      skipped: 0,
      categoriesCreated: 2,
      budgetsCreated: 1,
      failures: [],
    })

    expect(harness.loads).toEqual(['legacy', 'existing', 'imported', 'target'])
    expect(harness.createdCategories).toEqual([
      { name: 'Food', kind: 'expense' },
      { name: 'Transport', kind: 'expense' },
    ])
    expect(harness.createdBudgets).toEqual([
      {
        category: 'Food',
        period: 'monthly',
        amount: 500000,
        currency: IMPORT_CURRENCY,
        legacy_id: 'lb-1',
      },
    ])

    expect(harness.createdTransactions.map((tx) => tx.legacy_id)).toEqual([
      'exp-1',
      'exp-2',
      'exp-3',
    ])
    expect(harness.createdTransactions.map((tx) => tx.amount)).toEqual([1050, 2000, 3000])
    expect(harness.createdTransactions.every((tx) => tx.account === 'acct-1')).toBe(true)
    expect(harness.createdTransactions.every((tx) => tx.source === 'import')).toBe(true)
    expect(harness.receiptsRead).toEqual([])

    expect(harness.flagCalls).toEqual([now.toISOString()])

    const transactionProgress = harness.progress.filter((event) => event.phase === 'transactions')
    expect(transactionProgress.map((event) => event.done)).toEqual([1, 2, 3])
    expect(transactionProgress.every((event) => event.total === 3)).toBe(true)
    expect(harness.progress.some((event) => event.phase === 'categories')).toBe(true)
    expect(harness.progress.some((event) => event.phase === 'budgets')).toBe(true)
    expect(harness.progress.at(-1)).toEqual({
      phase: 'verify',
      done: 1,
      total: 1,
    })
    expect(harness.progress.filter((event) => event.phase === 'verify')).toEqual([
      { phase: 'verify', done: 0, total: 1 },
      { phase: 'verify', done: 1, total: 1 },
    ])
    expect(progressSpy).toHaveBeenCalled()

    // The legacy arrays are never reordered in place.
    expect(expenses.map((expense) => expense.id)).toEqual(originalOrder)
  })

  it('creates a transaction with its receipt blob when one is attached', async () => {
    const harness = makeHarness({
      expenses: [
        buildExpense({
          id: 'exp-r',
          amount: 7959.5,
          category: 'Groceries',
          receipt: 'r.jpg',
        }),
      ],
      categories: [buildLegacyCategory({ name: 'Groceries' })],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(true)
    expect(harness.receiptsRead.map((record) => record.id)).toEqual(['exp-r'])
    expect(harness.createdTransactions).toHaveLength(1)
    expect(harness.sleeps).toEqual([])
    expect(result.verification?.checks.find((check) => check.key === 'receipts')?.ok).toBe(true)
  })

  it('skips already-imported client ids on resume', async () => {
    const harness = makeHarness({
      expenses: [
        buildExpense({
          id: 'exp-1',
          created: '2025-01-01 00:00:00.000Z',
          amount: 10.5,
        }),
        buildExpense({
          id: 'exp-2',
          created: '2025-01-02 00:00:00.000Z',
          amount: 20,
        }),
      ],
      categories: [buildLegacyCategory({ name: 'Groceries' })],
      clientIds: ['legacy-exp-1'],
      imported: [{ legacy_id: 'exp-1', amount: 1050, account: 'acct-1' }],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(true)
    expect(result.summary.skipped).toBe(1)
    expect(result.summary.imported).toBe(1)
    expect(harness.createdTransactions.map((tx) => tx.legacy_id)).toEqual(['exp-2'])
    expect(result.verification?.checks.every((check) => check.ok)).toBe(true)
  })

  it('retries a failing receipt upload three times, then aborts without flags', async () => {
    const harness = makeHarness({
      expenses: [
        buildExpense({
          id: 'exp-r',
          description: 'With receipt',
          receipt: 'r.jpg',
        }),
      ],
      createTransactionError: () => new Error('upload failed'),
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification).toBeNull()
    expect(result.summary.imported).toBe(0)
    expect(result.summary.failures).toEqual([
      {
        legacyId: 'exp-r',
        description: 'With receipt',
        message: 'upload failed',
      },
    ])
    expect(harness.receiptsRead).toHaveLength(RECEIPT_MAX_ATTEMPTS)
    expect(harness.sleeps).toEqual([100, 300])
    expect(harness.createdTransactions).toEqual([])
    expect(harness.flagCalls).toEqual([])
  })

  it('aborts on a transaction failure without a receipt and without flags', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', description: 'No receipt' })],
      createTransactionError: () => new Error('write failed'),
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification).toBeNull()
    expect(result.summary.failures).toEqual([
      { legacyId: 'exp-1', description: 'No receipt', message: 'write failed' },
    ])
    expect(harness.sleeps).toEqual([])
    expect(harness.flagCalls).toEqual([])
  })

  it('does not set flags when verification fails', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', amount: 10 })],
      clientIds: ['legacy-exp-1'],
      imported: [{ legacy_id: 'exp-1', amount: 1 }],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification?.ok).toBe(false)
    expect(result.verification?.checks.find((check) => check.key === 'sum')?.ok).toBe(false)
    expect(harness.flagCalls).toEqual([])
  })

  it('reports a failure when setting the flags throws, keeping the verification', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', amount: 10 })],
      flagsError: new Error('flags failed'),
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification?.ok).toBe(true)
    expect(result.summary.failures).toEqual([
      { legacyId: '', description: 'Imported flags', message: 'flags failed' },
    ])
    expect(harness.flagCalls).toEqual([])
  })

  it('succeeds on an empty legacy set and still sets the flags', async () => {
    const harness = makeHarness()
    const now = new Date('2026-03-01T00:00:00.000Z')

    const result = await runLegacyImport(harness.ports, 'acct-1', now)

    expect(result.ok).toBe(true)
    expect(result.summary).toEqual({
      imported: 0,
      skipped: 0,
      categoriesCreated: 0,
      budgetsCreated: 0,
      failures: [],
    })
    expect(result.verification?.ok).toBe(true)
    expect(result.verification?.checks.map((check) => [check.expected, check.actual])).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ])
    expect(result.verification?.checks.at(-1)?.key).toBe('account')
    expect(harness.flagCalls).toEqual([now.toISOString()])
  })

  it('completes on resume after a run that created categories/budgets then aborted', async () => {
    const expenses = [buildExpense({ id: 'exp-r', amount: 100, receipt: 'r.jpg' })]
    const categories = [
      buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
      buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
    ]
    const budgets = [buildLegacyBudget({ id: 'lb-1', category: 'Food', budget_type: 'monthly' })]

    const first = makeHarness({
      expenses,
      categories,
      budgets,
      createTransactionError: () => new Error('upload failed'),
    })
    const firstResult = await runLegacyImport(first.ports, 'acct-1')

    expect(firstResult.ok).toBe(false)
    expect(firstResult.summary.categoriesCreated).toBe(3)
    expect(firstResult.summary.budgetsCreated).toBe(1)
    expect(first.flagCalls).toEqual([])

    const resumed = makeHarness({
      expenses,
      categories,
      budgets,
      existingCategories: first.targetCategories,
      existingBudgets: first.targetBudgets,
    })
    const resumedResult = await runLegacyImport(resumed.ports, 'acct-1')

    expect(resumedResult.ok).toBe(true)
    expect(resumedResult.summary.categoriesCreated).toBe(0)
    expect(resumedResult.summary.budgetsCreated).toBe(0)
    expect(resumedResult.summary.imported).toBe(1)
    expect(
      resumedResult.verification?.checks.find((check) => check.key === 'categories'),
    ).toMatchObject({ expected: 3, actual: 3, ok: true })
    expect(
      resumedResult.verification?.checks.find((check) => check.key === 'budgets'),
    ).toMatchObject({
      expected: 1,
      actual: 1,
      ok: true,
    })
    expect(resumed.flagCalls).toHaveLength(1)
  })

  it('accepts a category that already existed on the target', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', category: 'Food' })],
      categories: [
        buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
        buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
      ],
      existingCategories: [buildFinanceCategory({ name: 'Food' })],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(true)
    expect(result.summary.categoriesCreated).toBe(1)
    expect(harness.createdCategories).toEqual([{ name: 'Transport', kind: 'expense' }])
    expect(result.verification?.checks.find((check) => check.key === 'categories')).toMatchObject({
      expected: 2,
      actual: 2,
      ok: true,
    })
    expect(harness.flagCalls).toHaveLength(1)
  })

  it('accepts a budget that already existed on the target', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', category: 'Food' })],
      categories: [buildLegacyCategory({ name: 'Food' })],
      budgets: [buildLegacyBudget({ id: 'lb-1', category: 'Food', budget_type: 'monthly' })],
      existingBudgets: [buildFinanceBudget({ category: 'Food', period: 'monthly' })],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(true)
    expect(result.summary.budgetsCreated).toBe(0)
    expect(harness.createdBudgets).toEqual([])
    expect(result.verification?.checks.find((check) => check.key === 'budgets')).toMatchObject({
      expected: 1,
      actual: 1,
      ok: true,
    })
    expect(harness.flagCalls).toHaveLength(1)
  })

  it('imports the valid rows and reports the invalid ones without failing the run', async () => {
    const now = new Date('2026-03-01T00:00:00.000Z')
    const harness = makeHarness({
      expenses: [
        buildExpense({
          id: 'exp-bad',
          amount: 0,
          description: 'Broken',
          created: '2025-01-01 00:00:00.000Z',
        }),
        buildExpense({
          id: 'exp-1',
          amount: 10,
          category: 'Food',
          description: 'Lunch',
          created: '2025-01-02 00:00:00.000Z',
        }),
        buildExpense({
          id: 'exp-2',
          amount: 20,
          category: 'Food',
          description: 'Dinner',
          created: '2025-01-03 00:00:00.000Z',
        }),
      ],
      categories: [buildLegacyCategory({ id: 'lc-1', name: 'Food' })],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1', now)

    expect(result.ok).toBe(true)
    expect(result.summary.imported).toBe(2)
    expect(result.summary.failures).toEqual([
      {
        legacyId: 'exp-bad',
        description: 'Broken',
        message: 'Amount must be greater than zero.',
      },
    ])
    expect(result.verification?.checks.find((check) => check.key === 'count')).toMatchObject({
      expected: 2,
      actual: 2,
      ok: true,
    })
    expect(result.verification?.checks.find((check) => check.key === 'account')).toMatchObject({
      expected: 2,
      actual: 2,
      ok: true,
    })
    expect(harness.createdTransactions.map((tx) => tx.legacy_id)).toEqual(['exp-1', 'exp-2'])
    expect(
      harness.progress
        .filter((event) => event.phase === 'transactions')
        .every((event) => event.total === 2),
    ).toBe(true)
    expect(harness.flagCalls).toEqual([now.toISOString()])
  })

  it('sets no flags when every legacy row is unimportable', async () => {
    const now = new Date('2025-02-01T00:00:00.000Z')
    const harness = makeHarness({
      expenses: [
        buildExpense({ id: 'exp-1', expense_date: 'not-a-date', description: 'Broken one' }),
        buildExpense({ id: 'exp-2', amount: 0, description: 'Broken two' }),
      ],
      categories: [buildLegacyCategory({ name: 'Groceries' })],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1', now)

    expect(result.ok).toBe(false)
    expect(result.verification).toBeNull()
    expect(result.summary.imported).toBe(0)
    expect(result.summary.failures.map((failure) => failure.legacyId)).toEqual(['exp-1', 'exp-2'])
    expect(harness.flagCalls).toEqual([])
    // Nothing reached the ledger, so reporting "done" would hide the card forever.
    expect(harness.createdTransactions).toEqual([])
  })

  it('creates categories that only the expenses reference', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', category: 'Hardware' })],
      categories: [],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(true)
    expect(harness.createdCategories).toEqual([{ name: 'Hardware', kind: 'expense' }])
    expect(result.verification?.checks.find((check) => check.key === 'categories')).toMatchObject({
      expected: 1,
      actual: 1,
      ok: true,
    })
    expect(harness.flagCalls).toHaveLength(1)
  })

  it('sets no flags when the imported rows are on another account', async () => {
    const harness = makeHarness({
      expenses: [
        buildExpense({
          id: 'exp-1',
          amount: 10,
          created: '2025-01-01 00:00:00.000Z',
        }),
        buildExpense({
          id: 'exp-2',
          amount: 20,
          created: '2025-01-02 00:00:00.000Z',
        }),
      ],
      categories: [buildLegacyCategory({ name: 'Groceries' })],
      clientIds: ['legacy-exp-1', 'legacy-exp-2'],
      imported: [
        { legacy_id: 'exp-1', amount: 1000, account: 'acct-2' },
        { legacy_id: 'exp-2', amount: 2000, account: 'acct-2' },
      ],
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification?.checks.find((check) => check.key === 'account')).toMatchObject({
      expected: 2,
      actual: 0,
      ok: false,
    })
    expect(harness.flagCalls).toEqual([])
  })

  it('stops and reports when creating a category throws', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', category: 'Food' })],
      categories: [buildLegacyCategory({ name: 'Food' })],
      createCategoryError: new Error('category write failed'),
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification).toBeNull()
    expect(result.summary.failures).toEqual([
      {
        legacyId: '',
        description: 'Categories',
        message: 'category write failed',
      },
    ])
    expect(harness.createdTransactions).toEqual([])
    expect(harness.flagCalls).toEqual([])
    expect(harness.progress.some((event) => event.phase === 'categories')).toBe(true)
  })

  it('fails verification and sets no flags when an expected category is missing', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', category: 'Food' })],
      categories: [
        buildLegacyCategory({ id: 'lc-1', name: 'Food' }),
        buildLegacyCategory({ id: 'lc-2', name: 'Transport' }),
      ],
      targetRows: { categories: [buildFinanceCategory({ name: 'Food' })] },
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(false)
    expect(result.verification?.ok).toBe(false)
    expect(result.verification?.checks.find((check) => check.key === 'categories')).toMatchObject({
      expected: 2,
      actual: 1,
      ok: false,
    })
    expect(harness.flagCalls).toEqual([])
  })

  it('falls back to loadExisting when loadTargetRows is not provided', async () => {
    const harness = makeHarness({
      expenses: [buildExpense({ id: 'exp-1', category: 'Food' })],
      categories: [buildLegacyCategory({ name: 'Food' })],
      loadTargetPort: false,
    })

    const result = await runLegacyImport(harness.ports, 'acct-1')

    expect(result.ok).toBe(true)
    expect(harness.loads).toEqual(['legacy', 'existing', 'imported', 'existing'])
    expect(result.verification?.checks.find((check) => check.key === 'categories')).toMatchObject({
      expected: 1,
      actual: 1,
      ok: true,
    })
    expect(harness.flagCalls).toHaveLength(1)
  })
})
