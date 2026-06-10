import type { FastifyInstance } from 'fastify';
import { getAllEntries, addEntryWithEmbedding, updateEntry, saveExperience } from '../../kb/experience/store.js';
import { getTaskStatus } from '../../background/scheduler.js';
import { ExperienceAddSchema } from '../schemas.js';

export async function kbRoutes(app: FastifyInstance): Promise<void> {
  app.get('/kb/stats', async () => {
    const entries = getAllEntries();
    return {
      experience: {
        total: entries.length,
        verified: entries.filter((e) => e.verified).length,
        unverified: entries.filter((e) => !e.verified).length,
      },
      backgroundTasks: getTaskStatus(),
    };
  });

  app.post('/feedback', async (request, reply) => {
    const body = request.body as { query?: string; sql?: string; helpful?: boolean };
    if (!body?.query || body.helpful === undefined) return reply.code(400).send({ error: 'Missing query or helpful field' });

    const match = getAllEntries().find((e) => e.query === body.query || e.sql === body.sql);
    if (!match) return { status: 'no_match' };

    if (body.helpful) {
      updateEntry(match.id, { verified: true, consecutiveFailures: 0 });
    } else {
      const failures = (match.consecutiveFailures ?? 0) + 1;
      updateEntry(match.id, { consecutiveFailures: failures, verified: failures < 3 ? match.verified : false });
    }

    await saveExperience();
    return { status: 'recorded', entryId: match.id, helpful: body.helpful };
  });

  app.post('/kb/experience', async (request, reply) => {
    const parsed = ExperienceAddSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid request', details: parsed.error.issues.map((i) => i.message) });
    const { query, sql, verified } = parsed.data;

    const entry = { id: `exp_manual_${Date.now()}`, query, sql, resultSummary: 'manually added', verified: verified ?? false, hitCount: 0, lastHitAt: '', createdAt: new Date().toISOString() };
    await addEntryWithEmbedding(entry);
    await saveExperience();
    return { id: entry.id, status: 'added' };
  });

  app.post('/kb/graph/build', async () => {
    const { buildKnowledgeGraph } = await import('../../kb/schema/knowledge-graph.js');
    const start = Date.now();
    const index = await buildKnowledgeGraph();
    return { tables: Object.keys(index.tables).length, edges: index.edges.length, terms: index.terms.length, durationMs: Date.now() - start };
  });

  app.get('/kb/graph/staleness', async () => {
    const { detectStaleness } = await import('../../kb/schema/knowledge-graph.js');
    const issues = await detectStaleness();
    return { issueCount: issues.length, issues };
  });
}
