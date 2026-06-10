import Fastify from 'fastify';
import compress from '@fastify/compress';
import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config.js';
import { executeQuery } from '../serving/graph.js';
import { addRound, getCachedResult, setCachedResult, isSimilarToLastQuery } from '../memory/session.js';
import { addEntryWithEmbedding, isDuplicate, isDuplicateSemantic, getAllEntries, saveExperience } from '../kb/experience/store.js';
import { runEvaluation } from '../background/tasks/evaluation.js';
import { getTaskStatus } from '../background/scheduler.js';
import { testConnection } from '../sql/executor.js';
import { checkLLMHealth } from '../llm/tiers.js';
import { logQuery, getRecentQueries } from '../serving/query-logger.js';
import { setStepListener } from '../serving/trace.js';
import { checkRateLimit } from './rate-limiter.js';
import { QueryRequestSchema, ExperienceAddSchema } from './schemas.js';

const QUERY_TIMEOUT_MS = 120_000;

function classifyError(error: string): string {
  const e = error.toLowerCase();
  if (e.includes('syntax') || e.includes('parse')) return 'sql_syntax';
  if (e.includes('column') || e.includes('field') || e.includes('not found')) return 'missing_field';
  if (e.includes('table') || e.includes('relation')) return 'wrong_table';
  if (e.includes('timeout') || e.includes('cancel')) return 'timeout';
  if (e.includes('hallucination')) return 'hallucination';
  if (e.includes('budget') || e.includes('limit')) return 'budget_exceeded';
  if (e.includes('validation')) return 'validation';
  return 'other';
}

function recordQueryResult(
  query: string,
  sessionId: string | undefined,
  userRole: string | undefined,
  result: Awaited<ReturnType<typeof executeQuery>>,
  latencyMs?: number,
): void {
  logQuery({
    query, sql: result.sql, mode: result.mode,
    sessionId, userRole,
    tokensUsed: result.budgetUsage.tokensUsed,
    costUsd: result.budgetUsage.costUsd,
    domains: result.matchedDomains,
    success: !result.error,
    latencyMs,
    errorType: result.error ? classifyError(result.error) : undefined,
    usedTables: result.usedTables,
    confidence: result.confidence,
    timestamp: new Date().toISOString(),
  }).catch(() => {});

  if (sessionId && result.sql && !result.error) {
    setCachedResult(sessionId, query, result);
  }

  if (result.sql && result.result && !result.error) {
    addRound(sessionId ?? 'anonymous', query, result.analysis, result.sql);

    // Skip experience storage if similar to last query in session (merge)
    if (sessionId && isSimilarToLastQuery(sessionId, query)) return;

    const entry: import('../types/kb.js').ExperienceEntry = {
      id: `exp_${Date.now()}`, query, sql: result.sql,
      resultSummary: `${result.result.length} rows returned`,
      verified: false, hitCount: 0,
      usedTables: result.usedTables, matchedDomains: result.matchedDomains,
      mode: result.mode, lastHitAt: '', createdAt: new Date().toISOString(),
    };

    (async () => {
      try {
        const { embed } = await import('../kb/vector/embedding.js');
        const emb = await embed(query);
        if (await isDuplicateSemantic(query, emb)) return;
        entry.embedding = emb;
        await addEntryWithEmbedding(entry);
        await saveExperience();
      } catch {
        if (!isDuplicate(query)) {
          await addEntryWithEmbedding(entry);
          await saveExperience();
        }
      }
    })();
  }
}

export async function buildServer() {
  const app = Fastify({
    logger: true,
    requestTimeout: QUERY_TIMEOUT_MS,
    bodyLimit: 64 * 1024,
  });

  // Response compression
  await app.register(compress, { threshold: 1024 });

  // Global error handler — prevent stack trace leaks
  app.setErrorHandler(async (error, _request, reply) => {
    const err = error as Error & { statusCode?: number };
    const statusCode = err.statusCode ?? 500;
    if (statusCode >= 500) {
      reply.code(500).send({
        error: 'Internal server error',
        message: 'An unexpected error occurred. Please try again.',
      });
    } else {
      reply.code(statusCode).send({
        error: err.message ?? 'Bad request',
      });
    }
  });

  // CORS
  app.addHook('onRequest', async (request, reply) => {
    const allowedOrigins = config.server.corsOrigins;
    const origin = request.headers.origin ?? '';

    if (allowedOrigins.includes('*')) {
      reply.header('Access-Control-Allow-Origin', '*');
    } else if (allowedOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
    }

    reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type, X-Request-ID');
    if (request.method === 'OPTIONS') {
      reply.code(204).send();
    }
  });

  // Request ID correlation + response timing
  app.addHook('onRequest', async (request, reply) => {
    const requestId = (request.headers['x-request-id'] as string) ?? randomUUID();
    reply.header('X-Request-ID', requestId);
    (request as any).requestId = requestId;
    (request as any).startTime = Date.now();
  });

  app.addHook('onSend', async (request, reply) => {
    const startTime = (request as any).startTime;
    if (startTime) {
      reply.header('X-Response-Time', `${Date.now() - startTime}ms`);
    }
  });

  app.get('/docs', async () => ({
    name: 'Data Agent NL2SQL Platform',
    version: '1.0.0',
    routes: [
      { method: 'GET', path: '/health', description: 'Database connection health check' },
      { method: 'GET', path: '/health/llm', description: 'LLM provider connectivity check (pings all tiers)' },
      { method: 'POST', path: '/query', description: 'Execute NL2SQL query', body: '{ query: string, session_id?: string, user_role?: string }' },
      { method: 'POST', path: '/query/stream', description: 'Execute NL2SQL query with SSE progress events', body: '{ query: string, session_id?: string, user_role?: string }' },
      { method: 'POST', path: '/eval/run', description: 'Run golden set evaluation' },
      { method: 'GET', path: '/eval/results', description: 'Get latest evaluation report' },
      { method: 'POST', path: '/eval/e2e', description: 'Run end-to-end Agent evaluation (SQL equivalence, analysis quality, calibration)' },
      { method: 'POST', path: '/eval/ab', description: 'Run A/B evaluation comparing two configs', body: '{ configA: string, configB: string }' },
      { method: 'POST', path: '/eval/benchmark', description: 'Run performance benchmark', body: '{ runs?: number, sampleSize?: number }' },
      { method: 'GET', path: '/eval/quality', description: 'Get latest LLM-as-Judge quality report' },
      { method: 'GET', path: '/kb/stats', description: 'Knowledge base statistics' },
      { method: 'POST', path: '/feedback', description: 'Submit thumbs up/down feedback for a query result', body: '{ query: string, sql: string, helpful: boolean }' },
      { method: 'POST', path: '/kb/experience', description: 'Manually add experience entry', body: '{ query: string, sql: string, verified?: boolean }' },
      { method: 'GET', path: '/query-log', description: 'Recent query log', query: '?n=50' },
      { method: 'GET', path: '/stats/daily', description: 'Daily query statistics (total, success rate, by mode, by domain)' },
      { method: 'POST', path: '/background/run/:taskName', description: 'Manually trigger a background task', params: 'ddl-sync | experience-cleanup | fewshot-promotion | table-governance | quality-judge | cross-kb-check | rule-discovery | evaluation | daily-stats' },
      { method: 'POST', path: '/kb/graph/build', description: 'Rebuild knowledge graph index' },
      { method: 'GET', path: '/kb/graph/staleness', description: 'Detect staleness issues in knowledge graph' },
      { method: 'GET', path: '/docs', description: 'This documentation' },
    ],
  }));

  // Serve Web UI
  app.get('/', async (_request, reply) => {
    const htmlDir = join(dirname(fileURLToPath(import.meta.url)), 'public');
    try {
      const html = await readFile(join(htmlDir, 'index.html'), 'utf-8');
      reply.type('text/html').send(html);
    } catch {
      // Fallback for compiled dist path
      try {
        const html = await readFile(join(process.cwd(), 'src', 'api', 'public', 'index.html'), 'utf-8');
        reply.type('text/html').send(html);
      } catch {
        reply.code(404).send('UI not found');
      }
    }
  });

  app.get('/dashboard', async (_request, reply) => {
    const htmlDir = join(dirname(fileURLToPath(import.meta.url)), 'public');
    try {
      const html = await readFile(join(htmlDir, 'dashboard.html'), 'utf-8');
      reply.type('text/html').send(html);
    } catch {
      try {
        const html = await readFile(join(process.cwd(), 'src', 'api', 'public', 'dashboard.html'), 'utf-8');
        reply.type('text/html').send(html);
      } catch {
        reply.code(404).send('Dashboard not found');
      }
    }
  });

  app.get('/health', async () => {
    const dbOk = await testConnection();
    return {
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/health/llm', async () => {
    const status = await checkLLMHealth();
    const allOk = Object.values(status).every((s) => s.status === 'ok');
    return { status: allOk ? 'ok' : 'degraded', providers: status };
  });

  app.post('/query', async (request, reply) => {
    const parsed = QueryRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid request',
        details: parsed.error.issues.map((i) => i.message),
      });
    }
    const { query, session_id, user_role } = parsed.data;

    const rateLimitKey = session_id ?? request.ip;
    const rateCheck = checkRateLimit(rateLimitKey);
    if (!rateCheck.allowed) {
      reply.header('Retry-After', Math.ceil(rateCheck.retryAfterMs / 1000).toString());
      return reply.code(429).send({
        error: 'Rate limit exceeded',
        retryAfterMs: rateCheck.retryAfterMs,
      });
    }

    // Check session cache for identical recent query
    if (session_id) {
      const cached = getCachedResult(session_id, query);
      if (cached) {
        return cached;
      }
    }

    let result;
    const queryStart = Date.now();
    try {
      result = await executeQuery({
        query: query.trim(),
        sessionId: session_id,
        userRole: user_role,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('API key') || msg.includes('auth') || msg.includes('401')
          || msg.includes('connection') || msg.includes('ECONNREFUSED')) {
        return reply.code(503).send({
          error: 'Service temporarily unavailable',
          message: 'LLM provider is not reachable. Please try again later.',
        });
      }
      throw err;
    }

    recordQueryResult(query.trim(), session_id, user_role, result, Date.now() - queryStart);

    return result;
  });

  app.post('/query/stream', async (request, reply) => {
    const parsed = QueryRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid request',
        details: parsed.error.issues.map((i) => i.message),
      });
    }
    const { query, session_id, user_role } = parsed.data;

    const rateLimitKey = session_id ?? request.ip;
    const rateCheck = checkRateLimit(rateLimitKey);
    if (!rateCheck.allowed) {
      reply.header('Retry-After', Math.ceil(rateCheck.retryAfterMs / 1000).toString());
      return reply.code(429).send({ error: 'Rate limit exceeded' });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Request-ID': (request as any).requestId,
    });

    const send = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    setStepListener((step) => {
      send('step', { node: step.node, durationMs: step.detail.durationMs, detail: step.detail });
    });

    try {
      const result = await executeQuery({
        query: query.trim(),
        sessionId: session_id,
        userRole: user_role,
      });

      recordQueryResult(query.trim(), session_id, user_role, result);
      send('result', result);
    } catch (err) {
      send('error', { message: err instanceof Error ? err.message : String(err) });
    }

    reply.raw.end();
  });

  app.post('/eval/run', async () => {
    const report = await runEvaluation();
    return report;
  });

  app.post('/eval/e2e', async () => {
    const { runFullEvaluation: runFull } = await import('../eval/runner.js');
    const { judgeE2E } = await import('../eval/e2e-judge.js');
    const report = await runFull();
    const e2e = await judgeE2E(report.results);
    return { sql: report, e2e };
  });

  app.post('/eval/benchmark', async (request) => {
    const body = request.body as { runs?: number; sampleSize?: number };
    const { runBenchmark } = await import('../eval/benchmark.js');
    return runBenchmark(body?.runs ?? 1, undefined, body?.sampleSize ?? 10);
  });

  app.post('/eval/ab', async (request) => {
    const body = request.body as { configA?: string; configB?: string };
    const { runABEvaluation } = await import('../eval/ab-eval.js');
    return runABEvaluation(body?.configA ?? 'current', body?.configB ?? 'baseline');
  });

  app.get('/eval/results', async () => {
    try {
      const { readFile } = await import('fs/promises');
      const raw = await readFile('data/eval_report.json', 'utf-8');
      return JSON.parse(raw);
    } catch {
      return { error: 'No evaluation results found. Run POST /eval/run first.' };
    }
  });

  app.get('/eval/quality', async () => {
    try {
      const { readFile } = await import('fs/promises');
      const raw = await readFile('data/quality_report.json', 'utf-8');
      return JSON.parse(raw);
    } catch {
      return { error: 'No quality report found. Quality judge runs daily or via Background Agent.' };
    }
  });

  app.get('/stats/daily', async () => {
    try {
      const { readFile } = await import('fs/promises');
      const raw = await readFile('data/daily_stats.json', 'utf-8');
      return JSON.parse(raw);
    } catch {
      return { error: 'No daily stats found. Stats are generated at end of day.' };
    }
  });

  app.get('/kb/stats', async () => {
    const experiences = getAllEntries();
    return {
      experience: {
        total: experiences.length,
        verified: experiences.filter((e) => e.verified).length,
        unverified: experiences.filter((e) => !e.verified).length,
      },
      backgroundTasks: getTaskStatus(),
    };
  });

  app.post('/feedback', async (request, reply) => {
    const body = request.body as { query?: string; sql?: string; helpful?: boolean };
    if (!body?.query || body.helpful === undefined) {
      return reply.code(400).send({ error: 'Missing query or helpful field' });
    }

    const entries = getAllEntries();
    const match = entries.find((e) => e.query === body.query || e.sql === body.sql);

    if (!match) {
      return { status: 'no_match', message: 'No matching experience entry found' };
    }

    const { updateEntry } = await import('../kb/experience/store.js');
    if (body.helpful) {
      updateEntry(match.id, { verified: true, consecutiveFailures: 0 });
    } else {
      const failures = (match.consecutiveFailures ?? 0) + 1;
      updateEntry(match.id, { consecutiveFailures: failures, verified: failures < 3 ? match.verified : false });
    }

    await saveExperience();
    return { status: 'recorded', entryId: match.id, helpful: body.helpful };
  });

  app.post('/kb/graph/build', async () => {
    const { buildKnowledgeGraph } = await import('../kb/schema/knowledge-graph.js');
    const start = Date.now();
    const index = await buildKnowledgeGraph();
    return {
      tables: Object.keys(index.tables).length,
      edges: index.edges.length,
      terms: index.terms.length,
      durationMs: Date.now() - start,
    };
  });

  app.get('/kb/graph/staleness', async () => {
    const { detectStaleness } = await import('../kb/schema/knowledge-graph.js');
    const issues = await detectStaleness();
    return { issueCount: issues.length, issues };
  });

  app.post('/kb/experience', async (request, reply) => {
    const parsed = ExperienceAddSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid request',
        details: parsed.error.issues.map((i) => i.message),
      });
    }
    const { query, sql, verified } = parsed.data;

    const entry = {
      id: `exp_manual_${Date.now()}`,
      query,
      sql,
      resultSummary: 'manually added',
      verified: verified ?? false,
      hitCount: 0,
      lastHitAt: '',
      createdAt: new Date().toISOString(),
    };

    await addEntryWithEmbedding(entry);
    await saveExperience();

    return { id: entry.id, status: 'added' };
  });

  app.get<{
    Querystring: { n?: string };
  }>('/query-log', async (request) => {
    const n = parseInt(request.query.n ?? '50');
    const recent = await getRecentQueries(n);
    return { count: recent.length, entries: recent };
  });

  // Manual background task trigger
  const TASK_RUNNERS: Record<string, () => Promise<unknown>> = {};

  app.post<{
    Params: { taskName: string };
  }>('/background/run/:taskName', async (request, reply) => {
    const { taskName } = request.params;

    // Lazy-load task modules to avoid circular dependencies
    if (Object.keys(TASK_RUNNERS).length === 0) {
      const { runDdlSync } = await import('../background/tasks/ddl-sync.js');
      const { runExperienceCleanup } = await import('../background/tasks/experience-cleanup.js');
      const { runFewShotPromotion } = await import('../background/tasks/fewshot-promotion.js');
      const { runTableGovernance } = await import('../background/tasks/table-governance.js');
      const { runQualityJudge } = await import('../background/tasks/quality-judge.js');
      const { runCrossKBCheck } = await import('../background/tasks/cross-kb-check.js');
      const { runRuleDiscovery } = await import('../background/tasks/rule-discovery.js');

      TASK_RUNNERS['ddl-sync'] = runDdlSync;
      TASK_RUNNERS['experience-cleanup'] = runExperienceCleanup;
      TASK_RUNNERS['fewshot-promotion'] = runFewShotPromotion;
      TASK_RUNNERS['table-governance'] = runTableGovernance;
      TASK_RUNNERS['quality-judge'] = () => runQualityJudge(10);
      TASK_RUNNERS['cross-kb-check'] = runCrossKBCheck;
      TASK_RUNNERS['rule-discovery'] = runRuleDiscovery;
      TASK_RUNNERS['evaluation'] = runEvaluation;

      const { runDailyStats } = await import('../background/tasks/daily-stats.js');
      TASK_RUNNERS['daily-stats'] = runDailyStats;
    }

    const runner = TASK_RUNNERS[taskName];
    if (!runner) {
      return reply.code(404).send({
        error: `Task '${taskName}' not found`,
        available: Object.keys(TASK_RUNNERS),
      });
    }

    const start = Date.now();
    const result = await runner();
    return {
      task: taskName,
      durationMs: Date.now() - start,
      result,
    };
  });

  return app;
}

export async function startServer(): Promise<void> {
  const app = await buildServer();

  await app.listen({ port: config.server.port, host: config.server.host });
  console.log(`Server listening on http://${config.server.host}:${config.server.port}`);
}
