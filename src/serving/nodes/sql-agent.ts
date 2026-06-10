import { Parser } from 'node-sql-parser';
import { tierChat } from '../../llm/tiers.js';
import { executeSql, explainSql } from '../../sql/executor.js';
import { validateSql, ensureLimit } from '../../sql/validator.js';
import { checkTableHallucination } from '../../sql/hallucination-check.js';
import { getCached, setCached } from '../../sql/result-cache.js';
import { POSTGRES_DIALECT_RULES } from '../../sql/dialect.js';
import { maskResultRows } from '../../security/pii.js';
import { hasGeoRawAccess } from '../../security/rbac.js';
import { checkBudget } from '../budget-guard.js';
import { recordFailure } from '../../kb/experience/store.js';
import type { AgentState, BudgetUsage } from '../../types/state.js';
import type { ChatResponse } from '../../llm/provider.js';
import type { SchemaCard } from '../../types/kb.js';

const sqlParser = new Parser();

function addUsage(base: BudgetUsage, ...responses: (ChatResponse & { costUsd?: number })[]): BudgetUsage {
  let tokens = base.tokens_used;
  let cost = base.cost_usd;
  let calls = base.llm_calls;
  for (const r of responses) {
    tokens += r.usage.promptTokens + r.usage.completionTokens;
    cost += r.costUsd ?? 0;
    calls += 1;
  }
  return { tokens_used: tokens, cost_usd: cost, llm_calls: calls };
}

export async function sqlAgentNode(state: AgentState): Promise<Partial<AgentState>> {
  const { schema_context, user_role, budget_usage } = state;

  const budgetCheck = checkBudget(state);
  if (budgetCheck.exceeded) {
    return { error: `Budget exceeded, skipping SQL generation: ${budgetCheck.reason}` };
  }

  // Direct reuse from Experience KB
  if (state.generated_sql && state.confidence === 'high') {
    const validation = validateSql(state.generated_sql);
    if (validation.valid) {
      const result = await executeSql(ensureLimit(state.generated_sql), state.mode);
      if (!result.error) {
        return {
          sql_result: maskResultRows(result.rows, hasGeoRawAccess(user_role)),
          error: null,
        };
      }
    }
    const reusedEntry = state.experience_hits.find((h) => h.entry.sql === state.generated_sql);
    if (reusedEntry) recordFailure(reusedEntry.entry.id);
  }

  const resetConfidence = state.confidence === 'high' ? 'unknown' as const : undefined;

  const response = await tierChat(
    'tier2',
    [
      { role: 'system', content: SYSTEM_PROMPT, cacheControl: 'ephemeral' },
      { role: 'user', content: buildUserPrompt(state) },
    ],
    { maxTokens: 2048 },
  );

  const sql = extractSql(response.content);
  if (!sql) {
    return {
      error: 'Failed to extract SQL from LLM response',
      generated_sql: '',
      sql_result: null,
      budget_usage: addUsage(budget_usage, response),
    };
  }

  const validation = validateSql(sql);
  if (!validation.valid) {
    return {
      generated_sql: sql,
      error: `SQL validation failed: ${validation.errors.join('; ')}`,
      sql_result: null,
      budget_usage: addUsage(budget_usage, response),
    };
  }

  const sqlWarnings = [
    ...validateFieldReferences(sql, schema_context),
    ...checkPartitionFilters(sql, schema_context),
  ];

  const hallucinationCheck = await checkTableHallucination(sql);
  if (!hallucinationCheck.passed) {
    return {
      generated_sql: sql,
      error: `Hallucination blocked: ${hallucinationCheck.message}`,
      sql_result: null,
      warnings: sqlWarnings,
      budget_usage: addUsage(budget_usage, response),
    };
  }

  if (state.mode === 'expert') {
    const explain = await explainSql(sql);
    if (!explain.valid) {
      return {
        generated_sql: sql,
        error: `SQL EXPLAIN failed: ${explain.error}`,
        sql_result: null,
        warnings: sqlWarnings,
        budget_usage: addUsage(budget_usage, response),
      };
    }
  }

  // Check global SQL result cache before executing
  const finalSql = ensureLimit(sql);
  const cachedRows = getCached(finalSql);
  if (cachedRows) {
    return {
      generated_sql: sql,
      sql_result: maskResultRows(cachedRows, hasGeoRawAccess(user_role)),
      error: null,
      warnings: sqlWarnings,
      ...(resetConfidence ? { confidence: resetConfidence } : {}),
      budget_usage: addUsage(budget_usage, response),
    };
  }

  const result = await executeSql(finalSql, state.mode);

  if (!result.error && result.rows.length > 0) {
    setCached(finalSql, result.rows);
  }

  // On execution error: retry with EXPLAIN diagnostics
  if (result.error && state.iteration_count === 0 && !budgetCheck.exceeded) {
    // Collect EXPLAIN plan for diagnostic context
    let explainHint = '';
    try {
      const explain = await explainSql(sql);
      if (explain.valid) {
        explainHint = `\n\nEXPLAIN 分析：估计行数 ${explain.estimatedRows}，总代价 ${explain.estimatedCost.toFixed(0)}`;
        if (explain.estimatedRows > 1_000_000) explainHint += '（全表扫描风险，请检查分区过滤条件）';
        if (explain.estimatedCost > 50_000) explainHint += '（代价过高，请检查 JOIN 条件和索引）';
      }
    } catch { /* EXPLAIN failed too, just use error message */ }

    const retryResponse = await tierChat(
      'tier2',
      [
        { role: 'system', content: SYSTEM_PROMPT, cacheControl: 'ephemeral' },
        { role: 'user', content: buildUserPrompt(state) },
        { role: 'assistant', content: `\`\`\`sql\n${sql}\n\`\`\`` },
        { role: 'user', content: `SQL 执行报错：${result.error}${explainHint}\n请修正 SQL 后重新生成。只输出修正后的 SQL。` },
      ],
      { maxTokens: 2048 },
    );

    const retrySql = extractSql(retryResponse.content);
    if (retrySql) {
      const retryValidation = validateSql(retrySql);
      if (retryValidation.valid) {
        const retryResult = await executeSql(ensureLimit(retrySql), state.mode);
        if (!retryResult.error) {
          return {
            generated_sql: retrySql,
            sql_result: maskResultRows(retryResult.rows, hasGeoRawAccess(user_role)),
            error: null,
            warnings: sqlWarnings,
            ...(resetConfidence ? { confidence: resetConfidence } : {}),
            budget_usage: addUsage(budget_usage, response, retryResponse),
          };
        }
      }
    }

    return {
      generated_sql: retrySql ?? sql,
      error: `SQL execution error (after retry): ${result.error}`,
      sql_result: null,
      warnings: sqlWarnings,
      budget_usage: addUsage(budget_usage, response, retryResponse),
    };
  }

  if (result.error) {
    return {
      generated_sql: sql,
      error: `SQL execution error: ${result.error}`,
      sql_result: null,
      warnings: sqlWarnings,
      budget_usage: addUsage(budget_usage, response),
    };
  }

  return {
    generated_sql: sql,
    sql_result: maskResultRows(result.rows, hasGeoRawAccess(user_role)),
    error: null,
    warnings: sqlWarnings,
    ...(resetConfidence ? { confidence: resetConfidence } : {}),
    budget_usage: addUsage(budget_usage, response),
  };
}

const SYSTEM_PROMPT = `你是一个专业的 SQL 生成专家，负责根据用户查询和提供的表结构信息生成 PostgreSQL SQL。

${POSTGRES_DIALECT_RULES}

## SQL 生成规则
1. 只生成 SELECT 语句
2. 必须包含日期/分区过滤条件
3. 必须包含 LIMIT 子句
4. 字段名必须来自提供的表结构，不得编造
5. 聚合查询必须有 GROUP BY
6. 使用 ROUND() 处理百分比和小数
7. JOIN 查询使用短别名（e → event, v → vehicle, d → daily）
8. 百分比计算使用 NULLIF(分母, 0) 防止除零错误

## 输出格式
在 \`\`\`sql 代码块中输出 SQL，代码块外简要说明口径。`;

function buildUserPrompt(state: AgentState): string {
  const parts: string[] = [];

  parts.push(`## 用户查询\n${state.rewritten_query}`);

  if (state.schema_context.length > 0) {
    parts.push('## 可用表结构');
    for (const card of state.schema_context) {
      parts.push(formatSchemaCard(card));
    }
  }

  if (state.business_rules.length > 0) {
    parts.push('## 业务指标定义（必须严格遵守）');
    for (const r of state.business_rules) {
      parts.push(`- ${r.metricName}: ${r.formula} (${r.unit})\n  注意: ${r.note}`);
    }
  }

  if (state.experience_hits.length > 0) {
    parts.push('## 历史参考（仅供参考，不要照抄）');
    for (const h of state.experience_hits) {
      parts.push(`Q: ${h.entry.query}\nSQL: ${h.entry.sql}`);
    }
  }

  if (state.fewshot_hits.length > 0) {
    parts.push('## SQL 风格示范');
    for (const f of state.fewshot_hits) {
      parts.push(`Q: ${f.prompt}\nSQL: ${f.sql}\n注: ${f.note}`);
    }
  }

  if (state.domain_rules_content) {
    parts.push(`## 域级口径规则\n${state.domain_rules_content}`);
  }

  if (state.feedback_history.length > 0) {
    const last = state.feedback_history[state.feedback_history.length - 1];
    parts.push(`## 上轮反馈（请针对性修改）\n错误类型: ${last.error_type}\n缺失: ${last.missing_evidence.join(', ')}\n建议: ${last.suggested_fix}`);
  }

  return parts.join('\n\n');
}

function formatSchemaCard(card: SchemaCard): string {
  const lines: string[] = [
    `### ${card.fullName} (${card.layer})`,
    `粒度: ${card.granularity}`,
    `分区: ${card.partitionFields.join(', ')}`,
  ];

  if (card.suitableScenarios.length > 0) lines.push(`适用: ${card.suitableScenarios.join('; ')}`);
  if (card.unsuitableScenarios.length > 0) lines.push(`⚠ 不适用: ${card.unsuitableScenarios.join('; ')}`);

  if (card.fields.length > 0) {
    lines.push('字段:');
    for (const f of card.fields) lines.push(`  [${f.category}] ${f.name} (${f.type}) — ${f.description}`);
  }
  if (card.metricDefinitions.length > 0) {
    lines.push('指标口径:');
    for (const m of card.metricDefinitions) lines.push(`  ${m.name} = ${m.formula} — ${m.description}`);
  }
  if (card.sqlTemplates.length > 0) {
    lines.push('SQL 参考模板:');
    for (const t of card.sqlTemplates) lines.push(`  场景: ${t.scenario}\n  ${t.sql}`);
  }
  if (card.joinHints.length > 0) {
    lines.push('关联提示:');
    for (const j of card.joinHints) lines.push(`  JOIN ${j.targetTable} ON ${j.joinKey} (${j.relationship})`);
  }

  return lines.join('\n');
}

function extractSql(text: string): string | null {
  const codeBlockMatch = text.match(/```(?:sql)?\s*\n([\s\S]*?)```/);
  if (codeBlockMatch) return codeBlockMatch[1].trim();

  const selectMatch = text.match(/(SELECT[\s\S]*?)(?:;|\n\n|$)/i);
  if (selectMatch) return selectMatch[1].trim();

  return null;
}

function validateFieldReferences(sql: string, schemaCards: SchemaCard[]): string[] {
  if (schemaCards.length === 0) return [];

  const knownFields = new Set<string>();
  for (const card of schemaCards) {
    for (const f of card.fields) knownFields.add(f.name.toLowerCase());
  }

  // Extract column references via AST
  const columns = extractColumnsFromAst(sql);
  const warnings: string[] = [];

  for (const col of columns) {
    if (knownFields.size > 0 && !knownFields.has(col.toLowerCase())) {
      warnings.push(`Field '${col}' not found in loaded schema cards`);
    }
  }

  return warnings;
}

function extractColumnsFromAst(sql: string): string[] {
  let ast;
  try {
    ast = sqlParser.astify(sql, { database: 'PostgresQL' });
  } catch {
    try {
      ast = sqlParser.astify(sql, { database: 'MySQL' });
    } catch {
      return [];
    }
  }

  const columns = new Set<string>();
  const stmts = Array.isArray(ast) ? ast : [ast];

  for (const stmt of stmts) {
    walkAstColumns(stmt, columns);
  }

  return [...columns];
}

function walkAstColumns(node: any, columns: Set<string>): void {
  if (!node || typeof node !== 'object') return;

  if (node.type === 'column_ref') {
    const col = node.column;
    if (typeof col === 'string') columns.add(col);
    else if (col?.expr?.value && typeof col.expr.value === 'string') columns.add(col.expr.value);
    return;
  }

  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walkAstColumns(item, columns);
    } else if (typeof value === 'object' && value !== null) {
      walkAstColumns(value, columns);
    }
  }
}

function checkPartitionFilters(sql: string, schemaCards: SchemaCard[]): string[] {
  const warnings: string[] = [];
  const sqlLower = sql.toLowerCase();

  for (const card of schemaCards) {
    if (card.partitionFields.length === 0) continue;
    const tableInSql = sqlLower.includes(card.tableName.toLowerCase()) || sqlLower.includes(card.fullName.toLowerCase());
    if (!tableInSql) continue;

    for (const partField of card.partitionFields) {
      const p = partField.toLowerCase();
      const hasFilter = sqlLower.includes(p) &&
        (sqlLower.includes(`${p} >=`) || sqlLower.includes(`${p} >`) ||
         sqlLower.includes(`${p} =`) || sqlLower.includes(`${p} between`) ||
         sqlLower.includes(`${p} in`));

      if (!hasFilter) {
        warnings.push(`Table ${card.tableName}: partition field '${partField}' has no filter — may cause full table scan`);
      }
    }
  }

  return warnings;
}
