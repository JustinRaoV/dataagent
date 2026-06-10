export interface SchemaCard {
  tableName: string;
  fullName: string;
  domain: string;
  layer: 'ODS' | 'DWD' | 'DWS' | 'ADS';
  granularity: string;
  partitionFields: string[];
  updateFrequency: string;
  dataReadyTime: string;
  owner: string;
  fields: FieldDef[];
  suitableScenarios: string[];
  unsuitableScenarios: string[];
  joinHints: JoinHint[];
  metricDefinitions: MetricDef[];
  sqlTemplates: SqlTemplate[];
  rawMarkdown: string;
}

export interface FieldDef {
  name: string;
  type: string;
  category: 'KEY' | 'DIM' | 'IDX';
  description: string;
  note?: string;
}

export interface JoinHint {
  targetTable: string;
  joinKey: string;
  relationship: '1:N' | 'N:1' | 'N:N';
  note?: string;
}

export interface MetricDef {
  name: string;
  formula: string;
  description: string;
  note?: string;
}

export interface SqlTemplate {
  scenario: string;
  sql: string;
  note?: string;
}

export interface DomainDoc {
  domain: string;
  description: string;
  boundary: string;
  tableList: DomainTableEntry[];
  questionRouting: QuestionRoute[];
  priorityChain: string;
  crossDomainHints: string[];
  rawMarkdown: string;
}

export interface DomainTableEntry {
  tableName: string;
  layer: string;
  description: string;
  status: 'active' | 'deprecated' | 'migrating';
}

export interface QuestionRoute {
  questionType: string;
  recommendedTable: string;
  note?: string;
}

export interface BusinessRule {
  id: string;
  metricName: string;
  aliases: string[];
  formula: string;
  unit: string;
  note: string;
  relatedTables: string[];
}

export interface ExperienceEntry {
  id: string;
  query: string;
  sql: string;
  resultSummary: string;
  verified: boolean;
  hitCount: number;
  hitSessions?: string[];
  usedTables?: string[];
  matchedDomains?: string[];
  mode?: string;
  consecutiveFailures?: number;
  lastHitAt: string;
  createdAt: string;
  embedding?: number[];
}

export interface FewShotEntry {
  id: string;
  prompt: string;
  sql: string;
  note: string;
  embedding?: number[];
}

export interface RetrievalResult {
  entry: ExperienceEntry;
  score: number;
  source: 'vector' | 'bm25' | 'rrf';
}
