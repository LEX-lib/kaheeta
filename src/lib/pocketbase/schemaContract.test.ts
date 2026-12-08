/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { BACKEND_CONTRACT, USER_SCOPED_RULES, VERIFIED_COLLECTION_IDS } from './backendContract'
import type { BackendCollectionContract, BackendFieldContract } from './backendContract'
import { auditSchema, formatAudit, normalizeIndex } from './schemaContract'
import type { LiveCollection, LiveField, SchemaAuditResult, SchemaDrift } from './schemaContract'

/**
 * The baseline fixture is generated from the contract, so every contract field
 * is present by construction. One collection (`kaheeta_user_settings`) is
 * hand-written from a recorded snapshot instead, so the baseline is not purely
 * circular and the auditor is exercised on a config it has never seen.
 */

const USERS_COLLECTION_ID = '_pb_users_auth_'

const COLLECTION_IDS = new Map(Object.entries(VERIFIED_COLLECTION_IDS))

const CONTRACT_COLLECTION_NAMES = [
  'kaheeta_accounts',
  'kaheeta_categories',
  'kaheeta_budgets',
  'kaheeta_transactions',
  'kaheeta_recurring_transactions',
  'kaheeta_user_settings',
]

/** PocketBase always adds these; the auditor must ignore them. */
const SYSTEM_FIELDS: LiveField[] = [
  {
    name: 'id',
    type: 'text',
    system: true,
    primaryKey: true,
    required: true,
    min: 15,
    max: 15,
    pattern: '^[a-z0-9]+$',
    autogeneratePattern: '[a-z0-9]{15}',
  },
  { name: 'created', type: 'autodate', system: false, onCreate: true, onUpdate: false },
  { name: 'updated', type: 'autodate', system: false, onCreate: true, onUpdate: true },
]

function liveFieldFromContract(field: BackendFieldContract): LiveField {
  const live: LiveField = { name: field.name, type: field.type }
  if (field.required !== undefined) live.required = field.required
  if (field.min !== undefined) live.min = field.min
  if (field.max !== undefined) live.max = field.max
  if (field.pattern !== undefined) live.pattern = field.pattern
  if (field.onlyInt !== undefined) live.onlyInt = field.onlyInt
  if (field.values !== undefined) live.values = [...field.values]
  if (field.maxSelect !== undefined) live.maxSelect = field.maxSelect
  if (field.minSelect !== undefined) live.minSelect = field.minSelect
  if (field.maxSize !== undefined) live.maxSize = field.maxSize
  if (field.mimeTypes !== undefined) live.mimeTypes = [...field.mimeTypes]
  if (field.protected !== undefined) live.protected = field.protected
  if (field.cascadeDelete !== undefined) live.cascadeDelete = field.cascadeDelete
  if (field.relationTo !== undefined) {
    live.collectionId =
      field.relationTo === 'users' ? USERS_COLLECTION_ID : COLLECTION_IDS.get(field.relationTo)
  }
  return live
}

function liveFromContract(collection: BackendCollectionContract): LiveCollection {
  return {
    id: VERIFIED_COLLECTION_IDS[collection.name] ?? `pbc_${collection.name}`,
    name: collection.name,
    type: collection.type,
    fields: [...SYSTEM_FIELDS, ...collection.fields.map(liveFieldFromContract)],
    listRule: collection.rules.list,
    viewRule: collection.rules.view,
    createRule: collection.rules.create,
    updateRule: collection.rules.update,
    deleteRule: collection.rules.delete,
    indexes: [...collection.indexes],
  }
}

/**
 * Hand-written from `pocketbase/schema/20261208T024207Z-post-user-settings-unique-index.json`
 * (a real `get_collection` export, including the later unique index).
 */
const USER_SETTINGS_LIVE: LiveCollection = {
  id: 'pbc_1210438096',
  name: 'kaheeta_user_settings',
  type: 'base',
  listRule: 'user = @request.auth.id',
  viewRule: 'user = @request.auth.id',
  createRule: 'user = @request.auth.id',
  updateRule: 'user = @request.auth.id',
  deleteRule: null,
  fields: [
    {
      name: 'id',
      type: 'text',
      system: true,
      primaryKey: true,
      required: true,
      min: 15,
      max: 15,
      pattern: '^[a-z0-9]+$',
      autogeneratePattern: '[a-z0-9]{15}',
    },
    {
      name: 'user',
      type: 'relation',
      collectionId: USERS_COLLECTION_ID,
      cascadeDelete: false,
      maxSelect: 1,
      minSelect: 0,
      required: true,
    },
    {
      name: 'note_encryption_salt',
      type: 'text',
      required: false,
      min: 0,
      max: 0,
      pattern: '',
    },
    { name: 'created', type: 'autodate', system: false, onCreate: true, onUpdate: false },
    { name: 'updated', type: 'autodate', system: false, onCreate: true, onUpdate: true },
    { name: 'legacy_expenses_imported_at', type: 'date', required: false, min: '', max: '' },
    { name: 'legacy_budgets_imported_at', type: 'date', required: false, min: '', max: '' },
  ],
  indexes: ['CREATE UNIQUE INDEX `idx_user_settings_user` ON `kaheeta_user_settings` (`user`)'],
}

const validLive: LiveCollection[] = BACKEND_CONTRACT.map((collection) =>
  collection.name === 'kaheeta_user_settings' ? USER_SETTINGS_LIVE : liveFromContract(collection),
)

function cloneCollection(collection: LiveCollection): LiveCollection {
  return JSON.parse(JSON.stringify(collection)) as LiveCollection
}

function withCollection(
  source: readonly LiveCollection[],
  name: string,
  mutate: (collection: LiveCollection) => void,
): LiveCollection[] {
  return source.map((collection) => {
    if (collection.name !== name) return collection
    const next = cloneCollection(collection)
    mutate(next)
    return next
  })
}

function fieldOf(collection: LiveCollection, name: string): LiveField {
  const field = collection.fields.find((candidate) => candidate.name === name)
  if (!field) throw new Error(`fixture collection ${collection.name} has no field ${name}`)
  return field
}

function withField(
  source: readonly LiveCollection[],
  collectionName: string,
  fieldName: string,
  patch: Record<string, unknown>,
): LiveCollection[] {
  return withCollection(source, collectionName, (collection) => {
    Object.assign(fieldOf(collection, fieldName), patch)
  })
}

function singleDrift(result: SchemaAuditResult): SchemaDrift {
  expect(result.drifts).toHaveLength(1)
  const [drift] = result.drifts
  if (!drift) throw new Error('expected one drift, found none')
  return drift
}

/** Audit one live collection against its own contract entry (no missing-collection noise). */
function auditOne(live: LiveCollection): SchemaAuditResult {
  const contract = BACKEND_CONTRACT.filter((collection) => collection.name === live.name)
  return auditSchema(contract, [live])
}

function expectClean(live: LiveCollection): void {
  const result = auditOne(live)
  expect(result.drifts, formatAudit(result)).toEqual([])
  expect(result.ok).toBe(true)
}

interface SnapshotWithCollections {
  collections: Record<string, LiveCollection>
}

/** Kept in a variable so Vite's asset analysis does not rewrite the URL to a root path. */
const SNAPSHOT_DIR = '../../../pocketbase/schema/'

function readSnapshotFile<T>(file: string): T {
  const url = new URL(SNAPSHOT_DIR + file, import.meta.url)
  return JSON.parse(fs.readFileSync(url, 'utf8')) as T
}

function snapshotCollection(snapshot: SnapshotWithCollections, name: string): LiveCollection {
  const collection = snapshot.collections[name]
  if (!collection) throw new Error(`snapshot is missing collection ${name}`)
  return collection
}

describe('normalizeIndex', () => {
  it('trims and collapses runs of whitespace', () => {
    expect(normalizeIndex('  CREATE   INDEX `idx`\n  ON   `t` (`a`)  ')).toBe(
      'CREATE INDEX `idx` ON `t` (`a`)',
    )
  })

  it('makes differently formatted but equivalent indexes equal', () => {
    const contractForm = 'CREATE UNIQUE INDEX `idx_x` ON `kaheeta_x` (`user`, `name`)'
    const liveForm = '  CREATE   UNIQUE  INDEX `idx_x`\n\tON `kaheeta_x`\n  (`user`,\t`name`)  '

    expect(liveForm).not.toBe(contractForm)
    expect(normalizeIndex(liveForm)).toBe(normalizeIndex(contractForm))
  })
})

describe('auditSchema — faithful fixture', () => {
  it('passes all six contract collections in contract order', () => {
    const result = auditSchema(BACKEND_CONTRACT, validLive)

    expect(result.drifts, formatAudit(result)).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.collections).toEqual(CONTRACT_COLLECTION_NAMES)
    expect(formatAudit(result)).toContain('Result: no drift.')
  })

  it('proves the PocketBase system fields are present in the fixtures and ignored', () => {
    for (const collection of validLive) {
      for (const systemField of SYSTEM_FIELDS) {
        expect(collection.fields.map((field) => field.name)).toContain(systemField.name)
      }
    }

    // Removing them changes nothing: the auditor neither requires nor rejects them.
    const withoutSystemFields = validLive.map((collection) => ({
      ...cloneCollection(collection),
      fields: collection.fields.filter((field) => !SYSTEM_FIELDS.some((s) => s.name === field.name)),
    }))

    expect(auditSchema(BACKEND_CONTRACT, withoutSystemFields).drifts).toEqual([])
  })
})

describe('auditSchema — recorded snapshots', () => {
  it('matches the recorded kaheeta_accounts config', () => {
    const live = readSnapshotFile<LiveCollection>(
      '20261207T055016Z-post-phase-2-zero-balance-fix.json',
    )

    expectClean(live)
    expect(live.id).toBe(VERIFIED_COLLECTION_IDS.kaheeta_accounts)
  })

  it('matches the recorded kaheeta_user_settings config (newest raw export)', () => {
    const snapshot = readSnapshotFile<{ collection: LiveCollection }>(
      '20261208T024207Z-post-user-settings-unique-index.json',
    )
    const live = snapshot.collection

    expectClean(live)
    expect(live.id).toBe(VERIFIED_COLLECTION_IDS.kaheeta_user_settings)
    expect(live.deleteRule).toBeNull()
    // Same business shape as the hand-written baseline fixture.
    expect(live.fields.map((field) => field.name)).toEqual(
      USER_SETTINGS_LIVE.fields.map((field) => field.name),
    )
    expect(live.indexes).toEqual(USER_SETTINGS_LIVE.indexes)
    expect([live.listRule, live.viewRule, live.createRule, live.updateRule]).toEqual([
      USER_SETTINGS_LIVE.listRule,
      USER_SETTINGS_LIVE.viewRule,
      USER_SETTINGS_LIVE.createRule,
      USER_SETTINGS_LIVE.updateRule,
    ])
  })

  it('matches the recorded Phase 4 kaheeta_transactions config', () => {
    const live = readSnapshotFile<LiveCollection>(
      '20261208T030840Z-post-phase-4-transactions.json',
    )

    expectClean(live)
    expect(live.id).toBe(VERIFIED_COLLECTION_IDS.kaheeta_transactions)
    expect(fieldOf(live, 'source').values).toEqual(['manual', 'import', 'recurring'])
    expect(fieldOf(live, 'account').collectionId).toBe(VERIFIED_COLLECTION_IDS.kaheeta_accounts)
  })

  it('matches the recorded Phase 4 kaheeta_recurring_transactions config', () => {
    const live = readSnapshotFile<LiveCollection>(
      '20261208T030840Z-post-phase-4-recurring-transactions.json',
    )

    expectClean(live)
    expect(live.id).toBe(VERIFIED_COLLECTION_IDS.kaheeta_recurring_transactions)
  })

  /**
   * Documentation test, not a contract failure.
   *
   * `20261207T080107Z-post-phase-3.json` is an abbreviated/hand-written export:
   * select fields omit `maxSelect` and relations omit `cascadeDelete` (both
   * PocketBase defaults), `kaheeta_user_settings.indexes` is still empty (the
   * `idx_user_settings_user` unique index landed 2026-12-08), and
   * `kaheeta_transactions.source` predates Phase 4 (`manual`/`import` only).
   *
   * The raw reference snapshots are the Phase 2 accounts export, the Phase 4
   * transactions and recurring exports, and the post-unique-index user-settings
   * export — all audited clean above. This compact export is history and must
   * not be "fixed" (nor the contract relaxed) to make the audit pass.
   */
  it('documents that the Phase 3 export is abbreviated and cannot be used as a clean reference', () => {
    const snapshot = readSnapshotFile<SnapshotWithCollections>('20261207T080107Z-post-phase-3.json')

    expect(snapshotCollection(snapshot, 'kaheeta_categories').id).toBe(
      VERIFIED_COLLECTION_IDS.kaheeta_categories,
    )
    expect(snapshotCollection(snapshot, 'kaheeta_budgets').id).toBe(
      VERIFIED_COLLECTION_IDS.kaheeta_budgets,
    )
    expect(snapshotCollection(snapshot, 'kaheeta_user_settings').id).toBe(
      VERIFIED_COLLECTION_IDS.kaheeta_user_settings,
    )
    expect(snapshotCollection(snapshot, 'kaheeta_transactions').id).toBe(
      VERIFIED_COLLECTION_IDS.kaheeta_transactions,
    )

    const categories = auditOne(snapshotCollection(snapshot, 'kaheeta_categories'))
    expect(categories.drifts.map((drift) => `${drift.kind}:${drift.path}`)).toEqual([
      'field-mismatch:kind.maxSelect',
      'field-mismatch:user.cascadeDelete',
    ])

    const budgets = auditOne(snapshotCollection(snapshot, 'kaheeta_budgets'))
    expect(budgets.drifts.map((drift) => `${drift.kind}:${drift.path}`)).toEqual([
      'field-mismatch:period.maxSelect',
      'field-mismatch:user.cascadeDelete',
    ])

    const settings = auditOne(snapshotCollection(snapshot, 'kaheeta_user_settings'))
    expect(settings.drifts.map((drift) => `${drift.kind}:${drift.path}`)).toEqual([
      'missing-index:indexes',
      'field-mismatch:user.cascadeDelete',
    ])

    const transactions = auditOne(snapshotCollection(snapshot, 'kaheeta_transactions'))
    expect(transactions.drifts).toContainEqual({
      collection: 'kaheeta_transactions',
      kind: 'field-mismatch',
      path: 'source.values',
      expected: ['manual', 'import', 'recurring'],
      actual: ['manual', 'import'],
    })

    // The field findings split in two: compact-export omissions (the key is
    // absent, so PocketBase's default applies and the auditor reports `null`)
    // and one real pre-Phase-4 value.
    const omittedDefaultPaths = ['kind.maxSelect', 'period.maxSelect', 'user.cascadeDelete']
    for (const result of [categories, budgets, settings, transactions]) {
      for (const drift of result.drifts) {
        if (drift.kind !== 'field-mismatch') continue
        if (!omittedDefaultPaths.some((path) => drift.path.endsWith(path))) continue
        expect(drift.actual).toBeNull()
      }
    }

    // The unique user-settings index did not exist yet when this was exported.
    expect(snapshotCollection(snapshot, 'kaheeta_user_settings').indexes).toEqual([])
  })
})

describe('auditSchema — drift detection', () => {
  it('reports a missing collection', () => {
    const live = validLive.filter((collection) => collection.name !== 'kaheeta_budgets')
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_budgets',
      kind: 'missing-collection',
      path: '',
      expected: 'base',
      actual: null,
    })
  })

  it('reports a changed collection type', () => {
    const live = withCollection(validLive, 'kaheeta_budgets', (collection) => {
      collection.type = 'view'
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_budgets',
      kind: 'collection-type',
      path: 'type',
      expected: 'base',
      actual: 'view',
    })
  })

  it('reports a missing field', () => {
    const live = withCollection(validLive, 'kaheeta_transactions', (collection) => {
      collection.fields = collection.fields.filter((field) => field.name !== 'source')
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_transactions',
      kind: 'missing-field',
      path: 'source',
      expected: 'select',
      actual: null,
    })
  })

  it('reports an unexpected field', () => {
    const live = withCollection(validLive, 'kaheeta_accounts', (collection) => {
      collection.fields.push({ name: 'surprise', type: 'text', required: false })
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_accounts',
      kind: 'unexpected-field',
      path: 'surprise',
      expected: null,
      actual: 'text',
    })
  })

  it('reports required, min, maxSelect, mimeTypes and onlyInt mismatches', () => {
    const cases: Array<{
      collection: string
      field: string
      patch: Record<string, unknown>
      path: string
      expected: unknown
      actual: unknown
    }> = [
      {
        collection: 'kaheeta_transactions',
        field: 'description',
        patch: { required: false },
        path: 'description.required',
        expected: true,
        actual: false,
      },
      {
        collection: 'kaheeta_transactions',
        field: 'amount',
        patch: { min: 0 },
        path: 'amount.min',
        expected: 1,
        actual: 0,
      },
      {
        collection: 'kaheeta_transactions',
        field: 'source',
        patch: { maxSelect: 2 },
        path: 'source.maxSelect',
        expected: 1,
        actual: 2,
      },
      {
        collection: 'kaheeta_transactions',
        field: 'receipt',
        patch: { mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] },
        path: 'receipt.mimeTypes',
        expected: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
        actual: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
      },
      {
        collection: 'kaheeta_transactions',
        field: 'amount',
        patch: { onlyInt: false },
        path: 'amount.onlyInt',
        expected: true,
        actual: false,
      },
    ]

    for (const testCase of cases) {
      const live = withField(validLive, testCase.collection, testCase.field, testCase.patch)
      const result = auditSchema(BACKEND_CONTRACT, live)

      expect(singleDrift(result)).toEqual({
        collection: testCase.collection,
        kind: 'field-mismatch',
        path: testCase.path,
        expected: testCase.expected,
        actual: testCase.actual,
      })
    }
  })

  it('compares select values and mime types as order-insensitive sets', () => {
    const reordered = withField(
      withField(validLive, 'kaheeta_transactions', 'source', {
        values: ['recurring', 'manual', 'import'],
      }),
      'kaheeta_transactions',
      'receipt',
      { mimeTypes: ['application/pdf', 'image/webp', 'image/png', 'image/jpeg'] },
    )

    expect(auditSchema(BACKEND_CONTRACT, reordered).drifts).toEqual([])
  })

  it('reports a select value added or removed from the set', () => {
    const added = withField(validLive, 'kaheeta_transactions', 'source', {
      values: ['manual', 'import', 'recurring', 'transfer'],
    })
    const removed = withField(validLive, 'kaheeta_transactions', 'source', {
      values: ['manual', 'recurring'],
    })

    const addedDrift = singleDrift(auditSchema(BACKEND_CONTRACT, added))
    expect(addedDrift.path).toBe('source.values')
    expect(addedDrift.expected).toEqual(['manual', 'import', 'recurring'])
    expect(addedDrift.actual).toEqual(['manual', 'import', 'recurring', 'transfer'])

    const removedDrift = singleDrift(auditSchema(BACKEND_CONTRACT, removed))
    expect(removedDrift.path).toBe('source.values')
    expect(removedDrift.actual).toEqual(['manual', 'recurring'])
  })

  it('reports a wrong relation target', () => {
    const live = withField(validLive, 'kaheeta_transactions', 'account', {
      collectionId: VERIFIED_COLLECTION_IDS.kaheeta_categories,
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_transactions',
      kind: 'field-mismatch',
      path: 'account.relationTo',
      expected: VERIFIED_COLLECTION_IDS.kaheeta_accounts,
      actual: VERIFIED_COLLECTION_IDS.kaheeta_categories,
    })
  })

  it('accepts the built-in users collection id for user relations', () => {
    const live = withField(validLive, 'kaheeta_transactions', 'user', {
      collectionId: USERS_COLLECTION_ID,
    })

    expect(auditSchema(BACKEND_CONTRACT, live).drifts).toEqual([])

    const wrong = withField(validLive, 'kaheeta_transactions', 'user', {
      collectionId: VERIFIED_COLLECTION_IDS.kaheeta_accounts,
    })
    expect(singleDrift(auditSchema(BACKEND_CONTRACT, wrong))).toMatchObject({
      collection: 'kaheeta_transactions',
      kind: 'field-mismatch',
      path: 'user.relationTo',
      expected: USERS_COLLECTION_ID,
      actual: VERIFIED_COLLECTION_IDS.kaheeta_accounts,
    })
  })

  it('reports a changed create rule', () => {
    const live = withCollection(validLive, 'kaheeta_budgets', (collection) => {
      collection.createRule = '@request.auth.id != ""'
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_budgets',
      kind: 'rule-mismatch',
      path: 'rules.create',
      expected: USER_SCOPED_RULES.create,
      actual: '@request.auth.id != ""',
    })
  })

  it('accepts a known index whose formatting differs from the contract', () => {
    const live = withCollection(validLive, 'kaheeta_transactions', (collection) => {
      collection.indexes = collection.indexes.map((index) =>
        index.replace(' ON ', '\n  ON   ').replace(/, /g, ',\n\t'),
      )
    })

    expect(auditSchema(BACKEND_CONTRACT, live).drifts).toEqual([])
  })

  it('reports an absent index', () => {
    const live = withCollection(validLive, 'kaheeta_transactions', (collection) => {
      collection.indexes = collection.indexes.filter(
        (index) => !index.includes('idx_transactions_user_legacy'),
      )
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_transactions',
      kind: 'missing-index',
      path: 'indexes',
      expected:
        'CREATE INDEX `idx_transactions_user_legacy` ON `kaheeta_transactions` (`user`, `legacy_id`)',
      actual: null,
    })
  })

  it('reports an unexpected extra index', () => {
    const extra = 'CREATE INDEX `idx_transactions_extra` ON `kaheeta_transactions` (`notes`)'
    const live = withCollection(validLive, 'kaheeta_transactions', (collection) => {
      collection.indexes = [...collection.indexes, extra]
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_transactions',
      kind: 'unexpected-index',
      path: 'indexes',
      expected: null,
      actual: extra,
    })
  })
})

describe('formatAudit', () => {
  it('marks every clean collection and ends with the no-drift summary', () => {
    const output = formatAudit(auditSchema(BACKEND_CONTRACT, validLive))
    const lines = output.trim().split('\n')

    for (const name of CONTRACT_COLLECTION_NAMES) expect(output).toContain(`✓ ${name}`)
    expect(output).not.toContain('✗')
    expect(lines.at(-1)).toBe('Result: no drift.')
  })

  it('marks drifted collections, explains a missing field and quotes values', () => {
    const live = withCollection(validLive, 'kaheeta_transactions', (collection) => {
      collection.fields = collection.fields.filter((field) => field.name !== 'source')
      fieldOf(collection, 'amount').min = 0
    })
    const output = formatAudit(auditSchema(BACKEND_CONTRACT, live))
    const lines = output.trim().split('\n')

    expect(output).toContain('✗ kaheeta_transactions')
    expect(output).toContain('✓ kaheeta_accounts')
    expect(output).toContain('kaheeta_transactions.source')
    expect(output).toContain('field is missing')
    expect(output).toContain('expected "select"')
    expect(output).toContain('expected 1, found 0')
    expect(lines.at(-1)).toBe('Result: 2 findings across 1 collection.')
  })

  it('quotes the expected and actual select value lists', () => {
    const live = withField(validLive, 'kaheeta_transactions', 'source', {
      values: ['manual', 'import'],
    })
    const output = formatAudit(auditSchema(BACKEND_CONTRACT, live))

    expect(output).toContain('expected ["manual", "import", "recurring"], found ["manual", "import"]')
  })

  it('renders a key absent from the live field as null', () => {
    const live = withCollection(validLive, 'kaheeta_transactions', (collection) => {
      delete fieldOf(collection, 'amount').onlyInt
    })
    const result = auditSchema(BACKEND_CONTRACT, live)

    expect(singleDrift(result)).toEqual({
      collection: 'kaheeta_transactions',
      kind: 'field-mismatch',
      path: 'amount.onlyInt',
      expected: true,
      actual: null,
    })
    expect(formatAudit(result)).toContain(
      'kaheeta_transactions.amount.onlyInt: expected true, found null',
    )
  })

  it('names a missing collection as missing from the backend', () => {
    const live = validLive.filter((collection) => collection.name !== 'kaheeta_categories')
    const output = formatAudit(auditSchema(BACKEND_CONTRACT, live))

    expect(output).toContain('✗ kaheeta_categories')
    expect(output).toContain('kaheeta_categories: collection is missing from the backend')
    expect(output.trim().split('\n').at(-1)).toBe('Result: 1 finding across 1 collection.')
  })
})

describe('auditSchema — determinism', () => {
  it('sorts drifts by collection then path and is stable across calls', () => {
    const live = withCollection(
      withCollection(validLive, 'kaheeta_accounts', (collection) => {
        fieldOf(collection, 'name').max = 99
      }),
      'kaheeta_transactions',
      (collection) => {
        fieldOf(collection, 'description').required = false
        fieldOf(collection, 'amount').onlyInt = false
      },
    )

    const first = auditSchema(BACKEND_CONTRACT, live)
    const second = auditSchema(BACKEND_CONTRACT, live)

    expect(first.drifts.map((drift) => `${drift.collection}.${drift.path}`)).toEqual([
      'kaheeta_accounts.name.max',
      'kaheeta_transactions.amount.onlyInt',
      'kaheeta_transactions.description.required',
    ])
    expect(second.drifts).toEqual(first.drifts)
  })
})
