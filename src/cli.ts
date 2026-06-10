import { createInterface } from 'readline';
import { executeQuery } from './serving/graph.js';
import { formatTrace } from './serving/trace.js';

export async function runCli(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let sessionId = `cli_${Date.now()}`;

  console.log('\n=== Data Agent CLI ===');
  console.log(`Session: ${sessionId}`);
  console.log('输入自然语言查询，按 Enter 执行。');
  console.log('  /quit    退出');
  console.log('  /new     开始新会话');
  console.log('  /eval    运行评测');
  console.log('  /bench   性能基准测试');
  console.log('');

  const ask = (): void => {
    rl.question('> ', async (input) => {
      const trimmed = input.trim();

      if (!trimmed || trimmed === '/quit' || trimmed === '/exit') {
        console.log('Bye!');
        rl.close();
        process.exit(0);
      }

      if (trimmed === '/new') {
        sessionId = `cli_${Date.now()}`;
        console.log(`\n[新会话] ${sessionId}\n`);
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
        const result = await executeQuery({ query: trimmed, sessionId });

        if (result.clarification && !result.sql) {
          console.log(`[澄清] ${result.clarification}\n`);
        } else {
          if (result.sql) console.log(`[SQL]\n${result.sql}\n`);
          if (result.analysis) console.log(`[分析]\n${result.analysis}\n`);
          console.log(`[模式: ${result.mode} | 置信度: ${result.confidence} | 域: ${result.matchedDomains.join(',') || 'none'} | LLM调用: ${result.budgetUsage.llmCalls} | 费用: $${result.budgetUsage.costUsd.toFixed(4)}]`);
          if (result.error) console.log(`[错误] ${result.error}`);
          if (result.trace) console.log(`[Trace]\n${formatTrace(result.trace)}`);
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
