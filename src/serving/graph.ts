import { StateGraph } from '@langchain/langgraph';
import { AgentStateAnnotation, type AgentState } from '../types/state.js';
import { entryNode } from './nodes/entry.js';
import { routerNode, upgradeMode, shouldUpgrade } from './nodes/router.js';
import { retrievalNode } from './nodes/retrieval.js';
import { sqlAgentNode } from './nodes/sql-agent.js';
import { reflectNode, routeAfterReflect } from './nodes/reflect.js';
import { analysisNode } from './nodes/analysis.js';
import { startTrace, addTraceStep, finishTrace, type QueryTrace } from './trace.js';
import { startSpan } from './otel.js';

function wrapWithTrace(name: string, fn: (state: AgentState) => Promise<Partial<AgentState>>) {
  return async (state: AgentState): Promise<Partial<AgentState>> => {
    const span = startSpan(`data-agent.${name}`);
    const start = Date.now();
    try {
      const result = await fn(state);
      const durationMs = Date.now() - start;
      span.setAttribute('duration_ms', durationMs);
      span.setAttribute('mode', result.mode ?? state.mode);
      if (result.error) span.setAttribute('error', result.error);
      if (result.confidence) span.setAttribute('confidence', result.confidence);
      span.setStatus({ code: result.error ? 2 : 0 });

      addTraceStep(name, {
        durationMs,
        mode: result.mode ?? state.mode,
        domains: result.matched_domains,
        schemasLoaded: (result.schema_context as any)?.length,
        experienceHits: (result.experience_hits as any)?.length,
        sql: result.generated_sql ? `${result.generated_sql.slice(0, 80)}...` : undefined,
        error: result.error,
        confidence: result.confidence,
        verdict: (result.feedback_history as any)?.[0]?.verdict,
      });
      return result;
    } catch (err) {
      span.setStatus({ code: 2, message: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      span.end();
    }
  };
}

function routeAfterEntry(state: AgentState): string {
  if (!state.pass) return '__end__';
  return 'router';
}

function routeAfterRetrieval(state: AgentState): string {
  if (!state.pass) return '__end__';

  // Clarification waterfall: if multiple schema cards cover the same metric
  // names with different formulas, we need user disambiguation before SQL gen
  if (state.schema_context.length > 1 && state.business_rules.length === 0) {
    const metricNames = new Map<string, string[]>();
    for (const card of state.schema_context) {
      for (const m of card.metricDefinitions) {
        const existing = metricNames.get(m.name) ?? [];
        existing.push(`${card.tableName}: ${m.formula}`);
        metricNames.set(m.name, existing);
      }
    }
    const conflicts = [...metricNames.entries()].filter(([, sources]) => sources.length > 1);
    if (conflicts.length > 0) {
      const [name, sources] = conflicts[0];
      state.pass = false;
      state.clarification = `指标「${name}」在多张表中有不同口径定义，请选择：\n${sources.map((s, i) => `${String.fromCharCode(65 + i)}. ${s}`).join('\n')}`;
      return '__end__';
    }
  }

  return 'sql_agent';
}

function routeAfterSqlAgent(state: AgentState): string {
  if (state.mode === 'expert') return 'reflect';

  // Direct reuse from Experience KB — skip upgrade check
  if (state.confidence === 'high' && state.sql_result && !state.error) {
    return 'analysis';
  }

  return shouldUpgrade(state);
}


function buildServingGraph() {
  const graph = new StateGraph(AgentStateAnnotation)
    // Nodes (wrapped with trace instrumentation)
    .addNode('entry', wrapWithTrace('entry', entryNode))
    .addNode('router', routerNode)
    .addNode('retrieval', wrapWithTrace('retrieval', retrievalNode))
    .addNode('sql_agent', wrapWithTrace('sql_agent', sqlAgentNode))
    .addNode('reflect', wrapWithTrace('reflect', reflectNode))
    .addNode('analysis', wrapWithTrace('analysis', analysisNode))
    .addNode('upgrade', upgradeMode)

    // Entry flow
    .addEdge('__start__', 'entry')
    .addConditionalEdges('entry', routeAfterEntry, {
      router: 'router',
      __end__: '__end__',
    })

    // Router → Retrieval
    .addEdge('router', 'retrieval')

    // Retrieval → SQL Agent (or end if clarification needed)
    .addConditionalEdges('retrieval', routeAfterRetrieval, {
      sql_agent: 'sql_agent',
      __end__: '__end__',
    })

    // SQL Agent → branch by mode
    .addConditionalEdges('sql_agent', routeAfterSqlAgent, {
      reflect: 'reflect',
      upgrade: 'upgrade',
      analysis: 'analysis',
    })

    // Reflect → branch by verdict
    .addConditionalEdges('reflect', routeAfterReflect, {
      sql_agent: 'sql_agent',
      retrieval: 'retrieval',
      analysis: 'analysis',
    })

    // Upgrade → back to router
    .addEdge('upgrade', 'router')

    // Analysis → end
    .addEdge('analysis', '__end__');

  return graph.compile();
}

let compiledGraph: ReturnType<typeof buildServingGraph> | null = null;

export function getServingGraph() {
  if (!compiledGraph) {
    compiledGraph = buildServingGraph();
  }
  return compiledGraph;
}

export interface QueryInput {
  query: string;
  sessionId?: string;
  userRole?: string;
}

export interface QueryOutput {
  sql: string;
  result: Record<string, unknown>[] | null;
  totalRows: number;
  analysis: string;
  confidence: string;
  mode: string;
  matchedDomains: string[];
  usedTables: string[];
  businessRules: string[];
  warnings: string[];
  error: string | null;
  clarification: string;
  budgetUsage: { tokensUsed: number; llmCalls: number; costUsd: number };
  trace: QueryTrace | null;
}

export async function executeQuery(input: QueryInput): Promise<QueryOutput> {
  const graph = getServingGraph();
  const queryId = `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  startTrace(queryId);

  let result;
  try {
    result = await graph.invoke({
      raw_query: input.query,
      session_id: input.sessionId ?? `session_${Date.now()}`,
      user_role: input.userRole ?? 'default',
    });
  } catch (err) {
    const trace = finishTrace();
    return {
      sql: '',
      result: null,
      totalRows: 0,
      analysis: '',
      confidence: 'very_low',
      mode: 'simple',
      matchedDomains: [],
      usedTables: [],
      businessRules: [],
      warnings: [],
      error: `Pipeline error: ${err instanceof Error ? err.message : String(err)}`,
      clarification: '',
      budgetUsage: { tokensUsed: 0, llmCalls: 0, costUsd: 0 },
      trace,
    };
  }

  const trace = finishTrace();

  // Handle clarification case (pass=false)
  if (!result.pass) {
    return {
      sql: '',
      result: null,
      totalRows: 0,
      analysis: '',
      confidence: 'unknown',
      mode: result.mode,
      matchedDomains: [],
      usedTables: [],
      businessRules: result.business_rules?.map((r: any) => r.metricName) ?? [],
      warnings: result.warnings ?? [],
      error: result.error,
      clarification: result.clarification || '请重新描述您的查询需求。',
      budgetUsage: {
        tokensUsed: result.budget_usage.tokens_used,
        llmCalls: result.budget_usage.llm_calls,
        costUsd: result.budget_usage.cost_usd,
      },
      trace,
    };
  }

  return {
    sql: result.generated_sql,
    result: result.sql_result?.slice(0, 100) ?? null,
    totalRows: result.sql_result?.length ?? 0,
    analysis: result.analysis,
    confidence: result.confidence,
    mode: result.mode,
    matchedDomains: result.matched_domains,
    usedTables: result.schema_context?.map((c: any) => c.tableName) ?? [],
    businessRules: result.business_rules.map((r: any) => r.metricName),
    warnings: result.warnings ?? [],
    error: result.error,
    clarification: result.clarification,
    budgetUsage: {
      tokensUsed: result.budget_usage.tokens_used,
      llmCalls: result.budget_usage.llm_calls,
      costUsd: result.budget_usage.cost_usd,
    },
    trace,
  };
}
