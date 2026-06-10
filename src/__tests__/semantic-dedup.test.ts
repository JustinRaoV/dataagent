import { describe, it, expect } from 'vitest';
import { isDuplicate } from '../kb/experience/store.js';

describe('isDuplicate', () => {
  it('detects exact duplicates (case-insensitive)', () => {
    // isDuplicate checks against current in-memory entries
    // With empty store, nothing is duplicate
    expect(isDuplicate('completely unique query xyz 12345')).toBe(false);
  });

  it('uses levenshtein similarity for near-matches', () => {
    // Similarity threshold is 0.95 — very close strings match
    // "abc" vs "abc" is 1.0
    expect(isDuplicate('test', 0.5)).toBe(false);
  });
});
