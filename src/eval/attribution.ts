import type { TestCase } from './golden-set.js';

export interface ErrorAttribution {
  type: 'wrong_domain' | 'wrong_table' | 'wrong_granularity' | 'sql_syntax_error'
    | 'metric_mismatch' | 'missing_filter' | 'missing_dimension'
    | 'execution_error' | 'system_error';
  detail: string;
}

interface ActualOutput {
  sql: string;
  matchedDomains: string[];
  error: string | null;
}

const GRANULARITY_PAIRS: [string, string][] = [
  ['sec_telemetry', 'event_summary'],
  ['sec_telemetry', 'daily_summary'],
  ['_frame', '_event_agg'],
];

export function attributeError(tc: TestCase, actual: ActualOutput): ErrorAttribution {
  if (actual.error && !actual.sql) {
    return { type: 'system_error', detail: actual.error };
  }

  if (!actual.matchedDomains.includes(tc.domain)) {
    return {
      type: 'wrong_domain',
      detail: `Expected domain '${tc.domain}', got [${actual.matchedDomains.join(', ')}]`,
    };
  }

  // Check for granularity mismatch: expected summary table but got raw table, or vice versa
  if (!actual.sql.toLowerCase().includes(tc.expectedTable.toLowerCase())) {
    const sqlLower = actual.sql.toLowerCase();
    for (const [rawSuffix, summSuffix] of GRANULARITY_PAIRS) {
      if (tc.expectedTable.includes(summSuffix) && sqlLower.includes(rawSuffix)) {
        return {
          type: 'wrong_granularity',
          detail: `Used raw/detail table (${rawSuffix}) instead of expected summary table (${tc.expectedTable})`,
        };
      }
      if (tc.expectedTable.includes(rawSuffix) && sqlLower.includes(summSuffix)) {
        return {
          type: 'wrong_granularity',
          detail: `Used summary table (${summSuffix}) instead of expected detail table (${tc.expectedTable})`,
        };
      }
    }

    return {
      type: 'wrong_table',
      detail: `Expected table '${tc.expectedTable}' not found in SQL`,
    };
  }

  const missingContains = tc.expectedSqlContains.filter(
    (s) => !actual.sql.toLowerCase().includes(s.toLowerCase()),
  );

  if (missingContains.length > 0) {
    const hasMetricKeywords = missingContains.some(
      (s) => s.includes('COUNT') || s.includes('SUM') || s.includes('AVG')
        || s.includes('rate') || s.includes('count'),
    );

    if (hasMetricKeywords) {
      return {
        type: 'metric_mismatch',
        detail: `Missing metric-related SQL fragments: ${missingContains.join(', ')}`,
      };
    }

    const hasDimKeywords = missingContains.some(
      (s) => s.includes('GROUP BY') || s.includes('model_name') || s.includes('city')
        || s.includes('version') || s.includes('obstacle_type'),
    );

    if (hasDimKeywords) {
      return {
        type: 'missing_dimension',
        detail: `Missing grouping dimension: ${missingContains.join(', ')}`,
      };
    }

    const hasFilterKeywords = missingContains.some(
      (s) => s.includes('=') || s.includes('WHERE') || s.includes('FILTER'),
    );

    if (hasFilterKeywords) {
      return {
        type: 'missing_filter',
        detail: `Missing filter conditions: ${missingContains.join(', ')}`,
      };
    }

    return {
      type: 'sql_syntax_error',
      detail: `Missing expected SQL fragments: ${missingContains.join(', ')}`,
    };
  }

  if (actual.error) {
    return { type: 'execution_error', detail: actual.error };
  }

  return { type: 'system_error', detail: 'Unknown error' };
}
