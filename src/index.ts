import { config } from './config.js';
import { buildServer } from './api/server.js';
import { loadBusinessRules, getAllRules } from './kb/business-rule/store.js';
import { loadExperience, saveExperience, getAllEntries } from './kb/experience/store.js';
import { loadFewShot, getAllFewShot } from './kb/fewshot/store.js';
import { buildExperienceIndex } from './kb/experience/retriever.js';
import { buildFewShotIndex } from './kb/fewshot/retriever.js';
import { listDomains } from './kb/schema/loader.js';
import { registerTask, startScheduler, stopScheduler } from './background/scheduler.js';
import { testConnection, closePool } from './sql/executor.js';
import { runDdlSync } from './background/tasks/ddl-sync.js';
import { runExperienceCleanup } from './background/tasks/experience-cleanup.js';
import { runFewShotPromotion } from './background/tasks/fewshot-promotion.js';
import { runTableGovernance } from './background/tasks/table-governance.js';
import { runQualityJudge } from './background/tasks/quality-judge.js';
import { runEvaluation } from './background/tasks/evaluation.js';
import { runCrossKBCheck } from './background/tasks/cross-kb-check.js';
import { runRuleDiscovery } from './background/tasks/rule-discovery.js';
import { runDailyStats } from './background/tasks/daily-stats.js';
import { buildKnowledgeGraph } from './kb/schema/knowledge-graph.js';
import { runCli } from './cli.js';
import type { FastifyInstance } from 'fastify';

let serverInstance: FastifyInstance | null = null;

async function initKnowledgeBases(): Promise<void> {
  console.log('[Init] Loading knowledge bases...');

  try {
    await loadBusinessRules();
    console.log('[Init] BusinessRule KB loaded');
  } catch (err) {
    console.error(`[Init] Failed to load BusinessRule KB: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }

  try { await loadExperience(); console.log('[Init] Experience KB loaded'); }
  catch { console.warn('[Init] Starting with empty Experience KB'); }

  try { await loadFewShot(); console.log('[Init] FewShot KB loaded'); }
  catch { console.warn('[Init] Starting with empty FewShot KB'); }

  try {
    const { access } = await import('fs/promises');
    await access(config.paths.schemaKb);
  } catch {
    console.error(`[Init] Schema KB directory not found: ${config.paths.schemaKb}`);
    process.exit(1);
  }

  await buildExperienceIndex();
  await buildFewShotIndex();

  const domains = await listDomains();
  console.log(`[Init] Knowledge bases ready:`);
  console.log(`  Schema:     ${domains.length} domains (${domains.join(', ')})`);
  console.log(`  Rules:      ${getAllRules().length}`);
  console.log(`  Experience: ${getAllEntries().length} (${getAllEntries().filter(e => e.verified).length} verified)`);
  console.log(`  FewShot:    ${getAllFewShot().length}`);
}

function registerBackgroundTasks(): void {
  registerTask('ddl-sync', '0 * * * *', runDdlSync);
  registerTask('experience-cleanup', '0 3 * * *', runExperienceCleanup);
  registerTask('fewshot-promotion', '0 4 * * 1', runFewShotPromotion);
  registerTask('table-governance', '0 5 * * 1', runTableGovernance);
  registerTask('quality-judge', '0 6 * * *', () => runQualityJudge(10));
  registerTask('daily-eval', '30 6 * * *', runEvaluation);
  registerTask('cross-kb-check', '0 7 * * *', runCrossKBCheck);
  registerTask('rule-discovery', '0 8 * * 1', runRuleDiscovery);
  registerTask('daily-stats', '55 23 * * *', runDailyStats);
  registerTask('kg-rebuild', '0 2 * * *', buildKnowledgeGraph);
}

function validateConfig(): void {
  if (!config.openai.apiKey && !config.anthropic.apiKey) {
    console.error('[Config] FATAL: Neither OPENAI_API_KEY nor ANTHROPIC_API_KEY is set');
    process.exit(1);
  }
  if (!config.openai.apiKey) console.warn('[Config] OPENAI_API_KEY not set — embedding unavailable');
  if (!config.anthropic.apiKey) console.warn('[Config] ANTHROPIC_API_KEY not set — Tier1 unavailable');
}

function printBanner(): void {
  const { tiers, server } = config;
  console.log('');
  console.log('╔══════════════════════════════════════╗');
  console.log('║     Data Agent NL2SQL Platform       ║');
  console.log('╚══════════════════════════════════════╝');
  console.log('');
  console.log(`  Tier1: ${tiers.tier1.primary.provider}:${tiers.tier1.primary.model}`);
  console.log(`  Tier2: ${tiers.tier2.primary.provider}:${tiers.tier2.primary.model}`);
  console.log(`  Tier3: ${tiers.tier3.primary.provider}:${tiers.tier3.primary.model}`);
  console.log(`  PG:    ${config.pg.host}:${config.pg.port}/${config.pg.database}`);
  console.log(`  HTTP:  http://${server.host}:${server.port}`);
  console.log('');
}

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'server';

  validateConfig();
  printBanner();

  let pgReady = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    pgReady = await testConnection();
    if (pgReady) break;
    console.warn(`[Init] PostgreSQL not reachable (attempt ${attempt}/3), retrying in 2s...`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!pgReady) console.warn('[Init] PostgreSQL not reachable — starting in degraded mode');
  else console.log('[Init] PostgreSQL connected');

  await initKnowledgeBases();

  if (mode === 'cli') {
    await runCli();
  } else {
    registerBackgroundTasks();
    startScheduler();
    const app = await buildServer();
    serverInstance = app;
    await app.listen({ port: config.server.port, host: config.server.host });
    console.log(`[Init] Server listening on http://${config.server.host}:${config.server.port}`);
  }
}

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[Shutdown] Received ${signal}`);
  stopScheduler();

  if (serverInstance) {
    try { await serverInstance.close(); console.log('[Shutdown] HTTP server closed'); }
    catch { /* best effort */ }
  }

  try { await saveExperience(); console.log('[Shutdown] Experience KB saved'); }
  catch { /* best effort */ }

  try { await closePool(); console.log('[Shutdown] DB pool closed'); }
  catch { /* best effort */ }

  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
