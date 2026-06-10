import { readFile, readdir, readlink } from 'fs/promises';
import { join } from 'path';
import { config } from '../../config.js';
import type { SchemaCard, DomainDoc, FieldDef, JoinHint, MetricDef, SqlTemplate, DomainTableEntry, QuestionRoute } from '../../types/kb.js';

const KB_CURRENT_LINK = join('data', 'kb_current');
let resolvedKbRoot: string | null = null;

async function resolveKbRoot(): Promise<string> {
  if (resolvedKbRoot) return resolvedKbRoot;
  try {
    resolvedKbRoot = await readlink(KB_CURRENT_LINK);
  } catch {
    resolvedKbRoot = config.paths.schemaKb;
  }
  return resolvedKbRoot;
}

export function invalidateKbCache(): void {
  resolvedKbRoot = null;
}

const kbRoot = () => resolvedKbRoot ?? config.paths.schemaKb;

export async function listDomains(): Promise<string[]> {
  const root = await resolveKbRoot();
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && e.name !== 'common')
    .map((e) => e.name);
}

export async function loadDomainDoc(domain: string): Promise<DomainDoc> {
  const root = await resolveKbRoot();
  const path = join(root, domain, 'DOMAIN.md');
  const raw = await readFile(path, 'utf-8');
  return parseDomainDoc(domain, raw);
}

export async function loadTableCard(domain: string, tableName: string): Promise<SchemaCard> {
  const root = await resolveKbRoot();
  const path = join(root, domain, 'tables', `${tableName}.md`);
  const raw = await readFile(path, 'utf-8');
  return parseTableCard(domain, tableName, raw);
}

export async function loadDimCard(dimName: string): Promise<SchemaCard> {
  const root = await resolveKbRoot();
  const path = join(root, 'common', 'dim', `${dimName}.md`);
  const raw = await readFile(path, 'utf-8');
  return parseTableCard('common', dimName, raw);
}

export async function loadDomainRules(domain: string): Promise<string> {
  const root = await resolveKbRoot();
  const path = join(root, domain, 'RULES.md');
  try {
    return await readFile(path, 'utf-8');
  } catch {
    return '';
  }
}

export async function listDomainTables(domain: string): Promise<string[]> {
  const root = await resolveKbRoot();
  const tablesDir = join(root, domain, 'tables');
  try {
    const entries = await readdir(tablesDir);
    return entries.filter((e) => e.endsWith('.md')).map((e) => e.replace('.md', ''));
  } catch {
    return [];
  }
}

export async function listDimTables(): Promise<string[]> {
  const root = await resolveKbRoot();
  const dimDir = join(root, 'common', 'dim');
  try {
    const entries = await readdir(dimDir);
    return entries.filter((e) => e.endsWith('.md')).map((e) => e.replace('.md', ''));
  } catch {
    return [];
  }
}

function parseDomainDoc(domain: string, raw: string): DomainDoc {
  const sections = splitSections(raw);

  return {
    domain,
    description: extractSection(sections, '描述', '说明', 'description') || '',
    boundary: extractSection(sections, '边界', 'boundary', '范围') || '',
    tableList: parseTableList(extractSection(sections, '表清单', '可用表', 'tables') || ''),
    questionRouting: parseQuestionRouting(extractSection(sections, '问题路由', '问题类型', 'routing', '选表') || ''),
    priorityChain: extractSection(sections, '优先级', 'priority') || 'ADS > DWS > DWD',
    crossDomainHints: extractListItems(extractSection(sections, '跨域', 'cross') || ''),
    rawMarkdown: raw,
  };
}

function parseTableCard(domain: string, tableName: string, raw: string): SchemaCard {
  const sections = splitSections(raw);

  return {
    tableName,
    fullName: extractInlineField(sections, '全名', 'full_name', 'table') || tableName,
    domain,
    layer: (extractInlineField(sections, '层级', 'layer', '数仓层级') as SchemaCard['layer']) || 'DWD',
    granularity: extractInlineField(sections, '粒度', 'granularity') || '',
    partitionFields: extractListItems(extractInlineField(sections, '分区', 'partition') || ''),
    updateFrequency: extractInlineField(sections, '更新频率', 'update', '更新') || '',
    dataReadyTime: extractInlineField(sections, '出数时间', 'ready_time') || '',
    owner: extractInlineField(sections, 'owner', '负责人') || '',
    fields: parseFields(extractSection(sections, '字段', 'fields', 'S3', 'S2') || ''),
    suitableScenarios: extractListItems(extractSection(sections, '适用', 'suitable', 'S4') || ''),
    unsuitableScenarios: extractListItems(extractSection(sections, '不适用', 'unsuitable') || ''),
    joinHints: parseJoinHints(extractSection(sections, '关联', 'join', 'S5') || ''),
    metricDefinitions: parseMetrics(extractSection(sections, '指标', 'metric', 'S5口径', '口径') || ''),
    sqlTemplates: parseSqlTemplates(extractSection(sections, 'SQL', 'template', 'S6', '模板') || ''),
    rawMarkdown: raw,
  };
}

function splitSections(md: string): Map<string, string> {
  const sections = new Map<string, string>();
  const lines = md.split('\n');
  let currentKey = '_header';
  let currentContent: string[] = [];

  for (const line of lines) {
    const headerMatch = line.match(/^#{1,4}\s+(.+)/);
    if (headerMatch) {
      if (currentContent.length > 0) {
        sections.set(currentKey.toLowerCase(), currentContent.join('\n'));
      }
      currentKey = headerMatch[1].trim();
      currentContent = [];
    } else {
      currentContent.push(line);
    }
  }
  if (currentContent.length > 0) {
    sections.set(currentKey.toLowerCase(), currentContent.join('\n'));
  }

  return sections;
}

function extractSection(sections: Map<string, string>, ...keywords: string[]): string | null {
  for (const [key, value] of sections) {
    for (const kw of keywords) {
      if (key.includes(kw.toLowerCase())) return value.trim();
    }
  }
  return null;
}

function extractInlineField(sections: Map<string, string>, ...keywords: string[]): string | null {
  for (const [key, value] of sections) {
    for (const kw of keywords) {
      if (key.includes(kw.toLowerCase())) {
        return value.split('\n')[0]?.trim() || null;
      }
    }
  }
  const header = sections.get('_header') || '';
  for (const kw of keywords) {
    const regex = new RegExp(`${kw}[：:：]\\s*(.+)`, 'i');
    const match = header.match(regex);
    if (match) return match[1].trim();
  }
  return null;
}

function extractListItems(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^[-*•]\s*/, '').trim())
    .filter((l) => l.length > 0);
}

function parseFields(text: string): FieldDef[] {
  const fields: FieldDef[] = [];
  const lines = text.split('\n').filter((l) => l.includes('|'));

  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim()).filter((c) => c.length > 0);
    if (cells.length < 3) continue;
    if (cells[0].startsWith('---') || cells[0].startsWith(':--')) continue;

    const categoryMatch = cells[0].match(/^\[(KEY|DIM|IDX)\]/);
    fields.push({
      name: cells[0].replace(/^\[(KEY|DIM|IDX)\]\s*/, ''),
      type: cells[1] || 'VARCHAR',
      category: (categoryMatch?.[1] as FieldDef['category']) || 'DIM',
      description: cells[2] || '',
      note: cells[3] || undefined,
    });
  }
  return fields;
}

function parseJoinHints(text: string): JoinHint[] {
  const hints: JoinHint[] = [];
  const lines = text.split('\n').filter((l) => l.includes('→') || l.includes('->') || l.includes('JOIN'));

  for (const line of lines) {
    const match = line.match(/(?:JOIN|关联|→|->)\s*[`']?(\w+)[`']?\s+(?:ON|on|用|via)\s+[`']?(\w+)[`']?/);
    if (match) {
      hints.push({
        targetTable: match[1],
        joinKey: match[2],
        relationship: 'N:1',
      });
    }
  }
  return hints;
}

function parseMetrics(text: string): MetricDef[] {
  const metrics: MetricDef[] = [];
  const blocks = text.split(/\n(?=[-*•]|\d+\.)/);

  for (const block of blocks) {
    const nameMatch = block.match(/[`'"*]*(\w+)[`'"*]*\s*[=：:]/);
    if (!nameMatch) continue;
    const formulaMatch = block.match(/[=：:]\s*`?([^`\n]+)`?/);
    metrics.push({
      name: nameMatch[1],
      formula: formulaMatch?.[1]?.trim() || '',
      description: block.replace(nameMatch[0], '').trim().split('\n')[0] || '',
    });
  }
  return metrics;
}

function parseSqlTemplates(text: string): SqlTemplate[] {
  const templates: SqlTemplate[] = [];
  const codeBlocks = text.match(/```(?:sql)?\n([\s\S]*?)```/g);

  if (codeBlocks) {
    for (const block of codeBlocks) {
      const sql = block.replace(/```(?:sql)?\n?/, '').replace(/```$/, '').trim();
      const scenarioMatch = text.split(block)[0]?.split('\n').pop();
      templates.push({
        scenario: scenarioMatch?.replace(/^[-*•]\s*/, '').trim() || 'general',
        sql,
      });
    }
  }
  return templates;
}

function parseTableList(text: string): DomainTableEntry[] {
  const entries: DomainTableEntry[] = [];
  const lines = text.split('\n').filter((l) => l.includes('|'));

  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim()).filter((c) => c.length > 0);
    if (cells.length < 2) continue;
    if (cells[0].startsWith('---') || cells[0].startsWith(':--')) continue;

    entries.push({
      tableName: cells[0].replace(/`/g, ''),
      layer: cells[1] || '',
      description: cells[2] || '',
      status: 'active',
    });
  }
  return entries;
}

function parseQuestionRouting(text: string): QuestionRoute[] {
  const routes: QuestionRoute[] = [];
  const lines = text.split('\n').filter((l) => l.includes('→') || l.includes('->') || l.includes('|'));

  for (const line of lines) {
    const arrowMatch = line.match(/(.+?)\s*(?:→|->)\s*[`']?(\w+)[`']?\s*(.*)/);
    if (arrowMatch) {
      routes.push({
        questionType: arrowMatch[1].replace(/^[-*•]\s*/, '').trim(),
        recommendedTable: arrowMatch[2],
        note: arrowMatch[3]?.trim() || undefined,
      });
      continue;
    }
    const cells = line.split('|').map((c) => c.trim()).filter((c) => c.length > 0);
    if (cells.length >= 2 && !cells[0].startsWith('---')) {
      routes.push({
        questionType: cells[0],
        recommendedTable: cells[1].replace(/`/g, ''),
        note: cells[2] || undefined,
      });
    }
  }
  return routes;
}
