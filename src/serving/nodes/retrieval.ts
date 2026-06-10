import { buildSchemaSubgraph } from '../schema-subgraph/graph.js';
import { searchExperience } from '../../kb/experience/retriever.js';
import { searchFewShot } from '../../kb/fewshot/retriever.js';
import { incrementHit } from '../../kb/experience/store.js';
import { config } from '../../config.js';
import type { AgentState, BudgetUsage } from '../../types/state.js';
import type { RetrievalResult, FewShotEntry, BusinessRule, SchemaCard } from '../../types/kb.js';

interface SubgraphOutput {
  schema_context?: SchemaCard[];
  matched_domains?: string[];
  domain_rules_content?: string;
  needs_clarification?: boolean;
  clarification_options?: string[];
  subgraph_tokens?: number;
  subgraph_cost?: number;
  subgraph_llm_calls?: number;
}

function mergeSubgraphBudget(base: BudgetUsage, subgraphResult: SubgraphOutput): BudgetUsage {
  const tokens = subgraphResult.subgraph_tokens ?? 0;
  const cost = subgraphResult.subgraph_cost ?? 0;
  const calls = subgraphResult.subgraph_llm_calls ?? 0;
  if (tokens === 0 && calls === 0) return base;
  return {
    tokens_used: base.tokens_used + tokens,
    cost_usd: base.cost_usd + cost,
    llm_calls: base.llm_calls + calls,
  };
}

function formatRulesForSubgraph(rules: BusinessRule[]): string {
  if (rules.length === 0) return '';
  return rules.map((r) =>
    `${r.metricName}: ${r.formula} (关联表: ${r.relatedTables.join(', ')})`
  ).join('\n');
}

const schemaSubgraph = buildSchemaSubgraph();

export async function retrievalNode(state: AgentState): Promise<Partial<AgentState>> {
  const { rewritten_query, features, user_role, mode, session_id } = state;

  if (mode === 'simple') {
    return simpleRetrieval(state);
  }

  return fullRetrieval(state);
}

/**
 * Simple mode: lightweight path
 * - Experience KB check first (direct reuse if ≥0.95 + verified)
 * - Schema subgraph (DOMAIN.md + 1 table card, no deep exploration)
 * - FewShot: top 3
 * - No Experience injection below 0.95 (avoid noise on simple queries)
 */
async function simpleRetrieval(state: AgentState): Promise<Partial<AgentState>> {
  const { rewritten_query, features, user_role, session_id } = state;

  // Quick Experience check for direct reuse
  const expResults = await searchExperience(rewritten_query, 3).catch((): RetrievalResult[] => []);
  const directReuse = expResults.find(
    (h) => h.score >= config.retrieval.experienceHighThreshold && h.entry.verified,
  );

  if (directReuse) {
    incrementHit(directReuse.entry.id, session_id);
    return {
      experience_hits: [directReuse],
      generated_sql: directReuse.entry.sql,
      confidence: 'high',
      matched_domains: [],
      schema_context: [],
    };
  }

  const experienceHits = expResults.filter((r) => r.score >= config.retrieval.experienceStrongThreshold);

  // Run schema subgraph and fewshot in parallel
  const [subgraphResult, fewshotHits] = await Promise.all([
    schemaSubgraph.invoke({
      rewritten_query,
      features,
      user_role,
      business_rules_context: formatRulesForSubgraph(state.business_rules),
    }),
    searchFewShot(rewritten_query).catch((): FewShotEntry[] => []),
  ]);

  const schemaContext = subgraphResult.schema_context ?? [];
  const matchedDomains = subgraphResult.matched_domains ?? [];

  if (subgraphResult.needs_clarification) {
    const options = (subgraphResult.clarification_options ?? []) as string[];
    return {
      schema_context: [],
      matched_domains: matchedDomains,
      experience_hits: experienceHits,
      pass: false,
      clarification: `查询涉及多张候选表，请指定您想查询的表：\n${options.map((t, i) => `${String.fromCharCode(65 + i)}. ${t}`).join('\n')}`,
    };
  }

  return {
    schema_context: schemaContext,
    matched_domains: matchedDomains,
    domain_rules_content: subgraphResult.domain_rules_content ?? '',
    experience_hits: experienceHits,
    fewshot_hits: fewshotHits,
    budget_usage: mergeSubgraphBudget(state.budget_usage, subgraphResult),
  };
}

/**
 * Medium/Expert mode: full retrieval path
 * - Schema subgraph (full depth)
 * - Experience KB with agent-driven injection policy
 * - FewShot: top 3
 * - Direct reuse check
 */
async function fullRetrieval(state: AgentState): Promise<Partial<AgentState>> {
  const { rewritten_query, features, user_role } = state;

  // Run schema, experience, and fewshot retrieval in parallel
  const [subgraphResult, experienceResults, fewshotHits] = await Promise.all([
    schemaSubgraph.invoke({
      rewritten_query,
      features,
      user_role,
      business_rules_context: formatRulesForSubgraph(state.business_rules),
    }),
    searchExperience(rewritten_query).catch((): RetrievalResult[] => []),
    searchFewShot(rewritten_query).catch((): FewShotEntry[] => []),
  ]);

  const schemaContext = subgraphResult.schema_context ?? [];
  const matchedDomains = subgraphResult.matched_domains ?? [];

  if (subgraphResult.needs_clarification) {
    const options = (subgraphResult.clarification_options ?? []) as string[];
    return {
      schema_context: [],
      matched_domains: matchedDomains,
      pass: false,
      clarification: `查询涉及多张候选表，请指定您想查询的表：\n${options.map((t, i) => `${String.fromCharCode(65 + i)}. ${t}`).join('\n')}`,
    };
  }

  const experienceHits = applyInjectionPolicy(experienceResults);
  const domainRules = subgraphResult.domain_rules_content ?? '';

  const directReuse = experienceHits.find(
    (h) => h.score >= config.retrieval.experienceHighThreshold && h.entry.verified,
  );

  const budgetUpdate = mergeSubgraphBudget(state.budget_usage, subgraphResult);

  if (directReuse) {
    incrementHit(directReuse.entry.id, state.session_id);
    return {
      schema_context: schemaContext,
      matched_domains: matchedDomains,
      domain_rules_content: domainRules,
      experience_hits: experienceHits,
      fewshot_hits: fewshotHits,
      generated_sql: directReuse.entry.sql,
      confidence: 'high',
      budget_usage: budgetUpdate,
    };
  }

  return {
    schema_context: schemaContext,
    matched_domains: matchedDomains,
    domain_rules_content: domainRules,
    experience_hits: experienceHits,
    fewshot_hits: fewshotHits,
    budget_usage: budgetUpdate,
  };
}

function applyInjectionPolicy(results: RetrievalResult[]): RetrievalResult[] {
  if (results.length === 0) return [];

  const thresholds = config.retrieval;
  const injected: RetrievalResult[] = [];

  // Score distribution analysis: inject contiguous high-score cluster,
  // drop when gap between consecutive scores > 0.15
  const GAP_THRESHOLD = 0.15;

  for (let i = 0; i < results.length; i++) {
    const r = results[i];

    if (r.score < thresholds.experienceWeakThreshold) break;

    if (r.score >= thresholds.experienceStrongThreshold) {
      // Check gap from previous injected score
      if (injected.length > 0) {
        const gap = injected[injected.length - 1].score - r.score;
        if (gap > GAP_THRESHOLD) break;
      }
      injected.push(r);
    } else if (r.score >= thresholds.experienceWeakThreshold) {
      // Weak zone: only inject first one, and only if no strong results or gap is small
      if (injected.length === 0) {
        injected.push(r);
      } else {
        const gap = injected[injected.length - 1].score - r.score;
        if (gap <= GAP_THRESHOLD) {
          injected.push(r);
        }
      }
      break;
    }
  }

  return injected;
}
