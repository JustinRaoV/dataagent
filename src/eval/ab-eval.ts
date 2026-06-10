import { writeFile } from 'fs/promises';
import { loadGoldenSet, type TestCase } from './golden-set.js';
import { executeQuery } from '../serving/graph.js';
import { attributeError } from './attribution.js';
import type { EvalCaseResult, EvalSummary } from './runner.js';
import { createLogger } from '../logger.js';

const log = createLogger('ab-eval');

export interface ABConfig {
  name: string;
  env: Record<string, string>;
}

export interface ABReport {
  configA: { name: string; summary: EvalSummary };
  configB: { name: string; summary: EvalSummary };
  comparison: {
    accuracyDelta: number;
    avgLatencyDelta: number;
    avgCostDelta: number;
    byDomain: Record<string, { a: number; b: number; delta: number }>;
    winner: string;
  };
  timestamp: string;
}

async function runWithConfig(
  testCases: TestCase[],
  concurrency: number,
): Promise<EvalSummary> {
  const results: EvalCaseResult[] = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < testCases.length) {
      const i = nextIndex++;
      const tc = testCases[i];
      const start = Date.now();
      try {
        const output = await executeQuery({ query: tc.query, userRole: 'admin' });
        const domainOk = output.matchedDomains.includes(tc.domain);
        const tableOk = output.sql.toLowerCase().includes(tc.expectedTable.toLowerCase());
        const sqlOk = tc.expectedSqlContains.every(
          (s) => output.sql.toLowerCase().includes(s.toLowerCase()),
        );
        const passed = domainOk && tableOk && sqlOk && !output.error;

        results[i] = {
          testCase: tc,
          passed,
          attribution: passed ? null : attributeError(tc, {
            sql: output.sql,
            matchedDomains: output.matchedDomains,
            error: output.error,
          }),
          output: {
            sql: output.sql,
            mode: output.mode,
            matchedDomains: output.matchedDomains,
            error: output.error,
            confidence: output.confidence,
          },
          latencyMs: Date.now() - start,
        };
      } catch (err) {
        results[i] = {
          testCase: tc,
          passed: false,
          attribution: { type: 'system_error', detail: String(err) },
          output: { sql: '', mode: '', matchedDomains: [], error: String(err), confidence: 'unknown' },
          latencyMs: Date.now() - start,
        };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, testCases.length) }, () => worker()));
  return buildSummary(results);
}

function buildSummary(results: EvalCaseResult[]): EvalSummary {
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;

  const byDomain: Record<string, { total: number; passed: number; accuracy: number }> = {};
  const byMode: Record<string, { total: number; passed: number; accuracy: number }> = {};
  const byErrorType: Record<string, number> = {};

  for (const r of results) {
    const domain = r.testCase.domain;
    if (!byDomain[domain]) byDomain[domain] = { total: 0, passed: 0, accuracy: 0 };
    byDomain[domain].total++;
    if (r.passed) byDomain[domain].passed++;

    const mode = r.testCase.mode;
    if (!byMode[mode]) byMode[mode] = { total: 0, passed: 0, accuracy: 0 };
    byMode[mode].total++;
    if (r.passed) byMode[mode].passed++;

    if (r.attribution) {
      byErrorType[r.attribution.type] = (byErrorType[r.attribution.type] ?? 0) + 1;
    }
  }

  for (const v of Object.values(byDomain)) v.accuracy = v.total > 0 ? v.passed / v.total : 0;
  for (const v of Object.values(byMode)) v.accuracy = v.total > 0 ? v.passed / v.total : 0;

  return {
    total,
    passed,
    failed: total - passed,
    accuracy: total > 0 ? passed / total : 0,
    byDomain,
    byMode,
    byErrorType,
    avgLatencyMs: results.reduce((s, r) => s + r.latencyMs, 0) / (total || 1),
    results,
    timestamp: new Date().toISOString(),
  };
}

export async function runABEvaluation(
  configAName: string,
  configBName: string,
  goldenSetPath?: string,
  concurrency = 3,
): Promise<ABReport> {
  const testCases = await loadGoldenSet(goldenSetPath);

  log.info('Running A/B evaluation', { configA: configAName, configB: configBName, testCases: testCases.length });

  // Run config A
  log.info(`Running config A: ${configAName}`);
  const summaryA = await runWithConfig(testCases, concurrency);

  // Run config B
  log.info(`Running config B: ${configBName}`);
  const summaryB = await runWithConfig(testCases, concurrency);

  // Compare
  const allDomains = new Set([...Object.keys(summaryA.byDomain), ...Object.keys(summaryB.byDomain)]);
  const byDomain: Record<string, { a: number; b: number; delta: number }> = {};
  for (const d of allDomains) {
    const a = summaryA.byDomain[d]?.accuracy ?? 0;
    const b = summaryB.byDomain[d]?.accuracy ?? 0;
    byDomain[d] = { a, b, delta: b - a };
  }

  const avgCostA = summaryA.results.reduce((s, r) => s, 0); // cost not available per-case yet
  const report: ABReport = {
    configA: { name: configAName, summary: summaryA },
    configB: { name: configBName, summary: summaryB },
    comparison: {
      accuracyDelta: summaryB.accuracy - summaryA.accuracy,
      avgLatencyDelta: summaryB.avgLatencyMs - summaryA.avgLatencyMs,
      avgCostDelta: 0,
      byDomain,
      winner: summaryB.accuracy > summaryA.accuracy ? configBName
        : summaryA.accuracy > summaryB.accuracy ? configAName
        : 'tie',
    },
    timestamp: new Date().toISOString(),
  };

  await writeFile('data/ab_eval_report.json', JSON.stringify(report, null, 2), 'utf-8');
  log.info('A/B evaluation complete', {
    accuracyA: summaryA.accuracy,
    accuracyB: summaryB.accuracy,
    winner: report.comparison.winner,
  });

  return report;
}
