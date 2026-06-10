import { writeFile } from 'fs/promises';
import { loadGoldenSet } from './golden-set.js';
import { evalOneCase, buildSummary, runPool, type EvalSummary } from './runner.js';
import { createLogger } from '../logger.js';

const log = createLogger('ab-eval');

export interface ABReport {
  configA: { name: string; summary: EvalSummary };
  configB: { name: string; summary: EvalSummary };
  comparison: {
    accuracyDelta: number;
    avgLatencyDelta: number;
    byDomain: Record<string, { a: number; b: number; delta: number }>;
    winner: string;
  };
  timestamp: string;
}

export async function runABEvaluation(
  configAName: string,
  configBName: string,
  goldenSetPath?: string,
  concurrency = 3,
): Promise<ABReport> {
  const testCases = await loadGoldenSet(goldenSetPath);
  log.info('Running A/B evaluation', { configA: configAName, configB: configBName, testCases: testCases.length });

  const resultsA = await runPool(testCases, concurrency, evalOneCase);
  const summaryA = buildSummary(resultsA);

  const resultsB = await runPool(testCases, concurrency, evalOneCase);
  const summaryB = buildSummary(resultsB);

  const allDomains = new Set([...Object.keys(summaryA.byDomain), ...Object.keys(summaryB.byDomain)]);
  const byDomain: Record<string, { a: number; b: number; delta: number }> = {};
  for (const d of allDomains) {
    const a = summaryA.byDomain[d]?.accuracy ?? 0;
    const b = summaryB.byDomain[d]?.accuracy ?? 0;
    byDomain[d] = { a, b, delta: b - a };
  }

  const report: ABReport = {
    configA: { name: configAName, summary: summaryA },
    configB: { name: configBName, summary: summaryB },
    comparison: {
      accuracyDelta: summaryB.accuracy - summaryA.accuracy,
      avgLatencyDelta: summaryB.avgLatencyMs - summaryA.avgLatencyMs,
      byDomain,
      winner: summaryB.accuracy > summaryA.accuracy ? configBName
        : summaryA.accuracy > summaryB.accuracy ? configAName
        : 'tie',
    },
    timestamp: new Date().toISOString(),
  };

  await writeFile('data/ab_eval_report.json', JSON.stringify(report, null, 2), 'utf-8');
  log.info('A/B evaluation complete', { winner: report.comparison.winner });

  return report;
}
