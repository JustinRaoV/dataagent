import { config } from '../config.js';
import type { AgentState } from '../types/state.js';

export interface BudgetCheckResult {
  exceeded: boolean;
  reason: string;
}

export function checkBudget(state: AgentState): BudgetCheckResult {
  const { budget_usage } = state;

  if (budget_usage.tokens_used >= config.limits.maxTokenBudget) {
    return {
      exceeded: true,
      reason: `Token budget exceeded: ${budget_usage.tokens_used}/${config.limits.maxTokenBudget}`,
    };
  }

  if (budget_usage.llm_calls >= config.limits.maxLlmCalls) {
    return {
      exceeded: true,
      reason: `LLM call limit exceeded: ${budget_usage.llm_calls}/${config.limits.maxLlmCalls}`,
    };
  }

  return { exceeded: false, reason: '' };
}
