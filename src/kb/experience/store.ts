import { readFile, writeFile } from 'fs/promises';
import { config } from '../../config.js';
import { embed } from '../vector/embedding.js';
import type { ExperienceEntry } from '../../types/kb.js';

let entries: ExperienceEntry[] = [];

export async function loadExperience(): Promise<void> {
  try {
    const raw = await readFile(config.paths.experienceKb, 'utf-8');
    entries = JSON.parse(raw);
  } catch {
    entries = [];
  }
}

export async function saveExperience(): Promise<void> {
  await writeFile(config.paths.experienceKb, JSON.stringify(entries, null, 2), 'utf-8');
}

const MAX_ENTRIES = 2000;

export function addEntry(entry: ExperienceEntry): void {
  entries.push(entry);
  evictIfNeeded();
}

export async function addEntryWithEmbedding(entry: ExperienceEntry): Promise<void> {
  try {
    entry.embedding = await embed(entry.query);
  } catch {
    // embedding unavailable, entry still usable via BM25
  }
  entries.push(entry);
  evictIfNeeded();
}

function evictIfNeeded(): void {
  if (entries.length <= MAX_ENTRIES) return;

  // Evict oldest unverified entries first
  const unverified = entries
    .map((e, i) => ({ entry: e, index: i }))
    .filter((e) => !e.entry.verified)
    .sort((a, b) => new Date(a.entry.createdAt).getTime() - new Date(b.entry.createdAt).getTime());

  const toRemove = entries.length - MAX_ENTRIES;
  const removeIndices = new Set(unverified.slice(0, toRemove).map((e) => e.index));

  entries = entries.filter((_, i) => !removeIndices.has(i));
}

export function isDuplicate(query: string, threshold = 0.95): boolean {
  const normalized = query.toLowerCase().trim();
  return entries.some((e) => {
    const existing = e.query.toLowerCase().trim();
    if (existing === normalized) return true;
    return levenshteinSimilarity(existing, normalized) > threshold;
  });
}

export async function isDuplicateSemantic(query: string, embedding: number[], threshold = 0.95): Promise<boolean> {
  if (isDuplicate(query)) return true;
  if (embedding.length === 0) return false;

  for (const e of entries) {
    if (!e.embedding || e.embedding.length !== embedding.length) continue;
    if (cosineSimilarity(embedding, e.embedding) >= threshold) return true;
  }
  return false;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function levenshteinSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  if (longer.length === 0) return 1;

  const costs = new Array(shorter.length + 1);
  for (let i = 0; i <= shorter.length; i++) costs[i] = i;

  for (let i = 1; i <= longer.length; i++) {
    let lastValue = i;
    for (let j = 1; j <= shorter.length; j++) {
      const newValue = longer[i - 1] === shorter[j - 1]
        ? costs[j - 1]
        : Math.min(costs[j - 1], lastValue, costs[j]) + 1;
      costs[j - 1] = lastValue;
      lastValue = newValue;
    }
    costs[shorter.length] = lastValue;
  }

  return 1 - costs[shorter.length] / longer.length;
}

export function getById(id: string): ExperienceEntry | undefined {
  return entries.find((e) => e.id === id);
}

export function getAllEntries(): ExperienceEntry[] {
  return entries;
}

export function updateEntry(id: string, updates: Partial<ExperienceEntry>): void {
  const entry = entries.find((e) => e.id === id);
  if (entry) {
    Object.assign(entry, updates);
  }
}

export function removeEntry(id: string): boolean {
  const idx = entries.findIndex((e) => e.id === id);
  if (idx >= 0) {
    entries.splice(idx, 1);
    return true;
  }
  return false;
}

const VERIFICATION_SESSION_THRESHOLD = 3;
const DECAY_FAILURE_THRESHOLD = 3;

export function incrementHit(id: string, sessionId?: string): void {
  const entry = entries.find((e) => e.id === id);
  if (entry) {
    entry.hitCount++;
    entry.lastHitAt = new Date().toISOString();

    if (sessionId) {
      if (!entry.hitSessions) entry.hitSessions = [];
      if (!entry.hitSessions.includes(sessionId)) {
        entry.hitSessions.push(sessionId);
      }
    }

    // Verify only when hit by >= N distinct sessions
    const uniqueSessions = entry.hitSessions?.length ?? 0;
    if (!entry.verified && uniqueSessions >= VERIFICATION_SESSION_THRESHOLD) {
      entry.verified = true;
    }

    entry.consecutiveFailures = 0;
  }
}

export function recordFailure(id: string): void {
  const entry = entries.find((e) => e.id === id);
  if (!entry) return;

  const failures = (entry.consecutiveFailures ?? 0) + 1;
  entry.consecutiveFailures = failures;

  if (entry.verified && failures >= DECAY_FAILURE_THRESHOLD) {
    entry.verified = false;
    entry.consecutiveFailures = 0;
  }
}
