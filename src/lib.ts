// Public API surface for library consumers

// Core query execution
export { executeQuery, type QueryInput, type QueryOutput } from './serving/graph.js';

// Trace
export { type QueryTrace, formatTrace } from './serving/trace.js';

// Knowledge Base stores
export { loadBusinessRules, getAllRules } from './kb/business-rule/store.js';
export { matchRules } from './kb/business-rule/matcher.js';
export { loadExperience, saveExperience, isDuplicateSemantic } from './kb/experience/store.js';
export { loadFewShot, getAllFewShot } from './kb/fewshot/store.js';
export { loadDomainDoc, loadTableCard, listDomains, invalidateKbCache } from './kb/schema/loader.js';
export { routeToDomains } from './kb/schema/domain-registry.js';
export { buildKnowledgeGraph, loadKnowledgeGraph, detectStaleness } from './kb/schema/knowledge-graph.js';

// SQL utilities
export { executeSql, testConnection } from './sql/executor.js';
export { validateSql } from './sql/validator.js';

// LLM
export { tierChat, checkLLMHealth } from './llm/tiers.js';

// Eval
export { runFullEvaluation } from './eval/runner.js';
export { judgeE2E } from './eval/e2e-judge.js';
export { runBenchmark } from './eval/benchmark.js';

// OpenTelemetry
export { setOTelTracer } from './serving/otel.js';

// Config
export { config } from './config.js';
