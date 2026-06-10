import { config } from '../config.js';

interface QAPair {
  query: string;
  answer: string;
  sql?: string;
  timestamp: number;
}

interface CachedResult {
  query: string;
  result: unknown;
  cachedAt: number;
}

const CACHE_TTL_MS = config.limits.sessionCacheTtlMs;

interface SessionData {
  history: QAPair[];
  resultCache: Map<string, CachedResult>;
  createdAt: number;
  lastAccessAt: number;
}

export interface SessionStore {
  getHistory(sessionId: string, maxRounds?: number): QAPair[];
  addRound(sessionId: string, query: string, answer: string, sql?: string): void;
  getCachedResult(sessionId: string, query: string): unknown | null;
  setCachedResult(sessionId: string, query: string, result: unknown): void;
  clearSession(sessionId: string): void;
  getSessionCount(): number;
}

class InMemorySessionStore implements SessionStore {
  private sessions = new Map<string, SessionData>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.startCleanup();
  }

  private startCleanup(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.cleanup(), 60_000);
    this.cleanupTimer.unref();
  }

  stopCleanup(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [id, data] of this.sessions) {
      if (now - data.lastAccessAt > config.limits.sessionTtlMs) {
        this.sessions.delete(id);
      }
    }
  }

  private getOrCreate(sessionId: string): SessionData {
    let data = this.sessions.get(sessionId);
    if (!data) {
      data = { history: [], resultCache: new Map(), createdAt: Date.now(), lastAccessAt: Date.now() };
      this.sessions.set(sessionId, data);
    }
    data.lastAccessAt = Date.now();
    return data;
  }

  getHistory(sessionId: string, maxRounds = 2): QAPair[] {
    const data = this.getOrCreate(sessionId);
    return data.history.slice(-maxRounds);
  }

  addRound(sessionId: string, query: string, answer: string, sql?: string): void {
    const data = this.getOrCreate(sessionId);
    data.history.push({ query, answer, sql, timestamp: Date.now() });
    if (data.history.length > 10) {
      data.history = data.history.slice(-10);
    }
  }

  getCachedResult(sessionId: string, query: string): unknown | null {
    const data = this.sessions.get(sessionId);
    if (!data) return null;

    const key = query.toLowerCase().trim();
    const cached = data.resultCache.get(key);
    if (!cached) return null;

    if (Date.now() - cached.cachedAt > CACHE_TTL_MS) {
      data.resultCache.delete(key);
      return null;
    }

    return cached.result;
  }

  setCachedResult(sessionId: string, query: string, result: unknown): void {
    const data = this.getOrCreate(sessionId);
    const key = query.toLowerCase().trim();
    data.resultCache.set(key, { query, result, cachedAt: Date.now() });
  }

  clearSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  getSessionCount(): number {
    return this.sessions.size;
  }
}

// Singleton — swap with Redis implementation via setSessionStore()
let store: SessionStore = new InMemorySessionStore();

export function setSessionStore(newStore: SessionStore): void {
  store = newStore;
}

export function getSessionStore(): SessionStore {
  return store;
}

// Convenience exports for backward compatibility
export function getHistory(sessionId: string, maxRounds = 2) {
  return store.getHistory(sessionId, maxRounds);
}

export function addRound(sessionId: string, query: string, answer: string, sql?: string) {
  return store.addRound(sessionId, query, answer, sql);
}

export function getCachedResult(sessionId: string, query: string) {
  return store.getCachedResult(sessionId, query);
}

export function setCachedResult(sessionId: string, query: string, result: unknown) {
  return store.setCachedResult(sessionId, query, result);
}

export function clearSession(sessionId: string) {
  return store.clearSession(sessionId);
}

export function getSessionCount() {
  return store.getSessionCount();
}

export function getLastSuccessQuery(sessionId: string): { query: string; sql: string } | null {
  const history = store.getHistory(sessionId, 1);
  if (history.length === 0 || !history[0].sql) return null;
  return { query: history[0].query, sql: history[0].sql };
}

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  const lower = text.toLowerCase();
  // Word-level for latin text
  for (const w of lower.split(/\s+/)) if (w.length > 0) tokens.add(w);
  // Bigram for CJK characters
  const cjk = lower.replace(/[^一-鿿]/g, '');
  for (let i = 0; i < cjk.length - 1; i++) tokens.add(cjk.slice(i, i + 2));
  return tokens;
}

function simpleOverlap(a: string, b: string): number {
  const setA = tokenize(a);
  const setB = tokenize(b);
  let overlap = 0;
  for (const w of setA) if (setB.has(w)) overlap++;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : overlap / union;
}

export function isSimilarToLastQuery(sessionId: string, query: string, threshold = 0.65): boolean {
  const last = getLastSuccessQuery(sessionId);
  if (!last) return false;
  return simpleOverlap(query, last.query) >= threshold;
}

// Legacy exports (no-ops now — cleanup is handled internally by InMemorySessionStore)
export function startSessionCleanup(): void {}
export function stopSessionCleanup(): void {}
