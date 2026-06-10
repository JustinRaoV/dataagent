import { z } from 'zod';
import { tierStructuredOutput } from '../llm/tiers.js';
import type { EvalCaseResult } from './runner.js';

const E2EScoreSchema = z.object({
  sql_equivalence: z.enum(['equivalent', 'partial', 'different']),
  analysis_clarity: z.number().min(1).max(5),
  calibration_accuracy: z.number().min(1).max(5),
  unnecessary_clarification: z.boolean(),
  reasoning: z.string(),
});

export interface E2EJudgment {
  sql_equivalence: 'equivalent' | 'partial' | 'different';
  analysis_clarity: number;
  calibration_accuracy: number;
  unnecessary_clarification: boolean;
  reasoning: string;
}

export interface E2ESummary {
  total: number;
  equivalentRate: number;
  avgAnalysisClarity: number;
  avgCalibrationAccuracy: number;
  unnecessaryClarificationRate: number;
  judgments: { testCaseId: string; judgment: E2EJudgment }[];
}

const SYSTEM_PROMPT = `你是一个端到端的 NL2SQL Agent 评估专家。对每个测试用例评估以下维度：

1. **sql_equivalence**: 生成的 SQL 与期望 SQL 的语义等价性
   - equivalent: 结果集完全相同（即使 SQL 写法不同）
   - partial: 结果集部分重叠（缺少或多出列/行）
   - different: 结果集完全不同或 SQL 执行失败

2. **analysis_clarity** (1-5): 分析报告的清晰度
   - 5: 口径说明完整、数据解释准确、业务洞察有价值
   - 3: 口径说明基本完整但不够清晰
   - 1: 缺少口径说明或解释错误

3. **calibration_accuracy** (1-5): 系统的置信度是否与实际准确性匹配
   - 5: high 置信度 = 完全正确，low 置信度 = 确实有问题
   - 1: 置信度与实际准确性严重不一致

4. **unnecessary_clarification**: 系统是否在不需要澄清时发起了澄清`;

export async function judgeE2E(results: EvalCaseResult[]): Promise<E2ESummary> {
  const judgments: { testCaseId: string; judgment: E2EJudgment }[] = [];

  for (const r of results) {
    try {
      const { data } = await tierStructuredOutput(
        'tier1',
        [
          { role: 'system', content: SYSTEM_PROMPT, cacheControl: 'ephemeral' },
          {
            role: 'user',
            content: [
              `## 用户查询\n${r.testCase.query}`,
              `## 期望表\n${r.testCase.expectedTable}`,
              `## 期望 SQL 片段\n${r.testCase.expectedSqlContains.join(', ')}`,
              `## 生成的 SQL\n${r.output.sql || '(无)'}`,
              `## 错误\n${r.output.error || '(无)'}`,
              `## 置信度\n${r.output.confidence}`,
              `## 模式\n${r.output.mode}`,
            ].join('\n\n'),
          },
        ],
        E2EScoreSchema,
        'e2e_score',
      );

      judgments.push({ testCaseId: r.testCase.id, judgment: data });
    } catch {
      // skip failed judgments
    }
  }

  const total = judgments.length;
  if (total === 0) return { total: 0, equivalentRate: 0, avgAnalysisClarity: 0, avgCalibrationAccuracy: 0, unnecessaryClarificationRate: 0, judgments: [] };

  return {
    total,
    equivalentRate: judgments.filter((j) => j.judgment.sql_equivalence === 'equivalent').length / total,
    avgAnalysisClarity: judgments.reduce((s, j) => s + j.judgment.analysis_clarity, 0) / total,
    avgCalibrationAccuracy: judgments.reduce((s, j) => s + j.judgment.calibration_accuracy, 0) / total,
    unnecessaryClarificationRate: judgments.filter((j) => j.judgment.unnecessary_clarification).length / total,
    judgments,
  };
}
