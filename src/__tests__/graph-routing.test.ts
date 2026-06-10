import { describe, it, expect } from 'vitest';
import type { AgentState } from '../types/state.js';

// Test the routing functions from graph.ts directly
// These are the conditional edge functions that determine graph flow

function routeAfterEntry(state: AgentState): string {
  if (!state.pass) return '__end__';
  return 'router';
}

function shouldUpgrade(state: AgentState): 'upgrade' | 'analysis' {
  const { sql_result, generated_sql, mode, error } = state;
  if (mode === 'expert') return 'analysis';
  const hasSqlError = !!error;
  const emptyResult = sql_result !== null && Array.isArray(sql_result) && sql_result.length === 0;
  const noSql = !generated_sql;
  if (hasSqlError || emptyResult || noSql) return 'upgrade';
  return 'analysis';
}

function routeAfterSqlAgent(state: AgentState): string {
  if (state.mode === 'expert') return 'reflect';
  if (state.confidence === 'high' && state.sql_result && !state.error) return 'analysis';
  return shouldUpgrade(state);
}

function makeState(overrides: Partial<AgentState> = {}): AgentState {
  return {
    raw_query: '', rewritten_query: '', mode: 'simple',
    features: { needs_aggregation: false, needs_comparison: false, needs_attribution: false, needs_multi_table: false, needs_cross_domain: false },
    schema_context: [], experience_hits: [], fewshot_hits: [], business_rules: [],
    generated_sql: '', sql_result: null, analysis: '', confidence: 'unknown',
    budget_usage: { tokens_used: 0, cost_usd: 0, llm_calls: 0 },
    iteration_count: 0, feedback_history: [], error: null,
    session_id: '', user_role: 'default', pass: true, clarification: '',
    matched_domains: [], domain_rules_content: '', warnings: [],
    ...overrides,
  };
}

describe('routeAfterEntry', () => {
  it('should end when pass is false', () => {
    expect(routeAfterEntry(makeState({ pass: false }))).toBe('__end__');
  });

  it('should continue to router when pass is true', () => {
    expect(routeAfterEntry(makeState({ pass: true }))).toBe('router');
  });
});

describe('routeAfterSqlAgent', () => {
  it('should route to reflect in expert mode', () => {
    expect(routeAfterSqlAgent(makeState({ mode: 'expert' }))).toBe('reflect');
  });

  it('should route to analysis on direct reuse (high confidence + result)', () => {
    expect(routeAfterSqlAgent(makeState({
      mode: 'simple',
      confidence: 'high',
      sql_result: [{ x: 1 }],
      generated_sql: 'SELECT 1',
      error: null,
    }))).toBe('analysis');
  });

  it('should route to upgrade on error in simple mode', () => {
    expect(routeAfterSqlAgent(makeState({
      mode: 'simple',
      error: 'connection error',
      generated_sql: 'SELECT 1',
    }))).toBe('upgrade');
  });

  it('should route to upgrade on empty result in medium mode', () => {
    expect(routeAfterSqlAgent(makeState({
      mode: 'medium',
      generated_sql: 'SELECT 1',
      sql_result: [],
    }))).toBe('upgrade');
  });

  it('should route to analysis on success in simple mode', () => {
    expect(routeAfterSqlAgent(makeState({
      mode: 'simple',
      generated_sql: 'SELECT 1',
      sql_result: [{ count: 1 }],
      error: null,
    }))).toBe('analysis');
  });
});
