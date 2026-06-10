import { loadGoldenSet, type TestCase } from './golden-set.js';
import { executeQuery } from '../serving/graph.js';
import { attributeError, type ErrorAttribution } from './attribution.js';

export interface EvalCaseResult {
  testCase: TestCase;
  passed: boolean;
  attribution: ErrorAttribution | null;
  output: {
    sql: string;
    mode: string;
    matchedDomains: string[];
    error: string | null;
    confidence: string;
  };
  latencyMs: number;
}

export interface EvalSummary {
  total: number;
  passed: number;
  failed: number;
  accuracy: number;
  byDomain: Record<string, { total: number; passed: number; accuracy: number }>;
  byMode: Record<string, { total: number; passed: number; accuracy: number }>;
  byErrorType: Record<string, number>;
  avgLatencyMs: number;
  results: EvalCaseResult[];
  timestamp: string;
}

const DEFAULT_CONCURRENCY = 5;

export async function runPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

export async function evalOneCase(tc: TestCase): Promise<EvalCaseResult> {
  const start = Date.now();
  try {
    const output = await executeQuery({ query: tc.query, userRole: 'admin' });

    const domainOk = output.matchedDomains.includes(tc.domain);
    const tableOk = output.sql.toLowerCase().includes(tc.expectedTable.toLowerCase());
    const sqlOk = tc.expectedSqlContains.every(
      (s) => output.sql.toLowerCase().includes(s.toLowerCase()),
    );
    const passed = domainOk && tableOk && sqlOk && !output.error;

    return {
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
    return {
      testCase: tc,
      passed: false,
      attribution: { type: 'system_error', detail: String(err) },
      output: { sql: '', mode: '', matchedDomains: [], error: String(err), confidence: 'unknown' },
      latencyMs: Date.now() - start,
    };
  }
}

export async function runFullEvaluation(
  goldenSetPath?: string,
  concurrency = DEFAULT_CONCURRENCY,
): Promise<EvalSummary> {
  const testCases = await loadGoldenSet(goldenSetPath);
  const results = await runPool(testCases, concurrency, evalOneCase);
  return buildSummary(results);
}

export function buildSummary(results: EvalCaseResult[]): EvalSummary {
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

  for (const v of Object.values(byDomain)) v.accuracy = v.passed / v.total;
  for (const v of Object.values(byMode)) v.accuracy = v.passed / v.total;

  return {
    total,
    passed,
    failed: total - passed,
    accuracy: passed / total,
    byDomain,
    byMode,
    byErrorType,
    avgLatencyMs: results.reduce((s, r) => s + r.latencyMs, 0) / total,
    results,
    timestamp: new Date().toISOString(),
  };
}
