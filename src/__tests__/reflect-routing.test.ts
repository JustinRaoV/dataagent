import { describe, it, expect } from 'vitest';
import { routeAfterReflect } from '../serving/nodes/reflect.js';
import type { AgentState } from '../types/state.js';

function makeState(overrides: Partial<AgentState> = {}): AgentState {
  return {
    raw_query: '',
    rewritten_query: '',
    mode: 'expert',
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
    generated_sql: 'SELECT 1',
    sql_result: [{ count: 1 }],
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

describe('routeAfterReflect', () => {
  it('should route to analysis when verdict is pass', () => {
    const state = makeState({
      feedback_history: [{
        verdict: 'pass',
        error_type: null,
        missing_evidence: [],
        suggested_fix: '',
        retry_targets: [],
      }],
    });
    expect(routeAfterReflect(state)).toBe('analysis');
  });

  it('should route to analysis when verdict is abort', () => {
    const state = makeState({
      feedback_history: [{
        verdict: 'abort',
        error_type: 'wrong_granularity',
        missing_evidence: ['Cannot determine correct table'],
        suggested_fix: '',
        retry_targets: [],
      }],
    });
    expect(routeAfterReflect(state)).toBe('analysis');
  });

  it('should route to analysis when iteration count >= 3', () => {
    const state = makeState({
      iteration_count: 3,
      feedback_history: [{
        verdict: 'retry',
        error_type: 'missing_dimension',
        missing_evidence: ['Missing GROUP BY'],
        suggested_fix: 'Add GROUP BY vehicle_model',
        retry_targets: ['retry_sql_only'],
      }],
    });
    expect(routeAfterReflect(state)).toBe('analysis');
  });

  it('should route to sql_agent for retry_sql_only', () => {
    const state = makeState({
      iteration_count: 1,
      feedback_history: [{
        verdict: 'retry',
        error_type: 'missing_dimension',
        missing_evidence: ['Missing GROUP BY'],
        suggested_fix: 'Add GROUP BY vehicle_model',
        retry_targets: ['retry_sql_only'],
      }],
    });
    expect(routeAfterReflect(state)).toBe('sql_agent');
  });

  it('should route to retrieval for retry_with_more_tables', () => {
    const state = makeState({
      iteration_count: 1,
      feedback_history: [{
        verdict: 'retry',
        error_type: 'wrong_granularity',
        missing_evidence: ['Need event summary table'],
        suggested_fix: 'Use drive_event_summary instead',
        retry_targets: ['retry_with_more_tables'],
      }],
    });
    expect(routeAfterReflect(state)).toBe('retrieval');
  });

  it('should route to analysis when no feedback history', () => {
    const state = makeState({ feedback_history: [] });
    expect(routeAfterReflect(state)).toBe('analysis');
  });
});
