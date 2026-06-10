import { StateGraph, Annotation } from '@langchain/langgraph';
import { routeToDomains } from '../../kb/schema/domain-registry.js';
import { loadDomainDoc, loadTableCard, loadDimCard, loadDomainRules } from '../../kb/schema/loader.js';
import { tierChat } from '../../llm/tiers.js';
import { filterDomains, filterTables } from '../../security/rbac.js';
import { config } from '../../config.js';
import { createLogger } from '../../logger.js';
import type { SchemaCard, BusinessRule, DomainDoc } from '../../types/kb.js';
import type { QueryFeatures } from '../../types/state.js';

const log = createLogger('schema-subgraph');

const SchemaSubgraphState = Annotation.Root({
  rewritten_query: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => '',
  }),
  business_rules_context: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => '',
  }),
  features: Annotation<QueryFeatures>({
    reducer: (_p, n) => n,
    default: () => ({
      needs_aggregation: false,
      needs_comparison: false,
      needs_attribution: false,
      needs_multi_table: false,
      needs_cross_domain: false,
    }),
  }),
  user_role: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => 'default',
  }),
  matched_domains: Annotation<string[]>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  schema_context: Annotation<SchemaCard[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  domain_doc: Annotation<DomainDoc | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  candidate_tables: Annotation<string[]>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  current_domain: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => '',
  }),
  domain_queue: Annotation<string[]>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  hop_count: Annotation<number>({
    reducer: (_p, n) => n,
    default: () => 0,
  }),
  doc_count: Annotation<number>({
    reducer: (_p, n) => n,
    default: () => 0,
  }),
  needs_extra: Annotation<boolean>({
    reducer: (_p, n) => n,
    default: () => false,
  }),
  extra_targets: Annotation<string[]>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  domain_rules_content: Annotation<string>({
    reducer: (_p, n) => n,
    default: () => '',
  }),
  done: Annotation<boolean>({
    reducer: (_p, n) => n,
    default: () => false,
  }),
  needs_clarification: Annotation<boolean>({
    reducer: (_p, n) => n,
    default: () => false,
  }),
  clarification_options: Annotation<string[]>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  subgraph_tokens: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  subgraph_cost: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  subgraph_llm_calls: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
});

type SubState = typeof SchemaSubgraphState.State;

async function domainRouting(state: SubState): Promise<Partial<SubState>> {
  const matches = routeToDomains(state.rewritten_query, state.features);
  let allowed = filterDomains(state.user_role, matches.map((m) => m.domain));

  // Fallback: if no keywords matched, use LLM to pick from available domains
  if (allowed.length === 0) {
    const allDomains = filterDomains(state.user_role, ['driving', 'parking', 'obstacle', 'derived']);
    const response = await tierChat('tier3', [
      {
        role: 'system',
        content: '你是域路由专家。根据用户查询选择最相关的业务域。只返回域名，每行一个。可选域：' + allDomains.join(', '),
      },
      { role: 'user', content: state.rewritten_query },
    ]);

    const inferred = response.content
      .split('\n')
      .map((l) => l.trim().toLowerCase())
      .filter((l) => allDomains.includes(l));

    allowed = inferred.length > 0 ? inferred.slice(0, 2) : [allDomains[0]];

    return {
      matched_domains: allowed.length >= 4 ? allowed : allowed.slice(0, 3),
      ...(allowed.length >= 4 ? { needs_clarification: true, clarification_options: allowed, done: true } : {
        current_domain: allowed.slice(0, 3)[0],
        domain_queue: allowed.slice(0, 3).slice(1),
      }),
      hop_count: state.hop_count + 1,
      subgraph_tokens: response.usage.promptTokens + response.usage.completionTokens,
      subgraph_cost: response.costUsd ?? 0,
      subgraph_llm_calls: 1,
    };
  }

  // Cross-domain ≥4: degrade to clarification instead of proceeding
  if (allowed.length >= 4) {
    return {
      matched_domains: allowed,
      needs_clarification: true,
      clarification_options: allowed,
      done: true,
      hop_count: state.hop_count + 1,
    };
  }

  // Cap at 3 domains
  const capped = allowed.slice(0, 3);

  return {
    matched_domains: capped,
    current_domain: capped[0],
    domain_queue: capped.slice(1),
    hop_count: state.hop_count + 1,
  };
}

function matchTablesByRules(
  query: string,
  domainDoc: DomainDoc,
  businessRulesContext: string,
): string[] {
  const tables = new Set<string>();
  const queryLower = query.toLowerCase();

  // 1. BusinessRule relatedTables — highest priority
  if (businessRulesContext) {
    const tableMatches = businessRulesContext.matchAll(/关联表:\s*([^\n)]+)/g);
    for (const m of tableMatches) {
      for (const t of m[1].split(',').map((s) => s.trim())) {
        if (t) tables.add(t);
      }
    }
  }

  // 2. DOMAIN.md questionRouting
  for (const route of domainDoc.questionRouting) {
    const keywords = route.questionType.toLowerCase().split(/[，,、/\s]+/);
    if (keywords.some((kw) => kw.length >= 2 && queryLower.includes(kw))) {
      tables.add(route.recommendedTable);
    }
  }

  return [...tables].slice(0, 2);
}

async function readDomain(state: SubState): Promise<Partial<SubState>> {
  if (state.hop_count > config.limits.schemaMaxHops || state.doc_count >= config.limits.schemaMaxDocs) {
    return { done: true };
  }

  const domainDoc = await loadDomainDoc(state.current_domain);

  // Deterministic match first: BusinessRule.relatedTables + questionRouting
  const ruleMatched = matchTablesByRules(
    state.rewritten_query,
    domainDoc,
    state.business_rules_context,
  );

  if (ruleMatched.length > 0) {
    const allowedTables = filterTables(state.user_role, ruleMatched);
    log.info('Deterministic table match', { domain: state.current_domain, tables: allowedTables });
    return {
      domain_doc: domainDoc,
      candidate_tables: allowedTables.slice(0, 2),
      doc_count: state.doc_count + 1,
      hop_count: state.hop_count + 1,
    };
  }

  // LLM fallback when no rules matched
  const rulesHint = state.business_rules_context
    ? `\n\n## 已命中的业务指标定义\n${state.business_rules_context}\n（选表时优先参考指标定义中的 relatedTables 字段）`
    : '';

  const response = await tierChat('tier3', [
    { role: 'system', content: '你是表选择专家。根据域文档中的选表路由规则，为用户查询推荐最合适的表。只返回表名，每行一个。' },
    { role: 'user', content: `根据以下域文档内容和用户查询，选择最合适的 1-2 张表。\n只返回表名列表，每行一个表名，不要其他内容。\n\n## 用户查询\n${state.rewritten_query}${rulesHint}\n\n## 域文档\n${domainDoc.rawMarkdown}` },
  ]);

  const tables = response.content
    .split('\n')
    .map((l) => l.trim().replace(/^[-*•`]\s*/, '').replace(/`$/g, ''))
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const allowedTables = filterTables(state.user_role, tables);

  if (allowedTables.length > 3) {
    return {
      candidate_tables: [],
      needs_clarification: true,
      clarification_options: allowedTables.slice(0, 5),
      doc_count: state.doc_count + 1,
      hop_count: state.hop_count + 1,
      done: true,
    };
  }

  return {
    domain_doc: domainDoc,
    candidate_tables: allowedTables.slice(0, 2),
    doc_count: state.doc_count + 1,
    hop_count: state.hop_count + 1,
    subgraph_tokens: response.usage.promptTokens + response.usage.completionTokens,
    subgraph_cost: response.costUsd ?? 0,
    subgraph_llm_calls: 1,
  };
}

async function readTable(state: SubState): Promise<Partial<SubState>> {
  if (state.candidate_tables.length === 0 || state.doc_count >= config.limits.schemaMaxDocs) {
    return { done: true };
  }

  const cards: SchemaCard[] = [];
  const extraTargets: string[] = [];
  const redirectCandidates: string[] = [];

  for (const tableName of state.candidate_tables.slice(0, 2)) {
    try {
      const card = await loadTableCard(state.current_domain, tableName);

      // S4 suitability check: if this table is explicitly unsuitable for the query, try sibling redirect
      if (card.unsuitableScenarios.length > 0) {
        const queryLower = state.rewritten_query.toLowerCase();
        const isUnsuitable = card.unsuitableScenarios.some(
          (s) => queryLower.includes(s.toLowerCase()),
        );

        if (isUnsuitable) {
          // Find sibling table from DOMAIN.md question routing
          if (state.domain_doc?.questionRouting) {
            for (const route of state.domain_doc.questionRouting) {
              if (route.recommendedTable !== tableName) {
                redirectCandidates.push(route.recommendedTable);
                break;
              }
            }
          }
          continue;
        }
      }

      cards.push(card);

      for (const hint of card.joinHints) {
        extraTargets.push(hint.targetTable);
      }
    } catch {
      log.warn('Table card not found, skipping', { domain: state.current_domain, table: tableName });
    }
  }

  // If all candidates were rejected by S4, redirect to siblings
  if (cards.length === 0 && redirectCandidates.length > 0 && state.hop_count < config.limits.schemaMaxHops) {
    return {
      candidate_tables: redirectCandidates.slice(0, 2),
      hop_count: state.hop_count + 1,
    };
  }

  const needsExtra = extraTargets.length > 0 && state.doc_count + cards.length < config.limits.schemaMaxDocs;

  return {
    schema_context: cards,
    doc_count: state.doc_count + cards.length,
    hop_count: state.hop_count + 1,
    needs_extra: needsExtra,
    extra_targets: extraTargets,
  };
}

async function readExtra(state: SubState): Promise<Partial<SubState>> {
  if (state.extra_targets.length === 0 || state.doc_count >= config.limits.schemaMaxDocs) {
    return { needs_extra: false };
  }

  const cards: SchemaCard[] = [];

  for (const target of state.extra_targets.slice(0, 2)) {
    try {
      const card = await loadDimCard(target);
      cards.push(card);
    } catch {
      try {
        const card = await loadTableCard(state.current_domain, target);
        cards.push(card);
      } catch {
        // skip
      }
    }
  }

  // Load domain RULES.md when business rules are matched
  let domainRules = '';
  if (state.business_rules_context && state.doc_count + cards.length < config.limits.schemaMaxDocs) {
    domainRules = await loadDomainRules(state.current_domain);
  }

  return {
    schema_context: cards,
    domain_rules_content: domainRules,
    doc_count: state.doc_count + cards.length + (domainRules ? 1 : 0),
    hop_count: state.hop_count + 1,
    needs_extra: false,
    extra_targets: [],
  };
}

async function doneNode(state: SubState): Promise<Partial<SubState>> {
  if (state.domain_queue.length > 0) {
    return {
      current_domain: state.domain_queue[0],
      domain_queue: state.domain_queue.slice(1),
      candidate_tables: [],
      done: false,
    };
  }
  return { done: true };
}

function routeAfterDomainRouting(state: SubState): string {
  if (state.done || state.matched_domains.length === 0) return 'done';
  return 'read_domain';
}

function routeAfterReadDomain(state: SubState): string {
  if (state.done) return 'done';
  if (state.candidate_tables.length === 0) return 'done';
  return 'read_table';
}

function routeAfterReadTable(state: SubState): string {
  // S4 redirect: candidate_tables updated but no schema_context added this hop
  if (state.candidate_tables.length > 0 && state.schema_context.length === 0 && state.hop_count < config.limits.schemaMaxHops) {
    return 'read_table';
  }
  if (state.needs_extra) return 'read_extra';
  return 'done';
}

function routeAfterDone(state: SubState): string {
  if (!state.done && state.current_domain) return 'read_domain';
  return '__end__';
}

export function buildSchemaSubgraph() {
  const graph = new StateGraph(SchemaSubgraphState)
    .addNode('domain_routing', domainRouting)
    .addNode('read_domain', readDomain)
    .addNode('read_table', readTable)
    .addNode('read_extra', readExtra)
    .addNode('done', doneNode)
    .addEdge('__start__', 'domain_routing')
    .addConditionalEdges('domain_routing', routeAfterDomainRouting, {
      read_domain: 'read_domain',
      done: 'done',
    })
    .addConditionalEdges('read_domain', routeAfterReadDomain, {
      read_table: 'read_table',
      done: 'done',
    })
    .addConditionalEdges('read_table', routeAfterReadTable, {
      read_table: 'read_table',
      read_extra: 'read_extra',
      done: 'done',
    })
    .addEdge('read_extra', 'done')
    .addConditionalEdges('done', routeAfterDone, {
      read_domain: 'read_domain',
      __end__: '__end__',
    });

  return graph.compile();
}
