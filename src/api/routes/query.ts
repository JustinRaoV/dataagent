import type { FastifyInstance } from 'fastify';
import { executeQuery } from '../../serving/graph.js';
import { addRound, getCachedResult, setCachedResult, isSimilarToLastQuery } from '../../memory/session.js';
import { addEntryWithEmbedding, isDuplicate, isDuplicateSemantic, saveExperience } from '../../kb/experience/store.js';
import { logQuery } from '../../serving/query-logger.js';
import { setStepListener } from '../../serving/trace.js';
import { checkRateLimit } from '../rate-limiter.js';
import { QueryRequestSchema } from '../schemas.js';
import type { ExperienceEntry } from '../../types/kb.js';

function classifyError(error: string): string {
  const e = error.toLowerCase();
  if (e.includes('syntax') || e.includes('parse')) return 'sql_syntax';
  if (e.includes('column') || e.includes('field') || e.includes('not found')) return 'missing_field';
  if (e.includes('table') || e.includes('relation')) return 'wrong_table';
  if (e.includes('timeout') || e.includes('cancel')) return 'timeout';
  if (e.includes('hallucination')) return 'hallucination';
  if (e.includes('budget') || e.includes('limit')) return 'budget_exceeded';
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
    query, sql: result.sql, mode: result.mode, sessionId, userRole,
    tokensUsed: result.budgetUsage.tokensUsed, costUsd: result.budgetUsage.costUsd,
    domains: result.matchedDomains, success: !result.error, latencyMs,
    errorType: result.error ? classifyError(result.error) : undefined,
    usedTables: result.usedTables, confidence: result.confidence,
    timestamp: new Date().toISOString(),
  }).catch(() => {});

  if (sessionId && result.sql && !result.error) setCachedResult(sessionId, query, result);

  if (result.sql && result.result && !result.error) {
    addRound(sessionId ?? 'anonymous', query, result.analysis, result.sql);
    if (sessionId && isSimilarToLastQuery(sessionId, query)) return;

    const entry: ExperienceEntry = {
      id: `exp_${Date.now()}`, query, sql: result.sql,
      resultSummary: `${result.result.length} rows returned`,
      verified: false, hitCount: 0,
      usedTables: result.usedTables, matchedDomains: result.matchedDomains,
      mode: result.mode, lastHitAt: '', createdAt: new Date().toISOString(),
    };

    (async () => {
      try {
        const { embed } = await import('../../kb/vector/embedding.js');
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

export async function queryRoutes(app: FastifyInstance): Promise<void> {
  app.post('/query', async (request, reply) => {
    const parsed = QueryRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid request', details: parsed.error.issues.map((i) => i.message) });
    const { query, session_id, user_role } = parsed.data;

    const rateCheck = checkRateLimit(session_id ?? request.ip);
    if (!rateCheck.allowed) {
      reply.header('Retry-After', Math.ceil(rateCheck.retryAfterMs / 1000).toString());
      return reply.code(429).send({ error: 'Rate limit exceeded' });
    }

    if (session_id) {
      const cached = getCachedResult(session_id, query);
      if (cached) return cached;
    }

    const queryStart = Date.now();
    let result;
    try {
      result = await executeQuery({ query: query.trim(), sessionId: session_id, userRole: user_role });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('API key') || msg.includes('auth') || msg.includes('401') || msg.includes('ECONNREFUSED')) {
        return reply.code(503).send({ error: 'Service temporarily unavailable' });
      }
      throw err;
    }

    recordQueryResult(query.trim(), session_id, user_role, result, Date.now() - queryStart);
    return result;
  });

  app.post('/query/stream', async (request, reply) => {
    const parsed = QueryRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid request' });
    const { query, session_id, user_role } = parsed.data;

    const rateCheck = checkRateLimit(session_id ?? request.ip);
    if (!rateCheck.allowed) return reply.code(429).send({ error: 'Rate limit exceeded' });

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const send = (event: string, data: unknown) => reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    setStepListener((step) => send('step', { node: step.node, durationMs: step.detail.durationMs, detail: step.detail }));

    try {
      const result = await executeQuery({ query: query.trim(), sessionId: session_id, userRole: user_role });
      recordQueryResult(query.trim(), session_id, user_role, result);
      send('result', result);
    } catch (err) {
      send('error', { message: err instanceof Error ? err.message : String(err) });
    }

    reply.raw.end();
  });
}
