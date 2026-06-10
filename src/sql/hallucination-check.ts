import { listDomains, listDomainTables, listDimTables } from '../kb/schema/loader.js';

let knownTablesCache: Set<string> | null = null;

async function getKnownTables(): Promise<Set<string>> {
  if (knownTablesCache) return knownTablesCache;

  const tables = new Set<string>();
  const domains = await listDomains();

  for (const domain of domains) {
    const domainTables = await listDomainTables(domain);
    for (const t of domainTables) {
      tables.add(t.toLowerCase());
      tables.add(`${domain}.${t}`.toLowerCase());
    }
  }

  const dimTables = await listDimTables();
  for (const t of dimTables) {
    tables.add(t.toLowerCase());
    tables.add(`common.${t}`.toLowerCase());
  }

  knownTablesCache = tables;
  return tables;
}

export function resetCache(): void {
  knownTablesCache = null;
}

export interface HallucinationCheckResult {
  passed: boolean;
  unknownTables: string[];
  message: string;
}

export async function checkTableHallucination(sql: string): Promise<HallucinationCheckResult> {
  const knownTables = await getKnownTables();
  const referencedTables = extractTableReferences(sql);
  const unknownTables: string[] = [];

  for (const ref of referencedTables) {
    const refLower = ref.toLowerCase();
    const tablePart = refLower.split('.').pop()!;

    if (!knownTables.has(refLower) && !knownTables.has(tablePart)) {
      unknownTables.push(ref);
    }
  }

  if (unknownTables.length > 0) {
    return {
      passed: false,
      unknownTables,
      message: `SQL references unknown tables not in Schema KB: ${unknownTables.join(', ')}`,
    };
  }

  return { passed: true, unknownTables: [], message: '' };
}

function extractTableReferences(sql: string): string[] {
  const tables: string[] = [];
  const pattern = /(?:FROM|JOIN)\s+([\w]+\.[\w]+|[\w]+)/gi;
  let match;
  while ((match = pattern.exec(sql)) !== null) {
    if (!TABLE_KEYWORDS.has(match[1].toLowerCase())) {
      tables.push(match[1]);
    }
  }
  return [...new Set(tables)];
}

const TABLE_KEYWORDS = new Set([
  'select', 'where', 'group', 'order', 'having', 'limit',
  'lateral', 'unnest', 'values', 'dual',
]);
