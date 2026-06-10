import { writeFile } from 'fs/promises';
import { getAllRules } from '../../kb/business-rule/store.js';
import { loadAllQueries, type QueryLogEntry } from '../../serving/query-logger.js';
import { createLogger } from '../../logger.js';

const log = createLogger('rule-discovery');

interface MetricCandidate {
  term: string;
  frequency: number;
  sampleQueries: string[];
  suggestedDomain: string;
}

const METRIC_PATTERNS = [
  /(\S+率)/g,
  /(\S+数)/g,
  /(\S+量)/g,
  /(\S+次数)/g,
  /(\S+时长)/g,
  /(\S+耗时)/g,
  /(\S+成功率)/g,
  /(\S+频率)/g,
  /(\S+占比)/g,
];

export async function runRuleDiscovery(): Promise<MetricCandidate[]> {
  const queryLog = await loadAllQueries();
  if (queryLog.length === 0) {
    log.info('No query log found');
    return [];
  }

  const existingRules = getAllRules();
  const existingTerms = new Set<string>();
  for (const rule of existingRules) {
    existingTerms.add(rule.metricName.toLowerCase());
    for (const alias of rule.aliases) {
      existingTerms.add(alias.toLowerCase());
    }
  }

  // Extract potential metric terms from queries
  const termFrequency = new Map<string, { count: number; queries: string[]; domains: string[] }>();

  for (const entry of queryLog) {
    for (const pattern of METRIC_PATTERNS) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(entry.query)) !== null) {
        const term = match[1];
        if (term.length < 3 || term.length > 15) continue;
        if (existingTerms.has(term.toLowerCase())) continue;

        const existing = termFrequency.get(term) ?? { count: 0, queries: [], domains: [] };
        existing.count++;
        if (existing.queries.length < 3) existing.queries.push(entry.query);
        existing.domains.push(...entry.domains);
        termFrequency.set(term, existing);
      }
    }
  }

  // Filter to frequently occurring terms not covered by existing rules
  const candidates: MetricCandidate[] = [];
  for (const [term, data] of termFrequency) {
    if (data.count >= 3) {
      const domainCounts = new Map<string, number>();
      for (const d of data.domains) {
        domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1);
      }
      const topDomain = [...domainCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown';

      candidates.push({
        term,
        frequency: data.count,
        sampleQueries: data.queries,
        suggestedDomain: topDomain,
      });
    }
  }

  candidates.sort((a, b) => b.frequency - a.frequency);

  // Cross-check against domain routing keywords
  const { DOMAIN_KEYWORDS } = await import('../../kb/schema/domain-registry.js');
  const routingKeywords = new Set(DOMAIN_KEYWORDS);
  const uncoveredTerms = candidates.filter((c) => !routingKeywords.has(c.term.toLowerCase()));

  if (candidates.length > 0) {
    await writeFile(
      'data/rule_discovery_candidates.json',
      JSON.stringify({ candidates, uncoveredRoutingTerms: uncoveredTerms.map((c) => c.term) }, null, 2),
      'utf-8',
    );
    log.info('Found potential new metrics', { count: candidates.length, uncoveredRouting: uncoveredTerms.length });
  }

  return candidates;
}
