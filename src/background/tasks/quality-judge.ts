import { writeFile } from 'fs/promises';
import { z } from 'zod';
import { tierStructuredOutput } from '../../llm/tiers.js';
import { loadAllQueries, type QueryLogEntry } from '../../serving/query-logger.js';
import { createLogger } from '../../logger.js';

const log = createLogger('quality-judge');

const JudgeScoreSchema = z.object({
  accuracy: z.number().min(1).max(5),
  faithfulness: z.number().min(1).max(5),
  conciseness: z.number().min(1).max(5),
  reasoning: z.string(),
});

interface JudgeResult {
  query: string;
  sql: string;
  scores: {
    accuracy: number;
    faithfulness: number;
    conciseness: number;
  };
  reasoning: string;
  timestamp: string;
}

export interface QualityReport {
  sampleSize: number;
  avgAccuracy: number;
  avgFaithfulness: number;
  avgConciseness: number;
  results: JudgeResult[];
  timestamp: string;
}

export async function runQualityJudge(
  sampleSize = 10,
): Promise<QualityReport> {
  const queryLog = await loadAllQueries();
  if (queryLog.length === 0) {
    log.info('No query log found');
    return emptyReport();
  }

  const successfulQueries = queryLog.filter((q) => q.success && q.sql);
  if (successfulQueries.length === 0) {
    log.info('No successful queries to evaluate');
    return emptyReport();
  }

  // Sample evenly across time
  const sampled = sampleEvenly(successfulQueries, sampleSize);
  const results: JudgeResult[] = [];

  for (const entry of sampled) {
    try {
      const { data } = await tierStructuredOutput(
        'tier1',
        [
          { role: 'system', content: JUDGE_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `用户查询: ${entry.query}\n\n生成的SQL:\n${entry.sql}`,
          },
        ],
        JudgeScoreSchema,
        'quality_score',
      );

      results.push({
        query: entry.query,
        sql: entry.sql,
        scores: {
          accuracy: data.accuracy,
          faithfulness: data.faithfulness,
          conciseness: data.conciseness,
        },
        reasoning: data.reasoning,
        timestamp: entry.timestamp,
      });
    } catch (err) {
      log.warn('Failed to judge query', { query: entry.query, error: String(err) });
    }
  }

  const report: QualityReport = {
    sampleSize: results.length,
    avgAccuracy: avg(results.map((r) => r.scores.accuracy)),
    avgFaithfulness: avg(results.map((r) => r.scores.faithfulness)),
    avgConciseness: avg(results.map((r) => r.scores.conciseness)),
    results,
    timestamp: new Date().toISOString(),
  };

  await writeFile('data/quality_report.json', JSON.stringify(report, null, 2), 'utf-8');
  log.info('Evaluation complete', {
    sampleSize: results.length,
    accuracy: report.avgAccuracy,
    faithfulness: report.avgFaithfulness,
    conciseness: report.avgConciseness,
  });

  return report;
}

const JUDGE_SYSTEM_PROMPT = `你是一个 SQL 质量评估专家。请对给定的"用户查询 → 生成SQL"配对进行评分。

## 评分维度（1-5分）
- **accuracy（准确度）**: SQL 是否正确回答了用户的问题？表选择、字段引用、聚合逻辑、过滤条件是否正确？
- **faithfulness（忠实度）**: SQL 是否忠实于用户的原始意图？是否过度解读或遗漏了查询条件？
- **conciseness（简洁度）**: SQL 是否简洁高效？是否有不必要的子查询、冗余 JOIN 或过于复杂的表达？

## 评分标准
- 5: 优秀 — 完全正确、忠实、简洁
- 4: 良好 — 基本正确，有小瑕疵
- 3: 一般 — 部分正确，需要修改
- 2: 较差 — 存在明显错误
- 1: 很差 — 完全错误

请同时在 reasoning 中用 1-2 句话简要说明评分理由。`;

function sampleEvenly<T>(arr: T[], n: number): T[] {
  if (arr.length <= n) return arr;
  const step = arr.length / n;
  const sampled: T[] = [];
  for (let i = 0; i < n; i++) {
    sampled.push(arr[Math.floor(i * step)]);
  }
  return sampled;
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

function emptyReport(): QualityReport {
  return {
    sampleSize: 0,
    avgAccuracy: 0,
    avgFaithfulness: 0,
    avgConciseness: 0,
    results: [],
    timestamp: new Date().toISOString(),
  };
}
