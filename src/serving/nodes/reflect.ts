import { z } from 'zod';
import { tierStructuredOutput } from '../../llm/tiers.js';
import { checkBudget } from '../budget-guard.js';
import type { AgentState } from '../../types/state.js';
import type { ReflectFeedback } from '../../types/feedback.js';

const ReflectOutputSchema = z.object({
  verdict: z.enum(['pass', 'retry', 'abort']),
  error_type: z.enum([
    'sql_error', 'empty_result', 'wrong_granularity',
    'missing_dimension', 'metric_mismatch', 'incomplete_answer',
  ]).nullable(),
  missing_evidence: z.array(z.string()),
  suggested_fix: z.string(),
  retry_targets: z.array(z.enum(['retry_sql_only', 'retry_with_more_tables'])),
});

export async function reflectNode(state: AgentState): Promise<Partial<AgentState>> {
  const {
    rewritten_query, generated_sql, sql_result, schema_context,
    business_rules, iteration_count, budget_usage,
  } = state;

  const budgetCheck = checkBudget(state);
  if (budgetCheck.exceeded) {
    return {
      feedback_history: [{
        verdict: 'abort',
        error_type: null,
        missing_evidence: [budgetCheck.reason],
        suggested_fix: '',
        retry_targets: [],
      }],
      iteration_count: iteration_count + 1,
      confidence: 'low',
    };
  }

  const systemPrompt = `你是一个 SQL 语义评估专家。你的任务是从语义层评估"生成的 SQL + 执行结果"是否真正回答了用户的问题。

## 你需要检查
1. **粒度匹配**: SQL 是否查了正确粒度的表（秒级/事件级/日汇总/车队级）
2. **维度完整**: GROUP BY 是否包含用户要求的所有分组维度（"按X对比"必须有 GROUP BY X）
3. **口径一致**: 指标计算是否与 BusinessRule 定义一致（公式、过滤条件、分母）
4. **分区裁剪**: 是否包含日期分区过滤条件（缺失会导致全表扫描）
5. **结果完整性**: 结果是否完整回答了用户问题，而不是只回答了部分
6. **逻辑正确**: JOIN 条件是否合理、WHERE 过滤是否遗漏

## 常见错误模式（重点检查）
- 用秒级原表(sec_telemetry)做聚合统计 → 应该用事件汇总表或日汇总表
- 缺少 trigger_source 过滤（泊车成功率分母应排除系统自检）
- 急刹车在秒级表自行卡阈值 → 应该用 event_type='HARD_BRAKE'
- 比率计算分母为零未处理 → 应使用 NULLIF
- "对比"问题没有 GROUP BY → 返回的是总和而非分组

## 输出规则
- verdict=pass: SQL 和结果正确回答了用户问题
- verdict=retry: 存在可修正的问题，给出具体修改建议
- verdict=abort: 问题无法在当前知识范围内解决

## retry_targets 规则
- retry_sql_only: 仅需修改 SQL（不需要更多表信息）
- retry_with_more_tables: 需要检索更多表（当前 schema 不够）`;

  const userPrompt = buildReflectPrompt(state);

  const { data, usage, costUsd } = await tierStructuredOutput(
    'tier1',
    [
      { role: 'system', content: systemPrompt, cacheControl: 'ephemeral' },
      { role: 'user', content: userPrompt },
    ],
    ReflectOutputSchema,
    'reflect_output',
  );

  const feedback: ReflectFeedback = {
    verdict: data.verdict,
    error_type: data.error_type,
    missing_evidence: data.missing_evidence,
    suggested_fix: data.suggested_fix,
    retry_targets: data.retry_targets,
  };

  let confidence = state.confidence;
  if (data.verdict === 'pass') confidence = 'high';
  else if (iteration_count >= 2) confidence = 'low';
  else if (data.verdict === 'abort') confidence = 'very_low';

  return {
    feedback_history: [feedback],
    iteration_count: iteration_count + 1,
    confidence,
    budget_usage: {
      tokens_used: budget_usage.tokens_used + usage.promptTokens + usage.completionTokens,
      cost_usd: budget_usage.cost_usd + (costUsd ?? 0),
      llm_calls: budget_usage.llm_calls + 1,
    },
  };
}

export function routeAfterReflect(state: AgentState): string {
  const lastFeedback = state.feedback_history[state.feedback_history.length - 1];

  if (!lastFeedback || lastFeedback.verdict === 'pass') {
    return 'analysis';
  }

  if (lastFeedback.verdict === 'abort' || state.iteration_count >= 3) {
    return 'analysis';
  }

  if (lastFeedback.retry_targets.includes('retry_with_more_tables')) {
    return 'retrieval';
  }

  return 'sql_agent';
}

function buildReflectPrompt(state: AgentState): string {
  const parts: string[] = [];

  parts.push(`## 用户原始问题\n${state.rewritten_query}`);

  parts.push(`## 生成的 SQL\n\`\`\`sql\n${state.generated_sql}\n\`\`\``);

  if (state.sql_result) {
    const preview = state.sql_result.slice(0, 10);
    parts.push(`## 执行结果（前 ${preview.length} 行）\n${JSON.stringify(preview, null, 2)}`);
    parts.push(`总行数: ${state.sql_result.length}`);
  } else {
    parts.push('## 执行结果\n无结果（结果为空或执行失败）');
  }

  if (state.error) {
    parts.push(`## 执行错误\n${state.error}`);
  }

  if (state.schema_context.length > 0) {
    parts.push('## 使用的表');
    for (const card of state.schema_context) {
      parts.push(`- ${card.fullName} (${card.layer}, 粒度: ${card.granularity})`);
      parts.push(`  适用: ${card.suitableScenarios.join(', ')}`);
      if (card.unsuitableScenarios.length > 0) {
        parts.push(`  不适用: ${card.unsuitableScenarios.join(', ')}`);
      }
    }
  }

  if (state.business_rules.length > 0) {
    parts.push('## 业务指标定义');
    for (const r of state.business_rules) {
      parts.push(`- ${r.metricName}: ${r.formula} — ${r.note}`);
    }
  }

  if (state.warnings && state.warnings.length > 0) {
    parts.push('## SQL 校验警告（请重点检查）');
    for (const w of state.warnings) {
      parts.push(`- ${w}`);
    }
  }

  return parts.join('\n\n');
}
