import { writeFile } from 'fs/promises';
import { loadAllQueries } from '../../serving/query-logger.js';
import { createLogger } from '../../logger.js';

const log = createLogger('daily-stats');

export interface DailyStats {
  date: string;
  totalQueries: number;
  successRate: number;
  avgLatencyMs: number;
  byMode: Record<string, { count: number; successRate: number }>;
  byConfidence: Record<string, number>;
  byErrorType: Record<string, number>;
  topDomains: { domain: string; count: number }[];
  topTables: { table: string; count: number }[];
  queryTimeline: { hour: number; count: number }[];
  timestamp: string;
}

export async function runDailyStats(): Promise<DailyStats> {
  const queryLog = await loadAllQueries();
  if (queryLog.length === 0) {
    return emptyStats();
  }

  const today = new Date().toISOString().split('T')[0];
  const todayEntries = queryLog.filter((q) => q.timestamp.startsWith(today));

  if (todayEntries.length === 0) {
    const stats = emptyStats();
    stats.date = today;
    return stats;
  }

  const successCount = todayEntries.filter((q) => q.success).length;

  // By mode
  const byMode: Record<string, { total: number; success: number }> = {};
  for (const q of todayEntries) {
    if (!byMode[q.mode]) byMode[q.mode] = { total: 0, success: 0 };
    byMode[q.mode].total++;
    if (q.success) byMode[q.mode].success++;
  }

  // Top domains
  const domainCounts = new Map<string, number>();
  for (const q of todayEntries) {
    for (const d of q.domains) {
      domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1);
    }
  }

  // Timeline by hour
  const hourCounts = new Array(24).fill(0);
  for (const q of todayEntries) {
    const hour = new Date(q.timestamp).getHours();
    hourCounts[hour]++;
  }

  // Confidence distribution
  const byConfidence: Record<string, number> = {};
  for (const q of todayEntries) {
    const conf = q.confidence ?? 'unknown';
    byConfidence[conf] = (byConfidence[conf] ?? 0) + 1;
  }

  // Error type distribution
  const byErrorType: Record<string, number> = {};
  for (const q of todayEntries) {
    if (q.errorType) byErrorType[q.errorType] = (byErrorType[q.errorType] ?? 0) + 1;
  }

  // Top tables
  const tableCounts = new Map<string, number>();
  for (const q of todayEntries) {
    for (const t of (q.usedTables ?? [])) {
      tableCounts.set(t, (tableCounts.get(t) ?? 0) + 1);
    }
  }

  // Average latency
  const latencies = todayEntries.filter((q) => q.latencyMs).map((q) => q.latencyMs!);
  const avgLatencyMs = latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;

  const stats: DailyStats = {
    date: today,
    totalQueries: todayEntries.length,
    successRate: successCount / todayEntries.length,
    avgLatencyMs,
    byMode: Object.fromEntries(
      Object.entries(byMode).map(([mode, data]) => [
        mode,
        { count: data.total, successRate: data.success / data.total },
      ]),
    ),
    byConfidence,
    byErrorType,
    topDomains: [...domainCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([domain, count]) => ({ domain, count })),
    topTables: [...tableCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([table, count]) => ({ table, count })),
    queryTimeline: hourCounts.map((count, hour) => ({ hour, count })).filter((h) => h.count > 0),
    timestamp: new Date().toISOString(),
  };

  await writeFile('data/daily_stats.json', JSON.stringify(stats, null, 2), 'utf-8');
  log.info('Daily stats generated', { total: stats.totalQueries, successRate: stats.successRate });

  return stats;
}

function emptyStats(): DailyStats {
  return {
    date: new Date().toISOString().split('T')[0],
    totalQueries: 0,
    successRate: 0,
    avgLatencyMs: 0,
    byMode: {},
    byConfidence: {},
    byErrorType: {},
    topDomains: [],
    topTables: [],
    queryTimeline: [],
    timestamp: new Date().toISOString(),
  };
}
