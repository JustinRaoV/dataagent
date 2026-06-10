import { writeFile } from 'fs/promises';
import { listDomains, listDomainTables, loadTableCard } from '../../kb/schema/loader.js';
import { createLogger } from '../../logger.js';

const log = createLogger('cross-kb-check');
import { getAllRules } from '../../kb/business-rule/store.js';
import { getAllFewShot } from '../../kb/fewshot/store.js';
import type { SchemaCard } from '../../types/kb.js';

interface CrossKBIssue {
  type: 'business_rule_dangling_table' | 'business_rule_dangling_field' | 'fewshot_dangling_table';
  source: string;
  reference: string;
  detail: string;
}

export async function runCrossKBCheck(): Promise<CrossKBIssue[]> {
  const issues: CrossKBIssue[] = [];

  // Build full set of known tables and fields
  const knownTables = new Set<string>();
  const knownFields = new Map<string, Set<string>>();

  const domains = await listDomains();
  for (const domain of domains) {
    const tables = await listDomainTables(domain);
    for (const tableName of tables) {
      knownTables.add(tableName);
      knownTables.add(`${domain}.${tableName}`);

      try {
        const card = await loadTableCard(domain, tableName);
        const fieldSet = new Set(card.fields.map((f) => f.name.toLowerCase()));
        knownFields.set(tableName, fieldSet);
      } catch { /* skip */ }
    }
  }

  // Check BusinessRule → Schema references
  const rules = getAllRules();
  for (const rule of rules) {
    for (const relatedTable of rule.relatedTables) {
      if (!knownTables.has(relatedTable)) {
        issues.push({
          type: 'business_rule_dangling_table',
          source: `BusinessRule:${rule.id}`,
          reference: relatedTable,
          detail: `Rule "${rule.metricName}" references table "${relatedTable}" which doesn't exist in Schema KB`,
        });
      }
    }

    // Check field references in formula
    const fieldRefs = rule.formula.match(/\b([a-z_]+)\b/gi) ?? [];
    for (const fieldRef of fieldRefs) {
      const lower = fieldRef.toLowerCase();
      // Skip SQL keywords and aggregation functions
      if (isFormulaKeyword(lower)) continue;

      let foundInAny = false;
      for (const relatedTable of rule.relatedTables) {
        const fields = knownFields.get(relatedTable);
        if (fields?.has(lower)) {
          foundInAny = true;
          break;
        }
      }

      if (!foundInAny && rule.relatedTables.some((t) => knownTables.has(t))) {
        issues.push({
          type: 'business_rule_dangling_field',
          source: `BusinessRule:${rule.id}`,
          reference: fieldRef,
          detail: `Rule "${rule.metricName}" formula references field "${fieldRef}" not found in related tables`,
        });
      }
    }
  }

  // Check FewShot → Schema table references
  const fewshots = getAllFewShot();
  for (const fs of fewshots) {
    const tableRefs = fs.sql.match(/(?:FROM|JOIN)\s+([\w]+\.[\w]+|[\w]+)/gi) ?? [];
    for (const ref of tableRefs) {
      const tableName = ref.replace(/^(?:FROM|JOIN)\s+/i, '').trim().split('.').pop()!;
      if (!knownTables.has(tableName) && !isTableKeyword(tableName)) {
        issues.push({
          type: 'fewshot_dangling_table',
          source: `FewShot:${fs.id}`,
          reference: tableName,
          detail: `FewShot "${fs.prompt.slice(0, 40)}..." references table "${tableName}" not in Schema KB`,
        });
      }
    }
  }

  if (issues.length > 0) {
    await writeFile(
      'data/cross_kb_issues.json',
      JSON.stringify(issues, null, 2),
      'utf-8',
    );
    log.info('Issues found', { count: issues.length });
  } else {
    log.info('No issues found');
  }

  return issues;
}

const FORMULA_KEYWORDS = new Set([
  'count', 'sum', 'avg', 'min', 'max', 'where', 'and', 'or', 'not',
  'case', 'when', 'then', 'else', 'end', 'as', 'distinct', 'null',
  'true', 'false', 'in', 'between', 'like', 'is', 'round', 'filter',
]);

function isFormulaKeyword(word: string): boolean {
  return FORMULA_KEYWORDS.has(word) || /^\d+$/.test(word);
}

function isTableKeyword(name: string): boolean {
  return ['select', 'where', 'group', 'order', 'having', 'limit', 'lateral'].includes(name.toLowerCase());
}
