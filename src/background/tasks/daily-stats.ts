import { writeFile } from 'fs/promises';
import { loadAllQueries } from '../../serving/query-logger.js';
import { createLogger } from '../../logger.js';

const log = createLogger('daily-stats');

export interface DailyStats {
  date: string;
  totalQueries: number;
  successRate: number;
  byMode: Record<string, { count: number; successRate: number }>;
  topDomains: { domain: string; count: number }[];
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

  const stats: DailyStats = {
    date: today,
    totalQueries: todayEntries.length,
    successRate: successCount / todayEntries.length,
    byMode: Object.fromEntries(
      Object.entries(byMode).map(([mode, data]) => [
        mode,
        { count: data.total, successRate: data.success / data.total },
      ]),
    ),
    topDomains: [...domainCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([domain, count]) => ({ domain, count })),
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
    byMode: {},
    topDomains: [],
    queryTimeline: [],
    timestamp: new Date().toISOString(),
  };
}
