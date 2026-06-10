import { describe, it, expect } from 'vitest';
import { reciprocalRankFusion } from '../kb/vector/rrf.js';
import { MemoryVectorStore } from '../kb/vector/memory-store.js';

describe('Reciprocal Rank Fusion', () => {
  it('should fuse two rankings and boost items appearing in both', () => {
    const ranking1 = [
      { id: 'a', score: 0.9 },
      { id: 'b', score: 0.8 },
      { id: 'c', score: 0.7 },
    ];
    const ranking2 = [
      { id: 'b', score: 0.95 },
      { id: 'a', score: 0.85 },
      { id: 'd', score: 0.6 },
    ];

    const fused = reciprocalRankFusion([ranking1, ranking2], 60);

    // Both a and b appear in both rankings, so they should be top
    const topIds = fused.slice(0, 2).map((r) => r.id);
    expect(topIds).toContain('a');
    expect(topIds).toContain('b');

    // d only appears in one ranking
    const dScore = fused.find((r) => r.id === 'd')!.score;
    const aScore = fused.find((r) => r.id === 'a')!.score;
    expect(aScore).toBeGreaterThan(dScore);
  });

  it('should handle single ranking', () => {
    const ranking = [
      { id: 'x', score: 1.0 },
      { id: 'y', score: 0.5 },
    ];
    const fused = reciprocalRankFusion([ranking], 60);
    expect(fused[0].id).toBe('x');
    expect(fused[1].id).toBe('y');
  });

  it('should handle empty rankings', () => {
    const fused = reciprocalRankFusion([[], []], 60);
    expect(fused).toHaveLength(0);
  });
});

describe('MemoryVectorStore', () => {
  it('should find identical vectors with score 1.0', () => {
    const store = new MemoryVectorStore();
    store.add('a', [1, 0, 0], {});
    const results = store.search([1, 0, 0], 1);
    expect(results[0].score).toBeCloseTo(1.0, 5);
  });

  it('should find orthogonal vectors with score 0', () => {
    const store = new MemoryVectorStore();
    store.add('a', [1, 0], {});
    const results = store.search([0, 1], 1);
    expect(results[0].score).toBeCloseTo(0, 5);
  });

  it('should rank similar vectors higher', () => {
    const store = new MemoryVectorStore();
    store.add('close', [0.9, 0.1], {});
    store.add('far', [0.1, 0.9], {});
    const results = store.search([1, 0], 2);
    expect(results[0].id).toBe('close');
    expect(results[1].id).toBe('far');
  });

  it('should handle empty store', () => {
    const store = new MemoryVectorStore();
    const results = store.search([1, 0], 5);
    expect(results).toHaveLength(0);
  });

  it('should update existing entries', () => {
    const store = new MemoryVectorStore();
    store.add('a', [1, 0], {});
    store.add('a', [0, 1], {}); // update
    expect(store.size()).toBe(1);
    const results = store.search([0, 1], 1);
    expect(results[0].score).toBeCloseTo(1.0, 5);
  });

  it('should remove entries', () => {
    const store = new MemoryVectorStore();
    store.add('a', [1, 0], {});
    expect(store.remove('a')).toBe(true);
    expect(store.size()).toBe(0);
    expect(store.remove('a')).toBe(false);
  });

  it('should handle zero vectors without crashing', () => {
    const store = new MemoryVectorStore();
    store.add('zero', [0, 0, 0], {});
    const results = store.search([1, 0, 0], 1);
    expect(results[0].score).toBe(0);
  });
});
