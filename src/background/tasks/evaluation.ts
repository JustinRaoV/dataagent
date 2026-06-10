import { readFile, writeFile } from 'fs/promises';
import { runFullEvaluation, type EvalSummary } from '../../eval/runner.js';
import { createLogger } from '../../logger.js';

const log = createLogger('evaluation');

export interface EvalReport extends EvalSummary {
  baselineAccuracy?: number;
  regressionDetected?: boolean;
}

export async function runEvaluation(goldenSetPath = 'data/golden_set/test_cases.json'): Promise<EvalReport> {
  const summary = await runFullEvaluation(goldenSetPath);

  const report: EvalReport = { ...summary };

  const baseline = await loadBaseline();
  if (baseline) {
    const delta = report.accuracy - baseline.accuracy;
    report.baselineAccuracy = baseline.accuracy;
    report.regressionDetected = delta < -0.02;

    if (report.regressionDetected) {
      log.warn('Regression detected', {
        delta: `${(delta * 100).toFixed(1)}pp`,
        from: baseline.accuracy,
        to: report.accuracy,
      });
    } else {
      log.info('Evaluation complete', {
        passed: report.passed,
        total: report.total,
        accuracy: report.accuracy,
        delta: `${(delta * 100).toFixed(1)}pp`,
      });
    }
  } else {
    log.info('Evaluation complete (no baseline)', {
      passed: report.passed,
      total: report.total,
      accuracy: report.accuracy,
    });
  }

  await saveBaseline(report);
  await writeFile('data/eval_report.json', JSON.stringify(report, null, 2), 'utf-8');

  return report;
}

async function loadBaseline(): Promise<{ accuracy: number } | null> {
  try {
    const raw = await readFile('data/eval_baseline.json', 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveBaseline(report: EvalReport): Promise<void> {
  await writeFile('data/eval_baseline.json', JSON.stringify({
    accuracy: report.accuracy,
    passed: report.passed,
    total: report.total,
    timestamp: report.timestamp,
  }, null, 2), 'utf-8');
}
