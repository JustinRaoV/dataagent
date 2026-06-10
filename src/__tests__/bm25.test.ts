import { describe, it, expect } from 'vitest';
import { BM25 } from '../kb/vector/bm25.js';

describe('BM25', () => {
  it('should rank exact keyword match highest', () => {
    const bm25 = new BM25();
    bm25.addDocument('d1', 'hard brake event count by vehicle');
    bm25.addDocument('d2', 'parking session success rate');
    bm25.addDocument('d3', 'obstacle detection false negative');
    bm25.build();

    const results = bm25.search('hard brake count', 3);
    expect(results[0].id).toBe('d1');
    expect(results[0].score).toBeGreaterThan(0);
  });

  it('should handle Chinese text with CJK tokenization', () => {
    const bm25 = new BM25();
    bm25.addDocument('d1', '上周各车型急刹车次数对比');
    bm25.addDocument('d2', '本周自动泊车成功率');
    bm25.addDocument('d3', '各类障碍物漏报率');
    bm25.build();

    const results = bm25.search('急刹车', 3);
    expect(results[0].id).toBe('d1');
    expect(results[0].score).toBeGreaterThan(results[1].score);
  });

  it('should handle mixed Chinese and English text', () => {
    const bm25 = new BM25();
    bm25.addDocument('d1', '查询 HARD_BRAKE 事件的急刹车统计');
    bm25.addDocument('d2', '泊车成功率 parking success rate');
    bm25.build();

    const results = bm25.search('HARD_BRAKE 急刹车', 2);
    expect(results[0].id).toBe('d1');
  });

  it('should return empty results for empty corpus', () => {
    const bm25 = new BM25();
    bm25.build();
    const results = bm25.search('test query', 5);
    expect(results).toHaveLength(0);
  });

  it('should return all docs when fewer than topK', () => {
    const bm25 = new BM25();
    bm25.addDocument('d1', 'only document');
    bm25.build();
    const results = bm25.search('document', 10);
    expect(results).toHaveLength(1);
  });

  it('should clear and rebuild correctly', () => {
    const bm25 = new BM25();
    bm25.addDocument('d1', 'first version');
    bm25.build();

    bm25.clear();
    bm25.addDocument('d2', 'second version');
    bm25.build();

    const results = bm25.search('second', 2);
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('d2');
  });

  it('should rank Chinese bigram matches correctly', () => {
    const bm25 = new BM25();
    bm25.addDocument('d1', '泊车成功率按车型对比');
    bm25.addDocument('d2', '行车里程统计');
    bm25.build();

    // '泊车' bigram should match d1
    const results = bm25.search('泊车', 2);
    expect(results[0].id).toBe('d1');
  });
});
