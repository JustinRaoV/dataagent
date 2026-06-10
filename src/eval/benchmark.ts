import { writeFile } from 'fs/promises';
import { loadGoldenSet } from './golden-set.js';
import { executeQuery } from '../serving/graph.js';
import { createLogger } from '../logger.js';

const log = createLogger('benchmark');

export interface BenchmarkResult {
  totalQueries: number;
  totalRuns: number;
  latency: { p50: number; p95: number; p99: number; mean: number; min: number; max: number };
  tokensPerQuery: { mean: number; min: number; max: number };
  costPerQuery: { mean: number; total: number };
  llmCallsPerQuery: { mean: number; min: number; max: number };
  successRate: number;
  timestamp: string;
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.ceil(sorted.length * p / 100) - 1;
  return sorted[Math.max(0, idx)];
}

export async function runBenchmark(
  runs = 1,
  goldenSetPath?: string,
  sampleSize?: number,
): Promise<BenchmarkResult> {
  let testCases = await loadGoldenSet(goldenSetPath);
  if (sampleSize && sampleSize < testCases.length) {
    const step = testCases.length / sampleSize;
    testCases = Array.from({ length: sampleSize }, (_, i) => testCases[Math.floor(i * step)]);
  }

  log.info('Starting benchmark', { queries: testCases.length, runs });

  const latencies: number[] = [];
  const tokens: number[] = [];
  const costs: number[] = [];
  const llmCalls: number[] = [];
  let successCount = 0;

  for (let run = 0; run < runs; run++) {
    for (const tc of testCases) {
      const start = Date.now();
      try {
        const result = await executeQuery({ query: tc.query, userRole: 'admin' });
        const latency = Date.now() - start;
        latencies.push(latency);
        tokens.push(result.budgetUsage.tokensUsed);
        costs.push(result.budgetUsage.costUsd);
        llmCalls.push(result.budgetUsage.llmCalls);
        if (!result.error) successCount++;
      } catch {
        latencies.push(Date.now() - start);
        tokens.push(0);
        costs.push(0);
        llmCalls.push(0);
      }
    }
  }

  latencies.sort((a, b) => a - b);
  tokens.sort((a, b) => a - b);
  llmCalls.sort((a, b) => a - b);

  const mean = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

  const report: BenchmarkResult = {
    totalQueries: testCases.length,
    totalRuns: runs,
    latency: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      mean: Math.round(mean(latencies)),
      min: latencies[0] ?? 0,
      max: latencies[latencies.length - 1] ?? 0,
    },
    tokensPerQuery: { mean: Math.round(mean(tokens)), min: tokens[0] ?? 0, max: tokens[tokens.length - 1] ?? 0 },
    costPerQuery: { mean: mean(costs), total: costs.reduce((a, b) => a + b, 0) },
    llmCallsPerQuery: { mean: mean(llmCalls), min: llmCalls[0] ?? 0, max: llmCalls[llmCalls.length - 1] ?? 0 },
    successRate: latencies.length ? successCount / latencies.length : 0,
    timestamp: new Date().toISOString(),
  };

  await writeFile('data/benchmark_report.json', JSON.stringify(report, null, 2), 'utf-8');
  log.info('Benchmark complete', {
    p50: report.latency.p50 + 'ms',
    p95: report.latency.p95 + 'ms',
    meanTokens: report.tokensPerQuery.mean,
    meanCost: '$' + report.costPerQuery.mean.toFixed(4),
    successRate: (report.successRate * 100).toFixed(1) + '%',
  });

  return report;
}
