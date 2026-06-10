import dotenv from 'dotenv';

dotenv.config();

function env(key: string, fallback?: string): string {
  const v = process.env[key] ?? fallback;
  if (v === undefined) throw new Error(`Missing env: ${key}`);
  return v;
}

function parseProviderModel(val: string): { provider: string; model: string } {
  const [provider, ...rest] = val.split(':');
  return { provider, model: rest.join(':') };
}

export const config = {
  openai: {
    apiKey: env('OPENAI_API_KEY', ''),
  },
  anthropic: {
    apiKey: env('ANTHROPIC_API_KEY', ''),
  },
  pg: {
    host: env('PG_HOST', 'localhost'),
    port: parseInt(env('PG_PORT', '5432')),
    database: env('PG_DATABASE', 'data_agent'),
    user: env('PG_USER', 'postgres'),
    password: env('PG_PASSWORD', 'postgres'),
  },
  tiers: {
    tier1: {
      primary: parseProviderModel(env('TIER1_PRIMARY', 'anthropic:claude-sonnet-4-20250514')),
      fallback: parseProviderModel(env('TIER1_FALLBACK', 'openai:gpt-4o')),
    },
    tier2: {
      primary: parseProviderModel(env('TIER2_PRIMARY', 'openai:gpt-4o-mini')),
      fallback: parseProviderModel(env('TIER2_FALLBACK', 'anthropic:claude-haiku-4-20250414')),
    },
    tier3: {
      primary: parseProviderModel(env('TIER3_PRIMARY', 'openai:gpt-4o-mini')),
      fallback: parseProviderModel(env('TIER3_FALLBACK', 'anthropic:claude-haiku-4-20250414')),
    },
  },
  embedding: {
    model: env('EMBEDDING_MODEL', 'text-embedding-3-small'),
  },
  server: {
    port: parseInt(env('PORT', '3000')),
    host: env('HOST', '0.0.0.0'),
    corsOrigins: env('CORS_ORIGINS', '*').split(',').map((s) => s.trim()),
  },
  paths: {
    schemaKb: env('SCHEMA_KB_PATH', 'data/schema_kb'),
    businessRules: env('BUSINESS_RULES_PATH', 'data/business_rules/rules.json'),
    fewshotKb: env('FEWSHOT_KB_PATH', 'data/fewshot_kb/entries.json'),
    experienceKb: env('EXPERIENCE_KB_PATH', 'data/experience_kb/entries.json'),
  },
  retrieval: {
    experienceHighThreshold: 0.95,
    experienceStrongThreshold: 0.85,
    experienceWeakThreshold: 0.7,
    rrfK: 60,
    fewshotSlots: 3,
    experienceTopK: 10,
  },
  limits: {
    maxIterations: 3,
    maxSqlRows: 10000,
    maxSubqueryDepth: 3,
    maxQueryLength: 2000,
    maxTokenBudget: parseInt(env('MAX_TOKEN_BUDGET', '50000')),
    maxLlmCalls: parseInt(env('MAX_LLM_CALLS', '15')),
    schemaMaxHops: 5,
    schemaMaxDocs: 6,
    sessionTtlMs: 30 * 60 * 1000,
    sessionCacheTtlMs: 5 * 60 * 1000,
    maxExperienceEntries: 2000,
    sqlCacheTtlMs: 10 * 60 * 1000,
    sqlCacheMaxEntries: 200,
    embeddingBackoffMs: 5 * 60 * 1000,
    taskRetryDelayMs: 30_000,
  },
} as const;

export type Config = typeof config;
