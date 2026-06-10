import { writeFile } from 'fs/promises';
import { loadAllQueries } from '../../serving/query-logger.js';
import { createLogger } from '../../logger.js';

const log = createLogger('table-governance');

interface QueryPattern {
  tables: string[];
  groupByColumns: string[];
  aggregations: string[];
  frequency: number;
}

interface GovernanceSuggestion {
  type: 'create_materialized_view' | 'create_wide_table' | 'retire_table';
  tables: string[];
  reason: string;
  priority: 'high' | 'medium' | 'low';
}

export async function runTableGovernance(): Promise<GovernanceSuggestion[]> {
  const queryLog = await loadAllQueries();
  if (queryLog.length === 0) {
    log.info('No query log found, skipping');
    return [];
  }

  const patterns = analyzePatterns(queryLog.map((l) => l.sql));
  const suggestions: GovernanceSuggestion[] = [];

  for (const pattern of patterns) {
    if (pattern.frequency >= 5 && pattern.groupByColumns.length >= 2) {
      suggestions.push({
        type: 'create_materialized_view',
        tables: pattern.tables,
        reason: `GROUP BY (${pattern.groupByColumns.join(', ')}) with ${pattern.aggregations.join(', ')} appears ${pattern.frequency} times`,
        priority: pattern.frequency >= 10 ? 'high' : 'medium',
      });
    }

    if (pattern.tables.length >= 3 && pattern.frequency >= 3) {
      suggestions.push({
        type: 'create_wide_table',
        tables: pattern.tables,
        reason: `${pattern.tables.length}-table JOIN appears ${pattern.frequency} times`,
        priority: 'medium',
      });
    }
  }

  if (suggestions.length > 0) {
    await writeFile(
      'data/governance_suggestions.json',
      JSON.stringify(suggestions, null, 2),
      'utf-8',
    );
    log.info('Generated suggestions', { count: suggestions.length });
  }

  return suggestions;
}

function analyzePatterns(sqls: string[]): QueryPattern[] {
  const patternMap = new Map<string, QueryPattern>();

  for (const sql of sqls) {
    const tables = extractTables(sql);
    const groupBy = extractGroupBy(sql);
    const aggs = extractAggregations(sql);

    const key = `${tables.sort().join(',')}|${groupBy.sort().join(',')}`;

    if (patternMap.has(key)) {
      patternMap.get(key)!.frequency++;
    } else {
      patternMap.set(key, {
        tables,
        groupByColumns: groupBy,
        aggregations: aggs,
        frequency: 1,
      });
    }
  }

  return [...patternMap.values()];
}

function extractTables(sql: string): string[] {
  const matches = sql.match(/(?:FROM|JOIN)\s+(\w+\.?\w+)/gi) ?? [];
  return matches.map((m) => m.replace(/^(?:FROM|JOIN)\s+/i, '').trim());
}

function extractGroupBy(sql: string): string[] {
  const match = sql.match(/GROUP\s+BY\s+([\w\s,.]+?)(?:ORDER|HAVING|LIMIT|$)/i);
  if (!match) return [];
  return match[1].split(',').map((c) => c.trim()).filter((c) => c.length > 0);
}

function extractAggregations(sql: string): string[] {
  const aggs: string[] = [];
  const patterns = /\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/gi;
  let match;
  while ((match = patterns.exec(sql)) !== null) {
    aggs.push(match[1].toUpperCase());
  }
  return [...new Set(aggs)];
}
