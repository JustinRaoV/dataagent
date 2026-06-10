import { tierChat } from '../../llm/tiers.js';
import { checkBudget } from '../budget-guard.js';
import { formatResultTable } from '../result-formatter.js';
import type { AgentState, Confidence } from '../../types/state.js';

export async function analysisNode(state: AgentState): Promise<Partial<AgentState>> {
  const {
    raw_query, rewritten_query, generated_sql, sql_result,
    schema_context, business_rules, confidence, error,
    feedback_history, budget_usage,
  } = state;

  if (!sql_result || sql_result.length === 0) {
    const analysis = buildEmptyResultAnalysis(state);
    return {
      analysis,
      confidence: confidence === 'unknown' ? 'low' : confidence,
    };
  }

  // Budget exceeded: skip LLM analysis, return raw result summary
  const budgetCheck = checkBudget(state);
  if (budgetCheck.exceeded) {
    const table = formatResultTable(sql_result, 20);
    return {
      analysis: `### 查询结果\n${table}\n\n*（已达 token 预算上限，跳过 LLM 分析）*`,
      confidence: confidence === 'unknown' ? 'medium' : confidence,
    };
  }

  const prompt = buildAnalysisPrompt(state);

  const response = await tierChat(
    'tier1',
    [
      { role: 'system', content: ANALYSIS_SYSTEM_PROMPT, cacheControl: 'ephemeral' },
      { role: 'user', content: prompt },
    ],
    { maxTokens: 2048 },
  );

  let finalConfidence: Confidence = confidence;
  if (finalConfidence === 'unknown') {
    finalConfidence = computePostHocConfidence(state);
  }

  return {
    analysis: response.content,
    confidence: finalConfidence,
    budget_usage: {
      tokens_used: budget_usage.tokens_used + response.usage.promptTokens + response.usage.completionTokens,
      cost_usd: budget_usage.cost_usd + (response.costUsd ?? 0),
      llm_calls: budget_usage.llm_calls + 1,
    },
  };
}

const ANALYSIS_SYSTEM_PROMPT = `你是一个数据分析师，负责将 SQL 查询结果整理为业务语言的分析报告。

## 输出要求
1. 将结果整理为清晰的 Markdown 表格
2. 用业务语言解释数据含义和关键发现
3. 附上口径说明：数据来源表、计算公式、时间范围、过滤条件
4. 如果有不确定性（confidence 非 high），明确说明

## 格式
### 查询结果
[Markdown 表格]

### 分析
[业务语言的数据解释，突出关键发现和趋势]

### 口径说明
- 来源表: [列出查询使用的所有表名]
- 计算公式: [如有 BusinessRule 定义，必须原文引用公式和注意事项]
- 时间范围: [明确列出时间过滤条件]
- 过滤条件: [列出 WHERE 中的所有业务过滤条件]
- 数据更新: [注明数据的更新频率和最新可用日期]

### 可复现 SQL
\`\`\`sql
[原封不动复制输入的 SQL]
\`\`\``;

function buildAnalysisPrompt(state: AgentState): string {
  const parts: string[] = [];

  parts.push(`## 用户问题\n${state.raw_query}`);
  parts.push(`## 标准化查询\n${state.rewritten_query}`);
  parts.push(`## SQL\n\`\`\`sql\n${state.generated_sql}\n\`\`\``);

  if (state.sql_result && state.sql_result.length > 0) {
    const headers = Object.keys(state.sql_result[0]);
    const table = [
      `| ${headers.join(' | ')} |`,
      `| ${headers.map(() => '---').join(' | ')} |`,
      ...state.sql_result.slice(0, 50).map(
        (row) => `| ${headers.map((h) => String(row[h] ?? '')).join(' | ')} |`,
      ),
    ].join('\n');

    parts.push(`## 查询结果（${state.sql_result.length} 行）\n${table}`);
  }

  if (state.schema_context.length > 0) {
    parts.push('## 数据来源');
    for (const card of state.schema_context) {
      parts.push(`- ${card.fullName} (${card.layer}): ${card.granularity}`);
    }
  }

  if (state.business_rules.length > 0) {
    parts.push('## 指标定义');
    for (const r of state.business_rules) {
      parts.push(`- ${r.metricName}: ${r.formula} (${r.unit})`);
    }
  }

  if (state.feedback_history.length > 0) {
    const last = state.feedback_history[state.feedback_history.length - 1];
    if (last.missing_evidence.length > 0) {
      parts.push(`## 注意：存在未消解的不确定性\n${last.missing_evidence.join('\n')}`);
    }
  }

  // Warn if DWD-level tables were used for aggregate queries
  const dwdTables = state.schema_context.filter((c) => c.layer === 'DWD' || c.layer === 'ODS');
  if (dwdTables.length > 0 && state.features.needs_aggregation) {
    parts.push(
      `## 提示\n本查询使用了明细层表（${dwdTables.map(t => t.tableName).join(', ')}），` +
      '查询可能较慢。如需更快的结果，可直接询问汇总指标（使用 DWS/ADS 层表）。',
    );
  }

  if (state.warnings && state.warnings.length > 0) {
    parts.push(`## 校验警告\n${state.warnings.map(w => `- ${w}`).join('\n')}`);
  }

  return parts.join('\n\n');
}

function buildEmptyResultAnalysis(state: AgentState): string {
  const parts: string[] = [];

  parts.push(`### 查询结果\n未返回数据。`);

  if (state.error) {
    parts.push(`### 错误信息\n${state.error}`);
  }

  if (state.generated_sql) {
    parts.push(`### 使用的 SQL\n\`\`\`sql\n${state.generated_sql}\n\`\`\``);
  }

  parts.push('### 可能的原因');
  parts.push('- 查询的时间范围内没有匹配数据');
  parts.push('- 过滤条件过于严格');
  parts.push('- 数据尚未就绪（T+1 延迟）');

  return parts.join('\n\n');
}

function computePostHocConfidence(state: AgentState): Confidence {
  if (state.error) return 'low';
  if (!state.sql_result || state.sql_result.length === 0) return 'low';

  const hasHighExperience = state.experience_hits.some(
    (h) => h.score >= 0.95 && h.entry.verified,
  );
  if (hasHighExperience) return 'high';

  if (state.generated_sql && state.sql_result.length > 0) return 'medium';

  return 'unknown';
}
