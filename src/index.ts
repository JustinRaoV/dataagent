import { config } from './config.js';
import { startServer } from './api/server.js';
import { loadBusinessRules } from './kb/business-rule/store.js';
import { loadExperience, saveExperience } from './kb/experience/store.js';
import { loadFewShot } from './kb/fewshot/store.js';
import { buildExperienceIndex } from './kb/experience/retriever.js';
import { buildFewShotIndex } from './kb/fewshot/retriever.js';
import { registerTask, startScheduler, stopScheduler } from './background/scheduler.js';
import { formatTrace } from './serving/trace.js';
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
import { executeQuery } from './serving/graph.js';
import { buildServer } from './api/server.js';
import { createInterface } from 'readline';
import type { FastifyInstance } from 'fastify';

let serverInstance: FastifyInstance | null = null;

async function initKnowledgeBases(): Promise<void> {
  console.log('[Init] Loading knowledge bases...');

  try {
    await loadBusinessRules();
    console.log('[Init] BusinessRule KB loaded');
  } catch (err) {
    console.error(`[Init] Failed to load BusinessRule KB from ${config.paths.businessRules}`);
    console.error(`       → Check that the file exists and is valid JSON`);
    console.error(`       → Error: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }

  try {
    await loadExperience();
    console.log('[Init] Experience KB loaded');
  } catch (err) {
    console.warn(`[Init] Experience KB load warning: ${err instanceof Error ? err.message : err}`);
    console.warn('       → Starting with empty Experience KB');
  }

  try {
    await loadFewShot();
    console.log('[Init] FewShot KB loaded');
  } catch (err) {
    console.warn(`[Init] FewShot KB load warning: ${err instanceof Error ? err.message : err}`);
    console.warn('       → Starting with empty FewShot KB');
  }

  // Verify Schema KB directory exists
  try {
    const { access } = await import('fs/promises');
    await access(config.paths.schemaKb);
  } catch {
    console.error(`[Init] Schema KB directory not found: ${config.paths.schemaKb}`);
    console.error('       → Create the directory with DOMAIN.md files and table cards');
    process.exit(1);
  }

  await buildExperienceIndex();
  await buildFewShotIndex();

  // Print KB stats
  const { getAllRules } = await import('./kb/business-rule/store.js');
  const { getAllEntries } = await import('./kb/experience/store.js');
  const { getAllFewShot: getFewShot } = await import('./kb/fewshot/store.js');
  const { listDomains } = await import('./kb/schema/loader.js');
  const domains = await listDomains();
  console.log(`[Init] Knowledge bases ready:`);
  console.log(`  Schema KB:       ${domains.length} domains (${domains.join(', ')})`);
  console.log(`  BusinessRule KB:  ${getAllRules().length} rules`);
  console.log(`  Experience KB:    ${getAllEntries().length} entries (${getAllEntries().filter(e => e.verified).length} verified)`);
  console.log(`  FewShot KB:       ${getFewShot().length} examples`);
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

async function runCli(): Promise<void> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const sessionId = `cli_${Date.now()}`;

  console.log('\n=== Data Agent CLI ===');
  console.log(`Session: ${sessionId}`);
  console.log('输入自然语言查询，按 Enter 执行。');
  console.log('  /quit    退出');
  console.log('  /new     开始新会话');
  console.log('  /eval    运行评测');
  console.log('  /bench   性能基准测试');
  console.log('');

  let currentSessionId = sessionId;

  const ask = (): void => {
    rl.question('> ', async (input) => {
      const trimmed = input.trim();

      if (!trimmed || trimmed === '/quit' || trimmed === '/exit') {
        console.log('Bye!');
        rl.close();
        process.exit(0);
      }

      if (trimmed === '/new') {
        currentSessionId = `cli_${Date.now()}`;
        console.log(`\n[新会话] ${currentSessionId}\n`);
        ask();
        return;
      }

      if (trimmed === '/eval') {
        try {
          const { runFullEvaluation } = await import('./eval/runner.js');
          console.log('\n[评测中...]\n');
          const report = await runFullEvaluation();
          console.log(`[评测结果] ${report.passed}/${report.total} 通过 (${(report.accuracy * 100).toFixed(1)}%)`);
          console.log(`[按域] ${Object.entries(report.byDomain).map(([d, v]) => `${d}: ${(v.accuracy * 100).toFixed(0)}%`).join(', ')}`);
          console.log(`[按错误类型] ${Object.entries(report.byErrorType).map(([t, n]) => `${t}: ${n}`).join(', ')}`);
          console.log(`[平均延迟] ${report.avgLatencyMs.toFixed(0)}ms\n`);
        } catch (err) {
          console.error('[Eval Error]', err instanceof Error ? err.message : err);
        }
        ask();
        return;
      }

      if (trimmed === '/bench') {
        try {
          const { runBenchmark } = await import('./eval/benchmark.js');
          console.log('\n[基准测试中...]\n');
          const r = await runBenchmark(1, undefined, 10);
          console.log(`[延迟] p50=${r.latency.p50}ms  p95=${r.latency.p95}ms  p99=${r.latency.p99}ms  mean=${r.latency.mean}ms`);
          console.log(`[Token] mean=${r.tokensPerQuery.mean}  [Cost] mean=$${r.costPerQuery.mean.toFixed(4)}  total=$${r.costPerQuery.total.toFixed(4)}`);
          console.log(`[成功率] ${(r.successRate * 100).toFixed(1)}%\n`);
        } catch (err) {
          console.error('[Bench Error]', err instanceof Error ? err.message : err);
        }
        ask();
        return;
      }

      try {
        console.log('\n[处理中...]\n');
        const result = await executeQuery({
          query: trimmed,
          sessionId: currentSessionId,
        });

        if (result.clarification && !result.sql) {
          console.log(`[澄清] ${result.clarification}\n`);
        } else {
          if (result.sql) {
            console.log(`[SQL]\n${result.sql}\n`);
          }
          if (result.analysis) {
            console.log(`[分析]\n${result.analysis}\n`);
          }
          console.log(`[模式: ${result.mode} | 置信度: ${result.confidence} | 域: ${result.matchedDomains.join(',') || 'none'} | LLM调用: ${result.budgetUsage.llmCalls} | 费用: $${result.budgetUsage.costUsd.toFixed(4)}]`);
          if (result.error) {
            console.log(`[错误] ${result.error}`);
          }
          if (result.trace) {
            console.log(`[Trace]\n${formatTrace(result.trace)}`);
          }
          console.log('');
        }
      } catch (err) {
        console.error('[Error]', err instanceof Error ? err.message : err);
      }

      ask();
    });
  };

  ask();
}

function validateConfig(): void {
  const warnings: string[] = [];

  if (!config.openai.apiKey && !config.anthropic.apiKey) {
    console.error('[Config] FATAL: Neither OPENAI_API_KEY nor ANTHROPIC_API_KEY is set');
    console.error('         At least one LLM provider API key is required');
    process.exit(1);
  }

  if (!config.openai.apiKey) {
    warnings.push('OPENAI_API_KEY not set — embedding and Tier2/3 fallback unavailable');
  }
  if (!config.anthropic.apiKey) {
    warnings.push('ANTHROPIC_API_KEY not set — Tier1 primary (Reflect/Analysis) unavailable');
  }

  for (const w of warnings) {
    console.warn(`[Config] Warning: ${w}`);
  }
}

function printBanner(): void {
  const { tiers, server } = config;
  console.log('');
  console.log('╔══════════════════════════════════════╗');
  console.log('║     Data Agent NL2SQL Platform       ║');
  console.log('╚══════════════════════════════════════╝');
  console.log('');
  console.log(`  Tier1 (Reflect/Analysis): ${tiers.tier1.primary.provider}:${tiers.tier1.primary.model}`);
  console.log(`  Tier2 (SQL Agent):        ${tiers.tier2.primary.provider}:${tiers.tier2.primary.model}`);
  console.log(`  Tier3 (Entry/Routing):    ${tiers.tier3.primary.provider}:${tiers.tier3.primary.model}`);
  console.log(`  PostgreSQL:               ${config.pg.host}:${config.pg.port}/${config.pg.database}`);
  console.log(`  Server:                   http://${server.host}:${server.port}`);
  console.log('');
}

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'server';

  validateConfig();
  printBanner();

  // Check PostgreSQL connectivity
  const { testConnection } = await import('./sql/executor.js');
  let pgReady = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    pgReady = await testConnection();
    if (pgReady) break;
    console.warn(`[Init] PostgreSQL not reachable (attempt ${attempt}/3), retrying in 2s...`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!pgReady) {
    console.warn('[Init] PostgreSQL not reachable — starting in degraded mode (SQL execution will fail)');
  } else {
    console.log('[Init] PostgreSQL connected');
  }
  await initKnowledgeBases();

  if (mode === 'cli') {
    await runCli();
  } else {
    registerBackgroundTasks();
    startScheduler();
    const app = await buildServer();
    serverInstance = app;
    await app.listen({ port: config.server.port, host: config.server.host });
    console.log(`Server listening on http://${config.server.host}:${config.server.port}`);
  }
}

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[Shutdown] Received ${signal}, cleaning up...`);
  stopScheduler();

  if (serverInstance) {
    try {
      await serverInstance.close();
      console.log('[Shutdown] HTTP server closed (in-flight requests drained)');
    } catch { /* best effort */ }
  }

  try {
    await saveExperience();
    console.log('[Shutdown] Experience KB saved');
  } catch { /* best effort */ }

  try {
    const { closePool } = await import('./sql/executor.js');
    await closePool();
    console.log('[Shutdown] Database pool closed');
  } catch { /* best effort */ }

  console.log('[Shutdown] Done');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
