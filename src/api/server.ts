import Fastify from 'fastify';
import compress from '@fastify/compress';
import { randomUUID } from 'crypto';
import { config } from '../config.js';
import { createLogger } from '../logger.js';
import { queryRoutes } from './routes/query.js';
import { evalRoutes } from './routes/eval.js';
import { kbRoutes } from './routes/kb.js';
import { opsRoutes } from './routes/ops.js';

const log = createLogger('server');

export async function buildServer() {
  const app = Fastify({
    logger: true,
    requestTimeout: 120_000,
    bodyLimit: 64 * 1024,
  });

  await app.register(compress, { threshold: 1024 });

  app.setErrorHandler(async (error, _request, reply) => {
    const err = error as Error & { statusCode?: number };
    const statusCode = err.statusCode ?? 500;
    if (statusCode >= 500) {
      reply.code(500).send({ error: 'Internal server error', message: 'An unexpected error occurred.' });
    } else {
      reply.code(statusCode).send({ error: err.message ?? 'Bad request' });
    }
  });

  // CORS
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin ?? '';
    const allowed = config.server.corsOrigins;
    if (allowed.includes('*')) reply.header('Access-Control-Allow-Origin', '*');
    else if (allowed.includes(origin)) { reply.header('Access-Control-Allow-Origin', origin); reply.header('Vary', 'Origin'); }
    reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type, X-Request-ID');
    if (request.method === 'OPTIONS') reply.code(204).send();
  });

  // Request timing
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('X-Request-ID', (_request.headers['x-request-id'] as string) ?? randomUUID());
    (reply as any)._startTime = Date.now();
  });

  app.addHook('onSend', async (_request, reply) => {
    const start = (reply as any)._startTime;
    if (start) reply.header('X-Response-Time', `${Date.now() - start}ms`);
  });

  // Mount route modules
  await app.register(queryRoutes);
  await app.register(evalRoutes);
  await app.register(kbRoutes);
  await app.register(opsRoutes);

  return app;
}
