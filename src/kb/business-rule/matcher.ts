import { getIndex, getRuleById } from './store.js';
import type { BusinessRule } from '../../types/kb.js';

interface MatchSpan {
  ruleId: string;
  keyword: string;
  start: number;
  end: number;
}

export function matchRules(rawQuery: string): BusinessRule[] {
  const queryLower = rawQuery.toLowerCase();
  const index = getIndex();

  // Sort keywords longest-first so longer matches take priority
  const sortedKeys = [...index.keys()].sort((a, b) => b.length - a.length);

  // Find all match spans
  const spans: MatchSpan[] = [];
  for (const keyword of sortedKeys) {
    let pos = 0;
    while ((pos = queryLower.indexOf(keyword, pos)) !== -1) {
      spans.push({
        ruleId: index.get(keyword)!,
        keyword,
        start: pos,
        end: pos + keyword.length,
      });
      pos++;
    }
  }

  // Remove spans that are fully contained within a longer span pointing to a different rule
  const filtered = spans.filter((span) => {
    return !spans.some(
      (other) =>
        other !== span &&
        other.keyword.length > span.keyword.length &&
        other.start <= span.start &&
        other.end >= span.end,
    );
  });

  // Deduplicate by rule ID
  const matchedIds = new Set(filtered.map((s) => s.ruleId));

  const results: BusinessRule[] = [];
  for (const id of matchedIds) {
    const rule = getRuleById(id);
    if (rule) results.push(rule);
  }

  return results;
}
