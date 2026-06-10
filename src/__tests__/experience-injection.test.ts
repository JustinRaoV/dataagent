import { describe, it, expect } from 'vitest';
import type { RetrievalResult, ExperienceEntry } from '../types/kb.js';

// Test the injection policy logic directly

const GAP_THRESHOLD = 0.15;

function applyInjectionPolicy(results: RetrievalResult[]): RetrievalResult[] {
  if (results.length === 0) return [];

  const thresholds = {
    experienceStrongThreshold: 0.85,
    experienceWeakThreshold: 0.7,
  };
  const injected: RetrievalResult[] = [];

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.score < thresholds.experienceWeakThreshold) break;
    if (r.score >= thresholds.experienceStrongThreshold) {
      if (injected.length > 0) {
        const gap = injected[injected.length - 1].score - r.score;
        if (gap > GAP_THRESHOLD) break;
      }
      injected.push(r);
    } else if (r.score >= thresholds.experienceWeakThreshold) {
      if (injected.length === 0) {
        injected.push(r);
      } else {
        const gap = injected[injected.length - 1].score - r.score;
        if (gap <= GAP_THRESHOLD) {
          injected.push(r);
        }
      }
      break;
    }
  }
  return injected;
}

function makeResult(score: number): RetrievalResult {
  return {
    score,
    source: 'rrf',
    entry: { id: `exp_${score}`, query: 'test', sql: 'SELECT 1', resultSummary: '', verified: false, hitCount: 0, lastHitAt: '', createdAt: '' },
  };
}

describe('applyInjectionPolicy', () => {
  it('should return empty for empty results', () => {
    expect(applyInjectionPolicy([])).toEqual([]);
  });

  it('should inject all when scores are tight cluster above strong threshold', () => {
    const results = [makeResult(0.92), makeResult(0.91), makeResult(0.90)];
    const injected = applyInjectionPolicy(results);
    expect(injected).toHaveLength(3);
  });

  it('should only inject first when gap is large', () => {
    const results = [makeResult(0.92), makeResult(0.65), makeResult(0.40)];
    const injected = applyInjectionPolicy(results);
    expect(injected).toHaveLength(1);
    expect(injected[0].score).toBe(0.92);
  });

  it('should not inject anything below weak threshold', () => {
    const results = [makeResult(0.60), makeResult(0.55)];
    const injected = applyInjectionPolicy(results);
    expect(injected).toHaveLength(0);
  });

  it('should inject weak-zone result when it is the only one', () => {
    const results = [makeResult(0.75)];
    const injected = applyInjectionPolicy(results);
    expect(injected).toHaveLength(1);
  });

  it('should handle mixed strong + weak with small gap', () => {
    const results = [makeResult(0.88), makeResult(0.78)];
    const injected = applyInjectionPolicy(results);
    // Gap is 0.10 < 0.15, so weak should be included
    expect(injected).toHaveLength(2);
  });

  it('should stop at weak zone after large gap from strong', () => {
    const results = [makeResult(0.92), makeResult(0.72)];
    const injected = applyInjectionPolicy(results);
    // Gap is 0.20 > 0.15, weak excluded
    expect(injected).toHaveLength(1);
  });
});
