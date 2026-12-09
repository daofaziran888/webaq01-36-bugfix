import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'enviro-monitor-desk:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (!hasStorage()) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  // 多页面（多标签）共用 localStorage：每次都取最新落盘数据，避免一个页面
  // 拿旧缓存把另一个页面刚补录的数据覆盖掉。
  if (hasStorage()) {
    cache = readStorage()
    return cache
  }
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[], options: { replace?: boolean } = {}): void {
  if (!hasStorage()) {
    cache = { ...allRows(), [key]: rows }
    return
  }
  // 多页面并发写入时按「id + 登记编号 + 字段」合并：不把另一页刚补录的数据
  // 一起覆盖掉，同一登记编号也不会因为两边同时新登记而出现两条。
  const current = readStorage()
  const existing = current[key] ?? []
  const merged = new Map<string, EntryRow>()
  for (const row of rows) {
    const keyOfRow = registrationKey(row)
    const previous = existing.find((item) => registrationKey(item) === keyOfRow)
      ?? existing.find((item) => registrationOf(item) === registrationOf(row) && registrationOf(row) !== '')
    merged.set(keyOfRow, mergeIntoExisting(previous, row))
  }
  const next: EntryRow[] = []
  const keptRegistrations = new Set<string>()
  for (const row of merged.values()) {
    const registration = registrationOf(row)
    if (registration) {
      if (keptRegistrations.has(registration)) continue
      keptRegistrations.add(registration)
    }
    next.push(row)
  }
  if (!options.replace) {
    // 别的页面新增、本次数组里还没读到的行要保留，不能因为一次写入就丢掉。
    for (const row of existing) {
      const registration = registrationOf(row)
      const known = next.some((item) => Number(item.id) === Number(row.id))
      if (known) continue
      if (registration && keptRegistrations.has(registration)) continue
      next.push(row)
      if (registration) keptRegistrations.add(registration)
    }
  }
  const payload = { ...current, [key]: next }
  cache = payload
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
}

function registrationOf(row: EntryRow): string {
  return String(row['登记编号'] ?? '').trim()
}

function registrationKey(row: EntryRow): string {
  const registration = registrationOf(row)
  return registration ? `${row.id}:${registration}` : String(row.id)
}

function mergeIntoExisting(previous: EntryRow | undefined, row: EntryRow): EntryRow {
  if (!previous) return row
  const merged: EntryRow = { ...previous }
  for (const [field, value] of Object.entries(row)) {
    // 空值不覆盖另一页已经落盘的有效值。
    if (String(value ?? '').trim() !== '') merged[field] = value
  }
  merged.id = Number(previous.id) || Number(row.id)
  return merged
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  // 重置要真正清空该模块，不能和旧数据合并。
  saveRows(key, rows, { replace: true })
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}
