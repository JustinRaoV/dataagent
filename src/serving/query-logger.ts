import { appendFile, readFile, stat } from 'fs/promises';

const LOG_PATH = 'data/query_log.jsonl';
const MAX_LOG_SIZE_BYTES = 10 * 1024 * 1024; // 10MB rotation threshold

export interface QueryLogEntry {
  query: string;
  sql: string;
  mode: string;
  domains: string[];
  success: boolean;
  sessionId?: string;
  userRole?: string;
  tokensUsed?: number;
  costUsd?: number;
  latencyMs?: number;
  errorType?: string;
  usedTables?: string[];
  confidence?: string;
  timestamp: string;
}

export async function logQuery(entry: QueryLogEntry): Promise<void> {
  const line = JSON.stringify(entry) + '\n';
  await appendFile(LOG_PATH, line, 'utf-8');

  // Check size for rotation
  try {
    const stats = await stat(LOG_PATH);
    if (stats.size > MAX_LOG_SIZE_BYTES) {
      await rotateLog();
    }
  } catch {
    // stat failed, skip rotation check
  }
}

export async function loadAllQueries(): Promise<QueryLogEntry[]> {
  try {
    const raw = await readFile(LOG_PATH, 'utf-8');
    return raw.trim().split('\n')
      .filter((l) => l.length > 0)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((e): e is QueryLogEntry => e !== null);
  } catch {
    return [];
  }
}

export async function getRecentQueries(n = 100): Promise<QueryLogEntry[]> {
  try {
    const raw = await readFile(LOG_PATH, 'utf-8');
    const lines = raw.trim().split('\n').filter((l) => l.length > 0);
    const recent = lines.slice(-n);
    return recent.map((line) => {
      try {
        return JSON.parse(line) as QueryLogEntry;
      } catch {
        return null;
      }
    }).filter((e): e is QueryLogEntry => e !== null);
  } catch {
    return [];
  }
}

async function rotateLog(): Promise<void> {
  const { rename } = await import('fs/promises');
  const backupPath = `${LOG_PATH}.${Date.now()}.bak`;
  try {
    await rename(LOG_PATH, backupPath);
  } catch {
    // rename failed, skip
  }
}
