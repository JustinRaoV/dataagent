import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { listDomains, listDomainTables, loadTableCard, listDimTables, loadDimCard } from './loader.js';
import { createLogger } from '../../logger.js';
import type { SchemaCard } from '../../types/kb.js';

const log = createLogger('knowledge-graph');

interface TableNode {
  name: string;
  domain: string;
  layer: string;
  fields: string[];
  metrics: string[];
  updatedAt: string;
}

interface Edge {
  from: string;
  to: string;
  relation: 'joins' | 'references_metric' | 'synonym' | 'supersedes';
  key?: string;
}

interface TermEntry {
  term: string;
  synonyms: string[];
  canonicalTable: string;
}

export interface KnowledgeGraphIndex {
  tables: Record<string, TableNode>;
  edges: Edge[];
  terms: TermEntry[];
  builtAt: string;
}

interface StalenessIssue {
  type: 'missing_field' | 'orphan_join' | 'metric_conflict';
  table: string;
  detail: string;
}

const INDEX_PATH = 'data/kb_graph_index.json';

let cached: KnowledgeGraphIndex | null = null;

export async function buildKnowledgeGraph(): Promise<KnowledgeGraphIndex> {
  const tables: Record<string, TableNode> = {};
  const edges: Edge[] = [];
  const termMap = new Map<string, { synonyms: Set<string>; table: string }>();

  const domains = await listDomains();

  for (const domain of domains) {
    const tableNames = await listDomainTables(domain);
    for (const tableName of tableNames) {
      try {
        const card = await loadTableCard(domain, tableName);
        addTableNode(tables, card);
        addEdgesFromCard(edges, card);
        addTermsFromCard(termMap, card);
      } catch {
        log.warn('Failed to load table card for KG', { domain, table: tableName });
      }
    }
  }

  const dimTables = await listDimTables();
  for (const dimName of dimTables) {
    try {
      const card = await loadDimCard(dimName);
      addTableNode(tables, card);
      addEdgesFromCard(edges, card);
    } catch {
      // skip
    }
  }

  const terms: TermEntry[] = [];
  for (const [term, data] of termMap) {
    terms.push({ term, synonyms: [...data.synonyms], canonicalTable: data.table });
  }

  const index: KnowledgeGraphIndex = { tables, edges, terms, builtAt: new Date().toISOString() };
  cached = index;

  await writeFile(INDEX_PATH, JSON.stringify(index, null, 2), 'utf-8');
  log.info('Knowledge graph built', { tables: Object.keys(tables).length, edges: edges.length, terms: terms.length });

  return index;
}

function addTableNode(tables: Record<string, TableNode>, card: SchemaCard): void {
  tables[card.tableName] = {
    name: card.tableName,
    domain: card.domain,
    layer: card.layer,
    fields: card.fields.map((f) => f.name),
    metrics: card.metricDefinitions.map((m) => m.name),
    updatedAt: new Date().toISOString(),
  };
}

function addEdgesFromCard(edges: Edge[], card: SchemaCard): void {
  for (const hint of card.joinHints) {
    edges.push({
      from: card.tableName,
      to: hint.targetTable,
      relation: 'joins',
      key: hint.joinKey,
    });
  }
}

function addTermsFromCard(
  termMap: Map<string, { synonyms: Set<string>; table: string }>,
  card: SchemaCard,
): void {
  for (const metric of card.metricDefinitions) {
    const existing = termMap.get(metric.name);
    if (existing) {
      existing.synonyms.add(card.tableName);
    } else {
      termMap.set(metric.name, { synonyms: new Set(), table: card.tableName });
    }
  }
}

export async function loadKnowledgeGraph(): Promise<KnowledgeGraphIndex | null> {
  if (cached) return cached;
  try {
    const raw = await readFile(INDEX_PATH, 'utf-8');
    cached = JSON.parse(raw);
    return cached;
  } catch {
    return null;
  }
}

export async function detectStaleness(): Promise<StalenessIssue[]> {
  const kg = await loadKnowledgeGraph();
  if (!kg) return [];

  const issues: StalenessIssue[] = [];
  const tableNames = new Set(Object.keys(kg.tables));

  // Check for orphan join targets
  for (const edge of kg.edges) {
    if (edge.relation === 'joins' && !tableNames.has(edge.to)) {
      issues.push({
        type: 'orphan_join',
        table: edge.from,
        detail: `JOIN target '${edge.to}' not found in knowledge graph`,
      });
    }
  }

  // Check for metric name conflicts across tables
  const metricOwners = new Map<string, string[]>();
  for (const [tableName, node] of Object.entries(kg.tables)) {
    for (const metric of node.metrics) {
      const owners = metricOwners.get(metric) ?? [];
      owners.push(tableName);
      metricOwners.set(metric, owners);
    }
  }

  for (const [metric, owners] of metricOwners) {
    if (owners.length > 1) {
      const crossDomain = new Set(owners.map((t) => kg.tables[t]?.domain)).size > 1;
      if (crossDomain) {
        issues.push({
          type: 'metric_conflict',
          table: owners.join(', '),
          detail: `Metric '${metric}' defined in multiple domains: ${owners.join(', ')}`,
        });
      }
    }
  }

  return issues;
}

export function invalidateKgCache(): void {
  cached = null;
}
