import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import type { FastifyInstance } from 'fastify';
import { testConnection } from '../../sql/executor.js';
import { checkLLMHealth } from '../../llm/tiers.js';
import { getRecentQueries } from '../../serving/query-logger.js';
import { runEvaluation } from '../../background/tasks/evaluation.js';

async function serveHtml(reply: any, filename: string): Promise<void> {
  const htmlDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
  try {
    reply.type('text/html').send(await readFile(join(htmlDir, filename), 'utf-8'));
  } catch {
    try { reply.type('text/html').send(await readFile(join(process.cwd(), 'src', 'api', 'public', filename), 'utf-8')); }
    catch { reply.code(404).send(`${filename} not found`); }
  }
}

export async function opsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', (_req, reply) => serveHtml(reply, 'index.html'));
  app.get('/dashboard', (_req, reply) => serveHtml(reply, 'dashboard.html'));

  app.get('/health', async () => {
    const dbOk = await testConnection();
    return { status: dbOk ? 'ok' : 'degraded', database: dbOk ? 'connected' : 'disconnected', timestamp: new Date().toISOString() };
  });

  app.get('/health/llm', async () => {
    const status = await checkLLMHealth();
    return { status: Object.values(status).every((s) => s.status === 'ok') ? 'ok' : 'degraded', providers: status };
  });

  app.get('/stats/daily', async () => {
    try { return JSON.parse(await readFile('data/daily_stats.json', 'utf-8')); }
    catch { return { error: 'No daily stats found.' }; }
  });

  app.get<{ Querystring: { n?: string } }>('/query-log', async (request) => {
    const n = parseInt(request.query.n ?? '50');
    const recent = await getRecentQueries(n);
    return { count: recent.length, entries: recent };
  });

  app.get('/docs', async () => ({
    name: 'Data Agent NL2SQL Platform',
    version: '1.0.0',
    endpoints: [
      'GET /', 'GET /dashboard', 'GET /health', 'GET /health/llm',
      'POST /query', 'POST /query/stream', 'POST /feedback',
      'POST /eval/run', 'POST /eval/e2e', 'POST /eval/ab', 'POST /eval/benchmark',
      'GET /eval/results', 'GET /eval/quality',
      'GET /kb/stats', 'POST /kb/experience', 'POST /kb/graph/build', 'GET /kb/graph/staleness',
      'GET /query-log', 'GET /stats/daily', 'POST /background/run/:taskName', 'GET /docs',
    ],
  }));

  const TASK_RUNNERS: Record<string, () => Promise<unknown>> = {};
  app.post<{ Params: { taskName: string } }>('/background/run/:taskName', async (request, reply) => {
    if (Object.keys(TASK_RUNNERS).length === 0) {
      const mods = await Promise.all([
        import('../../background/tasks/ddl-sync.js'),
        import('../../background/tasks/experience-cleanup.js'),
        import('../../background/tasks/fewshot-promotion.js'),
        import('../../background/tasks/table-governance.js'),
        import('../../background/tasks/quality-judge.js'),
        import('../../background/tasks/cross-kb-check.js'),
        import('../../background/tasks/rule-discovery.js'),
        import('../../background/tasks/daily-stats.js'),
      ]);
      TASK_RUNNERS['ddl-sync'] = mods[0].runDdlSync;
      TASK_RUNNERS['experience-cleanup'] = mods[1].runExperienceCleanup;
      TASK_RUNNERS['fewshot-promotion'] = mods[2].runFewShotPromotion;
      TASK_RUNNERS['table-governance'] = mods[3].runTableGovernance;
      TASK_RUNNERS['quality-judge'] = () => mods[4].runQualityJudge(10);
      TASK_RUNNERS['cross-kb-check'] = mods[5].runCrossKBCheck;
      TASK_RUNNERS['rule-discovery'] = mods[6].runRuleDiscovery;
      TASK_RUNNERS['evaluation'] = runEvaluation;
      TASK_RUNNERS['daily-stats'] = mods[7].runDailyStats;
    }

    const runner = TASK_RUNNERS[request.params.taskName];
    if (!runner) return reply.code(404).send({ error: `Task not found`, available: Object.keys(TASK_RUNNERS) });

    const start = Date.now();
    return { task: request.params.taskName, durationMs: Date.now() - start, result: await runner() };
  });
}
