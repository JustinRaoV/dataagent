import type { AgentState, Mode } from '../../types/state.js';

export function routerNode(state: AgentState): Partial<AgentState> {
  const { features } = state;

  let mode: Mode;

  if (features.needs_attribution || features.needs_cross_domain) {
    mode = 'expert';
  } else if (
    features.needs_aggregation ||
    features.needs_comparison ||
    features.needs_multi_table
  ) {
    mode = 'medium';
  } else {
    mode = 'simple';
  }

  return { mode };
}

export function upgradeMode(state: AgentState): Partial<AgentState> {
  const { mode } = state;

  if (mode === 'simple') return { mode: 'medium' };
  if (mode === 'medium') return { mode: 'expert' };
  return {};
}

export function shouldUpgrade(state: AgentState): 'upgrade' | 'analysis' {
  const { sql_result, generated_sql, mode, error } = state;

  if (mode === 'expert') return 'analysis';

  const hasSqlError = !!error;
  const emptyResult = sql_result !== null && Array.isArray(sql_result) && sql_result.length === 0;
  const noSql = !generated_sql;

  if (hasSqlError || emptyResult || noSql) {
    return 'upgrade';
  }

  return 'analysis';
}
