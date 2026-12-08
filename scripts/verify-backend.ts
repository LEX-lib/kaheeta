import process from 'node:process'

import type { BackendCollectionContract } from '../src/lib/pocketbase/backendContract'
import { BACKEND_CONTRACT } from '../src/lib/pocketbase/backendContract'
import type { LiveCollection, LiveField } from '../src/lib/pocketbase/schemaContract'
import { auditSchema, formatAudit } from '../src/lib/pocketbase/schemaContract'

/**
 * Backend schema drift audit CLI.
 *
 * Fetches the live collection configs from PocketBase (superuser-scoped) and
 * diffs them against `BACKEND_CONTRACT` using the pure auditor in
 * `src/lib/pocketbase/schemaContract.ts`. No records are read: the audit only
 * needs collection/field/rule/index definitions.
 *
 * Run it with `npm run verify:backend` (jiti) — imports are relative on
 * purpose so jiti does not need the `@/` path alias.
 *
 * Exit codes: 0 = no drift, 1 = drift found, 2 = usage/config/auth/network.
 */

const DEFAULT_BASE_URL = 'https://api.delveen.cc'
/** Contract collections are few; one page is enough and `skipTotal` keeps it cheap. */
const COLLECTIONS_PER_PAGE = 200

const EXIT_OK = 0
const EXIT_DRIFT = 1
const EXIT_ERROR = 2

const AUTH_PATH = '/api/collections/_superusers/auth-with-password'
const COLLECTIONS_PATH = '/api/collections'

const USAGE = `Usage: npm run verify:backend -- [options]

Diff the live PocketBase schema against the Kaheeta backend contract
(src/lib/pocketbase/backendContract.ts) and exit non-zero when they drift.

Options:
  --json                 Print the audit result as JSON instead of the text report.
  --collection <name>    Audit only this collection. Repeat the flag or pass a
                         comma-separated list to audit several.
  --url <url>            PocketBase base URL (overrides PB_URL).
  -h, --help             Show this message.

Environment (never printed):
  PB_URL                 PocketBase base URL. Falls back to VITE_API_BASE_URL,
                         then ${DEFAULT_BASE_URL}.
  PB_SUPERUSER_TOKEN     Superuser token. Takes precedence over email/password.
  PB_SUPERUSER_EMAIL     Superuser identity, used with PB_SUPERUSER_PASSWORD.
  PB_SUPERUSER_PASSWORD  Superuser password.

Exit codes: 0 no drift, 1 drift found, 2 usage/config/auth/network error.`

const AUTH_HINT =
  'Check PB_SUPERUSER_EMAIL and PB_SUPERUSER_PASSWORD (or PB_SUPERUSER_TOKEN).'
const COLLECTIONS_HINT =
  'Check that the URL points at a PocketBase instance and the superuser token is still valid.'

/** Expected failure: reported as a message, never a stack trace. Exits 2. */
class CliError extends Error {}

type Env = Record<string, string | undefined>

interface CliOptions {
  help: boolean
  json: boolean
  baseUrl?: string
  /** Raw `--collection` values, not yet split or validated. */
  collections: string[]
}

type Credentials =
  | { kind: 'token'; token: string }
  | { kind: 'password'; identity: string; password: string }

interface ResolvedConfig {
  baseUrl: string
  credentials: Credentials
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** `valueIndex` is the position of the token *after* the flag. */
function requireValue(argv: readonly string[], valueIndex: number, flag: string): string {
  const value = argv.at(valueIndex)
  if (value === undefined || value.startsWith('-')) {
    throw new CliError(`Option ${flag} needs a value.\nRun with --help for usage.`)
  }
  return value
}

/** Accepts repeated flags and comma-separated values; drops empties and duplicates. */
function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { help: false, json: false, collections: [] }
  let index = 0

  while (index < argv.length) {
    const arg = argv.at(index)
    index += 1
    if (arg === undefined) break

    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--url') {
      options.baseUrl = requireValue(argv, index, '--url')
      index += 1
    } else if (arg === '--collection') {
      options.collections.push(requireValue(argv, index, '--collection'))
      index += 1
    } else {
      throw new CliError(`Unknown option "${arg}".\nRun with --help for usage.`)
    }
  }

  return options
}

function splitCollections(values: readonly string[]): string[] {
  const names = new Set<string>()
  for (const value of values) {
    for (const part of value.split(',')) {
      const name = part.trim()
      if (name) names.add(name)
    }
  }
  return [...names]
}

/** Restrict the contract to the requested collections, preserving contract order. */
function selectContract(requested: readonly string[]): BackendCollectionContract[] {
  if (requested.length === 0) return BACKEND_CONTRACT

  const known = new Set(BACKEND_CONTRACT.map((collection) => collection.name))
  const unknown = requested.filter((name) => !known.has(name))
  if (unknown.length > 0) {
    throw new CliError(
      `Unknown collection${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.\n` +
        `Known collections: ${[...known].join(', ')}.\n` +
        'Run with --help for usage.',
    )
  }

  const wanted = new Set(requested)
  return BACKEND_CONTRACT.filter((collection) => wanted.has(collection.name))
}

function firstNonEmpty(...values: readonly (string | undefined)[]): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed) return trimmed
  }
  return undefined
}

function normalizeBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new CliError(
      `Invalid PocketBase URL "${raw}". Expected something like ${DEFAULT_BASE_URL}.`,
    )
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CliError(`Invalid PocketBase URL "${raw}". Only http and https are supported.`)
  }
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${path}`
}

function resolveConfig(options: CliOptions, env: Env): ResolvedConfig {
  const baseUrl = normalizeBaseUrl(
    options.baseUrl ?? firstNonEmpty(env.PB_URL, env.VITE_API_BASE_URL) ?? DEFAULT_BASE_URL,
  )

  const token = firstNonEmpty(env.PB_SUPERUSER_TOKEN)
  if (token) return { baseUrl, credentials: { kind: 'token', token } }

  const identity = firstNonEmpty(env.PB_SUPERUSER_EMAIL)
  const password = env.PB_SUPERUSER_PASSWORD
  if (identity && password) return { baseUrl, credentials: { kind: 'password', identity, password } }

  const missing = [
    identity ? undefined : 'PB_SUPERUSER_EMAIL',
    password ? undefined : 'PB_SUPERUSER_PASSWORD',
  ].filter((name): name is string => name !== undefined)

  const detail =
    missing.length === 2
      ? 'Set PB_SUPERUSER_TOKEN, or both PB_SUPERUSER_EMAIL and PB_SUPERUSER_PASSWORD.'
      : `${missing.join(' and ')} is not set (the email and password go together).`

  throw new CliError(`Missing superuser credentials: ${detail}\nNo request was sent.`)
}

function pocketBaseMessage(body: unknown): string {
  if (isRecord(body)) {
    const message = body.message
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  return 'no error message returned'
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

async function sendJson(url: string, init: RequestInit, failureHint: string): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    throw new CliError(`Could not reach ${url}: ${reason}\n${failureHint}`)
  }

  const body = await readJson(response)
  if (!response.ok) {
    throw new CliError(
      `Request to ${url} failed with HTTP ${response.status}: ${pocketBaseMessage(body)}\n${failureHint}`,
    )
  }
  return body
}

function pickToken(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined
  const token = body.token
  return typeof token === 'string' && token ? token : undefined
}

async function authenticate(config: ResolvedConfig): Promise<string> {
  const { credentials } = config
  if (credentials.kind === 'token') return credentials.token

  const body = await sendJson(
    `${config.baseUrl}${AUTH_PATH}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: credentials.identity, password: credentials.password }),
    },
    AUTH_HINT,
  )

  const token = pickToken(body)
  if (!token) {
    throw new CliError(
      `Superuser authentication succeeded but the response had no token.\n${AUTH_HINT}`,
    )
  }
  return token
}

function isLiveField(value: unknown): value is LiveField {
  return isRecord(value) && typeof value.name === 'string'
}

function toRule(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function pickStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

/** Map one `/api/collections` item into the auditor's `LiveCollection` shape. */
function toLiveCollection(value: unknown): LiveCollection | undefined {
  if (!isRecord(value)) return undefined
  const { id, name } = value
  if (typeof id !== 'string' || typeof name !== 'string') return undefined

  return {
    id,
    name,
    type: typeof value.type === 'string' ? value.type : '',
    fields: Array.isArray(value.fields) ? value.fields.filter(isLiveField) : [],
    listRule: toRule(value.listRule),
    viewRule: toRule(value.viewRule),
    createRule: toRule(value.createRule),
    updateRule: toRule(value.updateRule),
    deleteRule: toRule(value.deleteRule),
    indexes: pickStringList(value.indexes),
  }
}

/**
 * Fetch every collection config, not just the audited subset: relation fields
 * are checked against live collection IDs, so a `--collection` subset audit
 * still needs the relation targets (e.g. `kaheeta_accounts`) present in the
 * map. `auditSchema` ignores collections that are absent from the contract.
 */
async function fetchCollections(baseUrl: string, token: string): Promise<LiveCollection[]> {
  const url = `${baseUrl}${COLLECTIONS_PATH}?perPage=${COLLECTIONS_PER_PAGE}&skipTotal=1`
  const body = await sendJson(url, { headers: { Authorization: token } }, COLLECTIONS_HINT)

  if (!isRecord(body) || !Array.isArray(body.items)) {
    throw new CliError(
      `Unexpected response from ${url}: expected a JSON body with an "items" array.`,
    )
  }

  const collections: LiveCollection[] = []
  for (const item of body.items) {
    const collection = toLiveCollection(item)
    if (collection) collections.push(collection)
  }
  return collections
}

async function main(argv: readonly string[]): Promise<number> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(USAGE)
    return EXIT_OK
  }

  const requested = splitCollections(options.collections)
  if (options.collections.length > 0 && requested.length === 0) {
    throw new CliError(
      'Option --collection needs at least one non-empty collection name.\nRun with --help for usage.',
    )
  }

  const contract = selectContract(requested)
  const config = resolveConfig(options, process.env)
  const token = await authenticate(config)
  const live = await fetchCollections(config.baseUrl, token)
  const result = auditSchema(contract, live)

  console.log(options.json ? JSON.stringify(result, null, 2) : formatAudit(result))
  return result.ok ? EXIT_OK : EXIT_DRIFT
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code
  })
  .catch((error: unknown) => {
    if (error instanceof CliError) {
      console.error(error.message)
    } else {
      console.error(error)
    }
    process.exitCode = EXIT_ERROR
  })
