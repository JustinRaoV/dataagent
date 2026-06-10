import { getAllEntries, removeEntry, saveExperience } from '../../kb/experience/store.js';
import { createLogger } from '../../logger.js';

const log = createLogger('experience-cleanup');

const STALE_THRESHOLD_DAYS = 21;
const GRACE_PERIOD_DAYS = 7;

export async function runExperienceCleanup(): Promise<{ removed: number; total: number }> {
  const entries = getAllEntries();
  const now = Date.now();

  // Collect IDs to remove first, then remove — avoids mutating array during iteration
  const toRemove: string[] = [];

  for (const entry of entries) {
    if (entry.verified) continue;

    const createdAt = new Date(entry.createdAt).getTime();
    const ageDays = (now - createdAt) / (1000 * 60 * 60 * 24);
    if (ageDays < GRACE_PERIOD_DAYS) continue;

    const lastHitAt = entry.lastHitAt ? new Date(entry.lastHitAt).getTime() : createdAt;
    const daysSinceHit = (now - lastHitAt) / (1000 * 60 * 60 * 24);

    if (daysSinceHit > STALE_THRESHOLD_DAYS) {
      toRemove.push(entry.id);
    }
  }

  for (const id of toRemove) {
    removeEntry(id);
  }

  if (toRemove.length > 0) {
    await saveExperience();
    log.info('Removed stale entries', { removed: toRemove.length });
  }

  return { removed: toRemove.length, total: getAllEntries().length };
}
