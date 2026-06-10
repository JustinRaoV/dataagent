import { readFile } from 'fs/promises';
import type { FastifyInstance } from 'fastify';
import { runEvaluation } from '../../background/tasks/evaluation.js';

async function readJsonFile(path: string, fallback: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf-8')); }
  catch { return { error: fallback }; }
}

export async function evalRoutes(app: FastifyInstance): Promise<void> {
  app.post('/eval/run', () => runEvaluation());

  app.post('/eval/e2e', async () => {
    const { runFullEvaluation } = await import('../../eval/runner.js');
    const { judgeE2E } = await import('../../eval/e2e-judge.js');
    const report = await runFullEvaluation();
    return { sql: report, e2e: await judgeE2E(report.results) };
  });

  app.post('/eval/benchmark', async (request) => {
    const body = request.body as { runs?: number; sampleSize?: number };
    const { runBenchmark } = await import('../../eval/benchmark.js');
    return runBenchmark(body?.runs ?? 1, undefined, body?.sampleSize ?? 10);
  });

  app.post('/eval/ab', async (request) => {
    const body = request.body as { configA?: string; configB?: string };
    const { runABEvaluation } = await import('../../eval/ab-eval.js');
    return runABEvaluation(body?.configA ?? 'current', body?.configB ?? 'baseline');
  });

  app.get('/eval/results', () => readJsonFile('data/eval_report.json', 'No evaluation results. Run POST /eval/run first.'));
  app.get('/eval/quality', () => readJsonFile('data/quality_report.json', 'No quality report. Quality judge runs daily.'));
}
