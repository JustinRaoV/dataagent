import { describe, it, expect, beforeEach } from 'vitest';
import { getCached, setCached, clearSqlCache, normalizeKey, sqlCacheStats } from '../sql/result-cache.js';

beforeEach(() => clearSqlCache());

describe('normalizeKey', () => {
  it('normalizes whitespace and case', () => {
    expect(normalizeKey('SELECT  id  FROM  t')).toBe(normalizeKey('select id from t'));
  });

  it('treats semantically identical SQL as same key', () => {
    const a = 'SELECT count(*) FROM driving.events WHERE dt >= CURRENT_DATE';
    const b = 'select count(*) from driving.events where dt >= current_date';
    expect(normalizeKey(a)).toBe(normalizeKey(b));
  });
});

describe('getCached / setCached', () => {
  it('returns null for uncached SQL', () => {
    expect(getCached('SELECT 1')).toBeNull();
  });

  it('returns cached rows for known SQL', () => {
    const rows = [{ id: 1, name: 'test' }];
    setCached('SELECT * FROM t', rows);
    expect(getCached('SELECT * FROM t')).toEqual(rows);
  });

  it('matches case-insensitively', () => {
    setCached('SELECT id FROM t', [{ id: 1 }]);
    expect(getCached('select id from t')).toEqual([{ id: 1 }]);
  });

  it('does not cache oversized results', () => {
    const bigRows = Array.from({ length: 10001 }, (_, i) => ({ i }));
    setCached('SELECT * FROM big', bigRows);
    expect(getCached('SELECT * FROM big')).toBeNull();
  });
});

describe('sqlCacheStats', () => {
  it('reports current size', () => {
    expect(sqlCacheStats().size).toBe(0);
    setCached('SELECT 1', [{ v: 1 }]);
    expect(sqlCacheStats().size).toBe(1);
  });
});
