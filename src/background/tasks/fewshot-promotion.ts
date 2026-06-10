import { getAllEntries } from '../../kb/experience/store.js';
import { getAllFewShot, addFewShot, removeFewShot, saveFewShot } from '../../kb/fewshot/store.js';
import { validateSql } from '../../sql/validator.js';
import { explainSql } from '../../sql/executor.js';
import { writeFile } from 'fs/promises';
import { createLogger } from '../../logger.js';

const log = createLogger('fewshot-promotion');

const PROMOTION_HIT_THRESHOLD = 5;
const AUTO_PROMOTE_HIT_THRESHOLD = 10;

export interface PromotionCandidate {
  experienceId: string;
  query: string;
  sql: string;
  hitCount: number;
  verified: boolean;
  sqlValid: boolean;
  explainValid: boolean;
}

export async function runFewShotPromotion(): Promise<PromotionCandidate[]> {
  const experiences = getAllEntries();
  const existingFewShot = getAllFewShot();
  const existingQueries = new Set(existingFewShot.map((f) => f.prompt.toLowerCase()));

  const candidates: PromotionCandidate[] = [];

  for (const entry of experiences) {
    if (!entry.verified) continue;
    if (entry.hitCount < PROMOTION_HIT_THRESHOLD) continue;
    if (existingQueries.has(entry.query.toLowerCase())) continue;

    // Validate SQL is still syntactically valid
    const validation = validateSql(entry.sql);

    // Check SQL can still be EXPLAIN'd (tables/fields still exist)
    let explainValid = false;
    if (validation.valid) {
      try {
        const explain = await explainSql(entry.sql);
        explainValid = explain.valid;
      } catch {
        explainValid = false;
      }
    }

    candidates.push({
      experienceId: entry.id,
      query: entry.query,
      sql: entry.sql,
      hitCount: entry.hitCount,
      verified: entry.verified,
      sqlValid: validation.valid,
      explainValid,
    });
  }

  // Sort by quality: EXPLAIN-valid first, then by hit count
  candidates.sort((a, b) => {
    if (a.explainValid !== b.explainValid) return a.explainValid ? -1 : 1;
    if (a.sqlValid !== b.sqlValid) return a.sqlValid ? -1 : 1;
    return b.hitCount - a.hitCount;
  });

  // Auto-promote entries that meet strict quality criteria
  const autoPromoted: string[] = [];
  for (const c of candidates) {
    if (c.hitCount >= AUTO_PROMOTE_HIT_THRESHOLD && c.verified && c.explainValid && c.sqlValid) {
      addFewShot({
        id: `fs_auto_${Date.now()}_${autoPromoted.length}`,
        prompt: c.query,
        sql: c.sql,
        note: `[auto-promoted] hitCount=${c.hitCount}`,
      });
      autoPromoted.push(c.experienceId);
    }
  }

  if (autoPromoted.length > 0) {
    await saveFewShot();
    log.info('Auto-promoted to FewShot KB', { count: autoPromoted.length });
  }

  if (candidates.length > 0) {
    await writeFile(
      'data/fewshot_promotion_candidates.json',
      JSON.stringify(candidates, null, 2),
      'utf-8',
    );
    const validCount = candidates.filter((c) => c.explainValid).length;
    log.info('Candidates ready for review', { total: candidates.length, explainValid: validCount, autoPromoted: autoPromoted.length });
  }

  return candidates;
}
