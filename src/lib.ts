// Public API surface for library consumers

// Core query execution
export { executeQuery, type QueryInput, type QueryOutput } from './serving/graph.js';

// Types
export { type AgentState, AgentStateAnnotation, type Mode, type Confidence, type QueryFeatures, type BudgetUsage } from './types/state.js';
export { type ReflectFeedback, type Verdict, type ErrorType, type RetryTarget } from './types/feedback.js';
export { type SchemaCard, type DomainDoc, type BusinessRule, type ExperienceEntry, type FewShotEntry, type RetrievalResult } from './types/kb.js';

// Trace
export { type QueryTrace, type TraceStep, formatTrace } from './serving/trace.js';

// Knowledge Base stores
export { loadBusinessRules, getAllRules } from './kb/business-rule/store.js';
export { matchRules } from './kb/business-rule/matcher.js';
export { loadExperience, saveExperience, getAllEntries as getAllExperience, recordFailure, isDuplicateSemantic } from './kb/experience/store.js';
export { loadFewShot, getAllFewShot } from './kb/fewshot/store.js';
export { loadDomainDoc, loadTableCard, loadDimCard, listDomains, listDimTables, invalidateKbCache } from './kb/schema/loader.js';
export { routeToDomains } from './kb/schema/domain-registry.js';
export { buildKnowledgeGraph, loadKnowledgeGraph, detectStaleness, type KnowledgeGraphIndex } from './kb/schema/knowledge-graph.js';

// SQL utilities
export { executeSql, explainSql, rawQuery, testConnection } from './sql/executor.js';
export { validateSql, ensureLimit } from './sql/validator.js';

// LLM
export { tierChat, tierStructuredOutput, checkLLMHealth } from './llm/tiers.js';

// Eval
export { runFullEvaluation } from './eval/runner.js';
export { loadGoldenSet } from './eval/golden-set.js';
export { judgeE2E, type E2ESummary } from './eval/e2e-judge.js';

// Result formatting
export { formatResultTable } from './serving/result-formatter.js';

// Query logging
export { type QueryLogEntry, logQuery, getRecentQueries, loadAllQueries } from './serving/query-logger.js';

// Security
// Session
export { type SessionStore, getSessionStore, setSessionStore } from './memory/session.js';

export { canAccessDomain, canAccessTable, filterDomains, filterTables } from './security/rbac.js';
export { maskPii, maskResultRows } from './security/pii.js';

// Logger
export { createLogger, setLogLevel } from './logger.js';

// OpenTelemetry
export { setOTelTracer } from './serving/otel.js';

// Config
export { config } from './config.js';
