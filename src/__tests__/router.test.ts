import { describe, it, expect } from 'vitest';
import { routerNode, upgradeMode, shouldUpgrade } from '../serving/nodes/router.js';
import type { AgentState } from '../types/state.js';

function makeState(overrides: Partial<AgentState> = {}): AgentState {
  return {
    raw_query: '',
    rewritten_query: '',
    mode: 'simple',
    features: {
      needs_aggregation: false,
      needs_comparison: false,
      needs_attribution: false,
      needs_multi_table: false,
      needs_cross_domain: false,
    },
    schema_context: [],
    experience_hits: [],
    fewshot_hits: [],
    business_rules: [],
    generated_sql: '',
    sql_result: null,
    analysis: '',
    confidence: 'unknown',
    budget_usage: { tokens_used: 0, cost_usd: 0, llm_calls: 0 },
    iteration_count: 0,
    feedback_history: [],
    error: null,
    session_id: '',
    user_role: 'default',
    pass: true,
    clarification: '',
    matched_domains: [],
    domain_rules_content: '',
    warnings: [],
    ...overrides,
  };
}

describe('routerNode', () => {
  it('should route to simple when no complex features', () => {
    const result = routerNode(makeState());
    expect(result.mode).toBe('simple');
  });

  it('should route to medium when needs_aggregation', () => {
    const result = routerNode(makeState({
      features: { needs_aggregation: true, needs_comparison: false, needs_attribution: false, needs_multi_table: false, needs_cross_domain: false },
    }));
    expect(result.mode).toBe('medium');
  });

  it('should route to medium when needs_comparison', () => {
    const result = routerNode(makeState({
      features: { needs_aggregation: false, needs_comparison: true, needs_attribution: false, needs_multi_table: false, needs_cross_domain: false },
    }));
    expect(result.mode).toBe('medium');
  });

  it('should route to expert when needs_attribution', () => {
    const result = routerNode(makeState({
      features: { needs_aggregation: true, needs_comparison: true, needs_attribution: true, needs_multi_table: false, needs_cross_domain: false },
    }));
    expect(result.mode).toBe('expert');
  });

  it('should route to expert when needs_cross_domain', () => {
    const result = routerNode(makeState({
      features: { needs_aggregation: false, needs_comparison: false, needs_attribution: false, needs_multi_table: false, needs_cross_domain: true },
    }));
    expect(result.mode).toBe('expert');
  });
});

describe('upgradeMode', () => {
  it('should upgrade simple to medium', () => {
    expect(upgradeMode(makeState({ mode: 'simple' })).mode).toBe('medium');
  });

  it('should upgrade medium to expert', () => {
    expect(upgradeMode(makeState({ mode: 'medium' })).mode).toBe('expert');
  });

  it('should not upgrade expert', () => {
    expect(upgradeMode(makeState({ mode: 'expert' })).mode).toBeUndefined();
  });
});

describe('shouldUpgrade', () => {
  it('should return analysis when expert mode', () => {
    expect(shouldUpgrade(makeState({ mode: 'expert' }))).toBe('analysis');
  });

  it('should return upgrade on SQL error', () => {
    expect(shouldUpgrade(makeState({ mode: 'simple', error: 'some error' }))).toBe('upgrade');
  });

  it('should return upgrade on empty result', () => {
    expect(shouldUpgrade(makeState({ mode: 'medium', sql_result: [] }))).toBe('upgrade');
  });

  it('should return upgrade when no SQL generated', () => {
    expect(shouldUpgrade(makeState({ mode: 'simple', generated_sql: '' }))).toBe('upgrade');
  });

  it('should return analysis on success', () => {
    expect(shouldUpgrade(makeState({
      mode: 'simple',
      generated_sql: 'SELECT 1',
      sql_result: [{ count: 1 }],
      error: null,
    }))).toBe('analysis');
  });
});
