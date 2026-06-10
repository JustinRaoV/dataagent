import { describe, it, expect } from 'vitest';
import { addRound, isSimilarToLastQuery, clearSession } from '../memory/session.js';

describe('isSimilarToLastQuery', () => {
  const sid = 'test_dedup_session';

  it('returns false when no history', () => {
    clearSession(sid);
    expect(isSimilarToLastQuery(sid, '上周急刹车次数')).toBe(false);
  });

  it('returns true for very similar consecutive query', () => {
    clearSession(sid);
    addRound(sid, '上周各车型急刹车次数对比', '结果...', 'SELECT ...');
    expect(isSimilarToLastQuery(sid, '上周各车型急刹车次数')).toBe(true);
  });

  it('returns false for unrelated query', () => {
    clearSession(sid);
    addRound(sid, '上周各车型急刹车次数对比', '结果...', 'SELECT ...');
    expect(isSimilarToLastQuery(sid, '本月泊车成功率趋势')).toBe(false);
  });

  it('returns false for short unrelated query', () => {
    clearSession(sid);
    addRound(sid, '上周各车型急刹车次数对比', '结果...', 'SELECT ...');
    expect(isSimilarToLastQuery(sid, '你好')).toBe(false);
  });
});
