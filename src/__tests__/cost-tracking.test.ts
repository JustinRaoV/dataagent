import { describe, it, expect } from 'vitest';
import { estimateCost } from '../llm/cost.js';

describe('estimateCost', () => {
  it('calculates cost without cache', () => {
    const cost = estimateCost('gpt-4o-mini', 1000, 500);
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeCloseTo(0.00015 + 0.0003, 5);
  });

  it('applies cache discount for Anthropic models', () => {
    const fullCost = estimateCost('claude-sonnet-4-20250514', 10000, 1000, 0);
    const cachedCost = estimateCost('claude-sonnet-4-20250514', 10000, 1000, 8000);
    expect(cachedCost).toBeLessThan(fullCost);
  });

  it('cached cost is 90% cheaper for cached portion (Anthropic)', () => {
    const allCached = estimateCost('claude-sonnet-4-20250514', 10000, 0, 10000);
    const noneCached = estimateCost('claude-sonnet-4-20250514', 10000, 0, 0);
    expect(allCached).toBeCloseTo(noneCached * 0.1, 5);
  });

  it('falls back to default pricing for unknown models', () => {
    const cost = estimateCost('unknown-model', 1000, 500);
    expect(cost).toBeGreaterThan(0);
  });
});
