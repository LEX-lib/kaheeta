import type { ListResult, RecordFullListOptions, RecordListOptions } from 'pocketbase'
import { pb } from './index'

const STORAGE_KEY = 'kaheeta:perf-baseline'
const SESSION_KEY_PREFIX = 'kaheeta:perf-session:'

interface PerfRecord {
  collection: string
  payloadBytes: number
  durationMs: number
  recordCount: number
  timestamp: string
}

/**
 * Record a list read in the perf ring buffer. Never logs record content —
 * only counts and payload sizes (T-36-01).
 */
function recordPerf(
  collection: string,
  recordCount: number,
  payloadBytes: number,
  durationMs: number,
): void {
  const sessionFlag = SESSION_KEY_PREFIX + collection
  try {
    if (sessionStorage.getItem(sessionFlag)) return
    sessionStorage.setItem(sessionFlag, '1')
    console.info(
      `[kaheeta:perf] ${collection}: ${recordCount} records, ${payloadBytes} bytes (proxy), ${durationMs}ms`,
    )
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      const stored: Record<string, PerfRecord[]> = raw ? JSON.parse(raw) : {}
      const ring = stored[collection] ?? []
      ring.push({
        collection,
        payloadBytes,
        durationMs,
        recordCount,
        timestamp: new Date().toISOString(),
      })
      if (ring.length > 5) ring.shift()
      stored[collection] = ring
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
    } catch {
      // localStorage may fail (private mode / quota) — non-fatal
    }
  } catch {
    // sessionStorage may also throw in private mode — skip instrumentation silently
  }
}

export async function instrumentedGetFullList<T>(
  collection: string,
  options: RecordFullListOptions,
): Promise<T[]> {
  const markStart = `perf:${collection}:start`
  const markEnd = `perf:${collection}:end`
  const measureName = `perf:${collection}`

  performance.mark(markStart)
  const records = await pb.collection(collection).getFullList<T>(options)
  performance.mark(markEnd)
  const measure = performance.measure(measureName, markStart, markEnd)

  recordPerf(collection, records.length, JSON.stringify(records).length, Math.round(measure.duration))
  return records
}

/**
 * Paginated list read with the same perf instrumentation as the full-list
 * helper. Returns the complete `ListResult` so callers can drive a Paginator.
 */
export async function instrumentedGetList<T>(
  collection: string,
  page: number,
  perPage: number,
  options: RecordListOptions = {},
): Promise<ListResult<T>> {
  const markStart = `perf:${collection}:page:${page}:start`
  const markEnd = `perf:${collection}:page:${page}:end`
  const measureName = `perf:${collection}:page:${page}`

  performance.mark(markStart)
  const result = await pb.collection(collection).getList<T>(page, perPage, options)
  performance.mark(markEnd)
  const measure = performance.measure(measureName, markStart, markEnd)

  const items = result.items ?? []
  recordPerf(collection, items.length, JSON.stringify(items).length, Math.round(measure.duration))
  return result
}
