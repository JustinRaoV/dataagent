import { config } from '../config.js';

interface CacheEntry {
  rows: Record<string, unknown>[];
  cachedAt: number;
}

const DEFAULT_TTL_MS = config.limits.sqlCacheTtlMs;
const MAX_ENTRIES = config.limits.sqlCacheMaxEntries;

const cache = new Map<string, CacheEntry>();

export function normalizeKey(sql: string): string {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim()
    .toLowerCase();
}

export function getCached(sql: string): Record<string, unknown>[] | null {
  const key = normalizeKey(sql);
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > DEFAULT_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.rows;
}

export function setCached(sql: string, rows: Record<string, unknown>[]): void {
  if (rows.length > 10_000) return; // don't cache huge results
  const key = normalizeKey(sql);
  cache.set(key, { rows, cachedAt: Date.now() });
  evict();
}

function evict(): void {
  if (cache.size <= MAX_ENTRIES) return;
  // Remove oldest entries
  const entries = [...cache.entries()].sort((a, b) => a[1].cachedAt - b[1].cachedAt);
  const toRemove = cache.size - MAX_ENTRIES;
  for (let i = 0; i < toRemove; i++) {
    cache.delete(entries[i][0]);
  }
}

export function clearSqlCache(): void {
  cache.clear();
}

export function sqlCacheStats(): { size: number; maxEntries: number; ttlMs: number } {
  return { size: cache.size, maxEntries: MAX_ENTRIES, ttlMs: DEFAULT_TTL_MS };
}
