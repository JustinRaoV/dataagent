import { Annotation } from '@langchain/langgraph';
import type { ReflectFeedback } from './feedback.js';
import type { BusinessRule, SchemaCard, RetrievalResult, FewShotEntry } from './kb.js';

export type Mode = 'simple' | 'medium' | 'expert';
export type Confidence = 'high' | 'medium' | 'low' | 'very_low' | 'unknown';

export interface QueryFeatures {
  needs_aggregation: boolean;
  needs_comparison: boolean;
  needs_attribution: boolean;
  needs_multi_table: boolean;
  needs_cross_domain: boolean;
}

export interface BudgetUsage {
  tokens_used: number;
  cost_usd: number;
  llm_calls: number;
}

export const AgentStateAnnotation = Annotation.Root({
  raw_query: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  rewritten_query: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  mode: Annotation<Mode>({
    reducer: (_prev, next) => next,
    default: () => 'simple' as Mode,
  }),
  features: Annotation<QueryFeatures>({
    reducer: (_prev, next) => next,
    default: () => ({
      needs_aggregation: false,
      needs_comparison: false,
      needs_attribution: false,
      needs_multi_table: false,
      needs_cross_domain: false,
    }),
  }),
  schema_context: Annotation<SchemaCard[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  experience_hits: Annotation<RetrievalResult[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  fewshot_hits: Annotation<FewShotEntry[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  business_rules: Annotation<BusinessRule[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  generated_sql: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  sql_result: Annotation<Record<string, unknown>[] | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  analysis: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  confidence: Annotation<Confidence>({
    reducer: (_prev, next) => next,
    default: () => 'unknown' as Confidence,
  }),
  budget_usage: Annotation<BudgetUsage>({
    reducer: (_prev, next) => next,
    default: () => ({ tokens_used: 0, cost_usd: 0, llm_calls: 0 }),
  }),
  iteration_count: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  feedback_history: Annotation<ReflectFeedback[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  error: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  session_id: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  user_role: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'default',
  }),
  pass: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => true,
  }),
  clarification: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  matched_domains: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  domain_rules_content: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  warnings: Annotation<string[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
});

export type AgentState = typeof AgentStateAnnotation.State;
