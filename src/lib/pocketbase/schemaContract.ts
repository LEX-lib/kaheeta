import type {
  BackendCollectionContract,
  BackendFieldContract,
  BackendRuleName,
} from './backendContract'

/**
 * Pure drift auditor for the Kaheeta finance backend contract.
 *
 * No network, no PocketBase client: the caller fetches collection configs and
 * hands them in. The CLI wrapper lives in `scripts/verify-backend.ts`; unit
 * tests feed recorded snapshots from `pocketbase/schema/`.
 *
 * Only the fields declared in the contract are checked. PocketBase's own
 * `id`/`created`/`updated` columns are ignored so the contract stays readable.
 */

export const SYSTEM_FIELD_NAMES: ReadonlySet<string> = new Set(['id', 'created', 'updated'])

const USERS_COLLECTION_ID = '_pb_users_auth_'

export interface LiveField {
  name: string
  [key: string]: unknown
}

export interface LiveCollection {
  id: string
  name: string
  type: string
  fields: LiveField[]
  listRule: string | null
  viewRule: string | null
  createRule: string | null
  updateRule: string | null
  deleteRule: string | null
  indexes: string[]
}

export type SchemaDriftKind =
  | 'missing-collection'
  | 'collection-type'
  | 'missing-field'
  | 'unexpected-field'
  | 'field-mismatch'
  | 'rule-mismatch'
  | 'missing-index'
  | 'unexpected-index'

export type DriftValue = string | number | boolean | readonly string[] | null

export interface SchemaDrift {
  collection: string
  kind: SchemaDriftKind
  /** Dot path inside the collection, e.g. `amount.required` or `rules.create`. */
  path: string
  expected: DriftValue
  actual: DriftValue
}

export interface SchemaAuditResult {
  ok: boolean
  collections: string[]
  drifts: SchemaDrift[]
}

const RULE_NAMES: readonly BackendRuleName[] = ['list', 'view', 'create', 'update', 'delete']

const RULE_KEYS: Record<BackendRuleName, keyof LiveCollection> = {
  list: 'listRule',
  view: 'viewRule',
  create: 'createRule',
  update: 'updateRule',
  delete: 'deleteRule',
}

/** Field keys compared when the contract declares them (i.e. not `undefined`). */
const FIELD_KEYS = [
  'type',
  'required',
  'min',
  'max',
  'pattern',
  'onlyInt',
  'maxSelect',
  'minSelect',
  'maxSize',
  'protected',
  'cascadeDelete',
] as const

/**
 * SQL is whitespace-insensitive but formatting is not stable across PocketBase
 * versions and hand-written `update_collection` payloads, so compare on a
 * collapsed form rather than the raw string.
 */
export function normalizeIndex(index: string): string {
  return index.trim().replace(/\s+/g, ' ')
}

function normalizeSet(values: readonly unknown[]): string[] {
  return values.map((value) => String(value)).sort()
}

export interface AuditOptions {
  /** Live collection name → PocketBase ID, used to resolve relation targets. */
  collectionIds?: ReadonlyMap<string, string>
}

function relationTargetId(
  target: NonNullable<BackendFieldContract['relationTo']>,
  options: AuditOptions,
): string | undefined {
  if (target === 'users') return USERS_COLLECTION_ID
  return options.collectionIds?.get(target)
}

function compareField(
  collection: string,
  expected: BackendFieldContract,
  actual: LiveField,
  options: AuditOptions,
): SchemaDrift[] {
  const drifts: SchemaDrift[] = []
  const push = (path: string, expectedValue: DriftValue, actualValue: DriftValue) => {
    drifts.push({
      collection,
      kind: 'field-mismatch',
      path,
      expected: expectedValue,
      // A key absent from the live field is "not set", which JSON needs to be `null`.
      actual: actualValue === undefined ? null : actualValue,
    })
  }

  for (const key of FIELD_KEYS) {
    const expectedValue = expected[key]
    if (expectedValue === undefined) continue
    const actualValue = actual[key]
    if (actualValue !== expectedValue) {
      push(`${expected.name}.${key}`, expectedValue as DriftValue, actualValue as DriftValue)
    }
  }

  for (const key of ['values', 'mimeTypes'] as const) {
    const expectedValue = expected[key]
    if (expectedValue === undefined) continue
    const actualValue = actual[key]
    const actualList = Array.isArray(actualValue) ? (actualValue as unknown[]) : []
    const expectedList = [...expectedValue]
    if (normalizeSet(expectedList).join('|') !== normalizeSet(actualList).join('|')) {
      push(`${expected.name}.${key}`, expectedList, actualList as DriftValue)
    }
  }

  if (expected.relationTo) {
    const expectedId = relationTargetId(expected.relationTo, options)
    const actualId = typeof actual.collectionId === 'string' ? actual.collectionId : null
    if (expectedId !== undefined && actualId !== expectedId) {
      push(`${expected.name}.relationTo`, expectedId, actualId)
    }
  }

  return drifts
}

function auditCollection(
  contract: BackendCollectionContract,
  live: LiveCollection,
  options: AuditOptions,
): SchemaDrift[] {
  const drifts: SchemaDrift[] = []
  const collection = contract.name

  if (live.type !== contract.type) {
    drifts.push({ collection, kind: 'collection-type', path: 'type', expected: contract.type, actual: live.type })
  }

  const liveFields = new Map<string, LiveField>()
  for (const field of live.fields) {
    if (!SYSTEM_FIELD_NAMES.has(field.name)) liveFields.set(field.name, field)
  }

  for (const expectedField of contract.fields) {
    const actualField = liveFields.get(expectedField.name)
    if (!actualField) {
      drifts.push({
        collection,
        kind: 'missing-field',
        path: expectedField.name,
        expected: expectedField.type,
        actual: null,
      })
      continue
    }
    liveFields.delete(expectedField.name)
    drifts.push(...compareField(collection, expectedField, actualField, options))
  }

  for (const orphan of liveFields.values()) {
    drifts.push({
      collection,
      kind: 'unexpected-field',
      path: orphan.name,
      expected: null,
      actual: typeof orphan.type === 'string' ? orphan.type : null,
    })
  }

  for (const rule of RULE_NAMES) {
    const expectedRule = contract.rules[rule]
    const actualRule = live[RULE_KEYS[rule]] as string | null
    if (expectedRule !== actualRule) {
      drifts.push({
        collection,
        kind: 'rule-mismatch',
        path: `rules.${rule}`,
        expected: expectedRule,
        actual: actualRule,
      })
    }
  }

  const liveIndexes = new Map<string, string>()
  for (const index of live.indexes) liveIndexes.set(normalizeIndex(index), index)

  for (const expectedIndex of contract.indexes) {
    const key = normalizeIndex(expectedIndex)
    if (!liveIndexes.has(key)) {
      drifts.push({ collection, kind: 'missing-index', path: 'indexes', expected: expectedIndex, actual: null })
    }
    liveIndexes.delete(key)
  }

  for (const orphanIndex of liveIndexes.values()) {
    drifts.push({ collection, kind: 'unexpected-index', path: 'indexes', expected: null, actual: orphanIndex })
  }

  return drifts
}

/** Audit every collection in the contract against the live configs. */
export function auditSchema(
  contract: readonly BackendCollectionContract[],
  live: readonly LiveCollection[],
  options: AuditOptions = {},
): SchemaAuditResult {
  const liveByName = new Map<string, LiveCollection>()
  const collectionIds = new Map<string, string>(options.collectionIds ?? [])
  for (const collection of live) {
    liveByName.set(collection.name, collection)
    if (!collectionIds.has(collection.name)) collectionIds.set(collection.name, collection.id)
  }

  const resolvedOptions: AuditOptions = { ...options, collectionIds }
  const drifts: SchemaDrift[] = []

  for (const expectedCollection of contract) {
    const liveCollection = liveByName.get(expectedCollection.name)
    if (!liveCollection) {
      drifts.push({
        collection: expectedCollection.name,
        kind: 'missing-collection',
        path: '',
        expected: expectedCollection.type,
        actual: null,
      })
      continue
    }
    drifts.push(...auditCollection(expectedCollection, liveCollection, resolvedOptions))
  }

  drifts.sort((a, b) => a.collection.localeCompare(b.collection) || a.path.localeCompare(b.path))

  return {
    ok: drifts.length === 0,
    collections: contract.map((collection) => collection.name),
    drifts,
  }
}

function quote(value: DriftValue): string {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => quote(String(item))).join(', ')}]`
  return String(value)
}

/** Human-readable report for the CLI. Deterministic, safe to paste in a PR. */
export function formatAudit(result: SchemaAuditResult): string {
  const lines: string[] = []
  const drifted = new Set(result.drifts.map((drift) => drift.collection))
  lines.push(
    `Backend schema audit — ${result.collections.length} collection${result.collections.length === 1 ? '' : 's'}`,
  )

  for (const name of result.collections) {
    lines.push(`${drifted.has(name) ? '✗' : '✓'} ${name}`)
  }

  for (const drift of result.drifts) {
    const where = drift.path ? `${drift.collection}.${drift.path}` : drift.collection
    if (drift.kind === 'missing-collection') {
      lines.push(`  - ${where}: collection is missing from the backend`)
    } else if (drift.kind === 'missing-field') {
      lines.push(`  - ${where}: field is missing (expected ${quote(drift.expected)})`)
    } else if (drift.kind === 'unexpected-field') {
      lines.push(`  - ${where}: field is not in the contract (found ${quote(drift.actual)})`)
    } else if (drift.kind === 'missing-index') {
      lines.push(`  - ${where}: index is missing: ${quote(drift.expected)}`)
    } else if (drift.kind === 'unexpected-index') {
      lines.push(`  - ${where}: index is not in the contract: ${quote(drift.actual)}`)
    } else {
      lines.push(`  - ${where}: expected ${quote(drift.expected)}, found ${quote(drift.actual)}`)
    }
  }

  lines.push(
    result.ok
      ? 'Result: no drift.'
      : `Result: ${result.drifts.length} finding${result.drifts.length === 1 ? '' : 's'} across ${drifted.size} collection${drifted.size === 1 ? '' : 's'}.`,
  )

  return lines.join('\n')
}
